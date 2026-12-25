import { randomBytes } from 'node:crypto';
import { createServer, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import { type WebSocket, WebSocketServer } from 'ws';
import type { Card, Circle, Post, Remark } from '../src/protocol/community.ts';
import { b64u, deviceIdOf, fromB64u, sha256, verifySignature } from '../src/protocol/keys.ts';
import type { WirePacket } from '../src/protocol/packet.ts';

export interface RoomMessage {
  seq: number;
  msgId: string;
  senderDeviceId: string;
  epoch: number;
  ct: string;
  createdAt: string;
}
export interface FakeRoom {
  members: string[];
  invites: Map<string, string>;
  messages: RoomMessage[];
}

interface Left {
  id: string;
  toDeviceId: string;
  fromDeviceId: string;
  kind: string;
  payload: WirePacket;
}
/** A request and its withdrawal push each other out, and so do a yes and a no. */
const OPPOSITE: Record<string, string> = { friend_request: 'friend_cancel', friend_cancel: 'friend_request', friend_accept: 'friend_reject', friend_reject: 'friend_accept' };

/** Relay with the same wire behaviour the plugin meets in production. */
export async function startRelay() {
  const homes = new Map<string, WebSocket>();
  const watching = new Map<string, string[]>();
  const say = (to: WebSocket, message: object) => to.send(JSON.stringify(message));
  const status = (to: WebSocket, deviceId: string) => say(to, { op: 'peer_status', deviceId, online: homes.has(deviceId) });
  const announce = (deviceId: string) => {
    for (const [watcher, ids] of watching) if (ids.includes(deviceId) && homes.has(watcher)) status(homes.get(watcher) as WebSocket, deviceId);
  };
  const invites = new Map<string, string>();
  const packets: { to: string; payload: WirePacket }[] = [];
  /** Lets a test act while a packet is on its way. */
  const faults: { onTheWay?: (payload: WirePacket) => Promise<void> } = {};
  const rooms = new Map<string, FakeRoom>();
  /**
   * Requests about rooms fail with this status. Or whoever says something there gets no answer, and it was kept or lost.
   * `looking` lets a test act before what was said there is handed over.
   */
  const roomFaults: { status?: number | undefined; noAnswer?: 'kept' | 'lost' | undefined; looking?: (() => Promise<void>) | undefined } = {};
  /** Sealed files by path, and for those sent from home to home who may fetch them. */
  const files = new Map<string, { bytes: Buffer; from?: string; to?: string }>();
  const push = (ids: string[], op: string, payload: object) => {
    for (const deviceId of ids) if (homes.has(deviceId)) say(homes.get(deviceId) as WebSocket, { op, payload });
  };
  const inRoom = (self: string, method: string, path: string, query: URLSearchParams, body: string): [number, object] => {
    const [roomId = '', what = ''] = path.replace('/relay/rooms', '').split('/').slice(1);
    const roster = (room: FakeRoom) => room.members.map((deviceId) => ({ deviceId, signPub: '', joinedAt: '' }));
    if (method === 'GET' && roomId === 'mine')
      return [
        200,
        {
          rooms: [...rooms].flatMap(([id, room]) =>
            room.members.includes(self)
              ? [{ roomId: id, epoch: 1, latestSeq: room.messages.at(-1)?.seq ?? 0, members: roster(room), sealedInvite: room.invites.get(self) }]
              : [],
          ),
        },
      ];
    const room = rooms.get(roomId);
    if (!room) return [404, {}];
    if (!room.members.includes(self)) return [403, {}];
    if (method === 'DELETE') {
      room.members = room.members.filter((id) => id !== self);
      return [200, {}];
    }
    if (what !== 'messages') return [404, {}];
    if (method === 'GET') return [200, { messages: room.messages.filter((m) => m.seq > Number(query.get('afterSeq'))).slice(0, Number(query.get('limit'))) }];
    const { msgId, epoch, ct } = JSON.parse(body);
    const again = room.messages.find((m) => m.msgId === msgId);
    if (again) return [200, again];
    const said = { seq: room.messages.length + 1, msgId, senderDeviceId: self, epoch, ct, createdAt: new Date().toISOString() };
    room.messages.push(said);
    push(room.members.filter((id) => id !== self), 'room_msg', { roomId, ...said });
    return [200, said];
  };
  /** The key and name of every home that ever came by. */
  const met = new Map<string, { deviceId: string; signPub: string; deviceName: string }>();
  /** What homes left for one that is away. `off` is a relay that knows no such thing; `deaf` one that forgets what it was told to throw away. */
  const mail: { left: Left[]; off?: boolean; deaf?: boolean } = { left: [] };
  const aboutPeers = (self: string, method: string, path: string, body: string): [number, object] => {
    const [id = '', what = ''] = path.replace('/relay/peers/', '').split('/');
    if (mail.off) return [404, {}];
    if (what === 'key') return met.has(id) ? [200, met.get(id) ?? {}] : [404, {}];
    if (method === 'GET') return [200, { items: mail.left.filter((one) => one.toDeviceId === self) }];
    if (what === 'ack') {
      if (!mail.deaf) mail.left = mail.left.filter((one) => one.toDeviceId !== self || !JSON.parse(body).ids.includes(one.id));
      return [200, { ok: true }];
    }
    const { toDeviceId, kind, payload } = JSON.parse(body) as Left;
    if (!OPPOSITE[kind] || payload.kind !== kind || payload.fromDeviceId !== self || payload.toDeviceId !== toDeviceId) return [403, {}];
    mail.left = mail.left.filter((one) => one.toDeviceId !== toDeviceId || one.fromDeviceId !== self || ![kind, OPPOSITE[kind]].includes(one.kind));
    mail.left.push({ id: `mb_${b64u(randomBytes(12))}`, toDeviceId, fromDeviceId: self, kind, payload });
    if (homes.has(toDeviceId)) say(homes.get(toDeviceId) as WebSocket, { op: 'peer_mailbox_notify', deviceId: toDeviceId });
    return [200, { ok: true }];
  };
  /** What homes show to everyone, as the relay writes it. `down` is a relay without a plaza. */
  const plaza: { down?: boolean; circles: (Circle | null)[]; posts: (Post | null)[]; members: (Card | null)[]; comments: Remark[] | string; asked: string[] } = { circles: [], posts: [], members: [], comments: [], asked: [] };
  const onPlaza = (what: string, query: URLSearchParams): object => {
    const [circle, q] = [query.get('circle') ?? '', query.get('q') ?? ''];
    const limit = Number(query.get('limit')) || 40;
    const some = <T>(all: T[], within: (one: T) => boolean) => all.filter((one) => (!circle || within(one)) && JSON.stringify(one).includes(q)).slice(0, limit);
    if (what === 'circles') return { circles: plaza.circles };
    if (what === 'feed') return { posts: some(plaza.posts, (p) => p?.circleId === circle) };
    if (what === 'members') return { members: some(plaza.members, (m) => (m?.circles as string[] | null)?.includes(circle) ?? false) };
    return { comments: plaza.comments };
  };
  const signedBy = (req: IncomingMessage, path: string, body: string): string | null => {
    const header = (name: string) => String(req.headers[`x-clowder-${name}`] ?? '');
    const key = fromB64u(header('pub'));
    const hash = body && sha256(body).toString('hex');
    const signed = `clowder-room-v1|${req.method}|${path}|${header('ts')}|${hash}`;
    return deviceIdOf(key) === header('device') && verifySignature(key, signed, header('sig')) ? header('device') : null;
  };
  const http = createServer(async (req, res) => {
    const id = req.url?.split('/').pop() ?? '';
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const body = Buffer.concat(chunks).toString();
    const { pathname, searchParams } = new URL(req.url ?? '/', 'http://relay');
    const file = files.get(pathname);
    if (file) {
      if (!signedBy(req, pathname, '') || (file.to && file.to !== req.headers['x-clowder-device'])) return res.writeHead(403).end();
      return res.writeHead(200, file.from ? { 'x-clowder-uploader': file.from, 'x-clowder-recipient': file.to } : {}).end(file.bytes);
    }
    if (pathname.startsWith('/relay/community/')) {
      plaza.asked.push(`${req.url}${req.headers['x-clowder-device'] ? ' signed' : ''}`);
      if (plaza.down) return res.writeHead(501).end('community disabled');
      return res.end(JSON.stringify(onPlaza(pathname.replace('/relay/community/', ''), searchParams)));
    }
    if (pathname.startsWith('/relay/peers/')) {
      const self = signedBy(req, pathname, body);
      const [status, answer] = self ? aboutPeers(self, req.method ?? '', pathname, body) : [401, {}];
      res.statusCode = status;
      return res.end(JSON.stringify(answer));
    }
    if (pathname.startsWith('/relay/rooms')) {
      const self = signedBy(req, pathname, body);
      const unheard = req.method === 'POST' ? roomFaults.noAnswer : undefined;
      if (unheard === 'lost') return req.socket.destroy();
      const [status, answer] = !self ? [401, {}] : roomFaults.status ? [roomFaults.status, {}] : inRoom(self, req.method ?? '', pathname, searchParams, body);
      if (pathname.endsWith('/messages') && req.method === 'GET') await roomFaults.looking?.();
      if (unheard) return req.socket.destroy();
      res.statusCode = status;
      return res.end(JSON.stringify(answer));
    }
    if (req.method === 'PUT') {
      invites.set(id, JSON.parse(body).blob);
      return res.end('{}');
    }
    const blob = invites.get(id);
    res.statusCode = blob ? 200 : 404;
    res.end(JSON.stringify({ blob }));
  });
  new WebSocketServer({ server: http }).on('connection', (socket) => {
    const nonce = b64u(randomBytes(24));
    let self = '';
    say(socket, { op: 'challenge', nonce });
    socket.on('close', () => {
      if (homes.get(self) !== socket) return;
      homes.delete(self);
      announce(self);
    });
    socket.on('message', async (raw) => {
      const m = JSON.parse(String(raw));
      if (m.op === 'register') {
        const key = fromB64u(m.signPub);
        if (deviceIdOf(key) !== m.deviceId || !verifySignature(key, `clowder-relay-v1:reg|${m.deviceId}|${nonce}`, m.sig))
          return say(socket, { op: 'error', error: 'invalid registration signature' });
        self = m.deviceId;
        homes.set(self, socket);
        met.set(self, { deviceId: self, signPub: m.signPub, deviceName: m.deviceName });
        say(socket, { op: 'registered', deviceId: self });
        return announce(self);
      }
      if (m.op === 'peer_watch') {
        watching.set(self, m.deviceIds ?? []);
        for (const id of m.deviceIds ?? []) status(socket, id);
        return;
      }
      if (m.op === 'peer_send') {
        packets.push({ to: m.deviceId, payload: m.payload });
        await faults.onTheWay?.(m.payload);
      }
      const target = homes.get(m.deviceId);
      if (m.op === 'peer_send') {
        if (!target) return say(socket, { op: 'peer_err', deviceId: m.deviceId, sessionId: m.sessionId, error: 'device_offline' });
        say(target, { op: 'peer_recv', deviceId: m.deviceId, fromDeviceId: self, sessionId: m.sessionId, payload: m.payload });
      } else if (target && (m.op === 'peer_ack' || m.op === 'peer_err')) say(target, { ...m, fromDeviceId: self });
    });
  });
  await new Promise<void>((resolve) => http.listen(0, '127.0.0.1', resolve));
  return {
    url: `http://127.0.0.1:${(http.address() as AddressInfo).port}`,
    packets,
    faults,
    rooms,
    files,
    roomFaults,
    mail,
    plaza,
    push,
    online: () => homes.size,
    close: () => {
      for (const socket of homes.values()) socket.terminate();
      http.close();
    },
  };
}

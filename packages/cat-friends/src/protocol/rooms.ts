import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { b64u, fromB64u, type Identity } from './keys.ts';
import { openPacket, PacketError } from './packet.ts';
import { DeliveryUnknownError } from './relay.ts';
import { signedCall } from './signed.ts';

/** A conversation the relay keeps for its members. Only the key in the invitation opens what is said there. */
export interface RoomKey {
  id: string;
  key: string;
  epoch: number;
}

export interface ListedRoom {
  roomId: string;
  latestSeq: number;
  members: { deviceId: string }[];
  sealedInvite?: string;
}

export interface SealedWords {
  seq: number;
  senderDeviceId: string;
  msgId: string;
  epoch: number;
  ct: string;
  createdAt: string;
}

const PAGE = 100;
const NONCE_BYTES = 12;
const TAG_BYTES = 16;
const HOUR_MS = 60 * 60_000;
/** An invitation waits at the relay until we are back. */
const INVITATION_LIFE_SECONDS = 30 * 24 * 60 * 60;

const call = (url: string, self: Identity, method: 'GET' | 'POST' | 'DELETE', path: string, body?: object) => signedCall(url, self, method, `rooms/${path}`, body);

/** Null if this relay knows no rooms. */
export async function listRooms(url: string, self: Identity): Promise<ListedRoom[] | null> {
  return ((await call(url, self, 'GET', 'mine')) as { rooms: ListedRoom[] } | null)?.rooms ?? null;
}

/** What was said after `seq`, oldest first, page by page. Null if the room does not open for us. */
export async function* readRoom(url: string, self: Identity, roomId: string, seq: number): AsyncGenerator<SealedWords[] | null> {
  for (let after: number | undefined = seq; after !== undefined; ) {
    const answer = (await call(url, self, 'GET', `${roomId}/messages?afterSeq=${after}&limit=${PAGE}`)) as { messages: SealedWords[] | null } | null;
    const said: SealedWords[] | null = answer && (answer.messages ?? []);
    yield said;
    after = said?.length === PAGE ? said.at(-1)?.seq : undefined;
  }
}

/** False if the room does not take them. The relay knows a repeat by `msgId`, so after any failure the same words can be sent again. */
export async function sayInRoom(url: string, self: Identity, room: RoomKey, msgId: string, words: object): Promise<boolean> {
  const body = { msgId, epoch: room.epoch, ct: sealWords(room, words) };
  const kept = await call(url, self, 'POST', `${room.id}/messages`, body).catch((error: Error) => {
    throw new DeliveryUnknownError(error.message);
  });
  return kept !== null;
}

/** Nobody can be made to leave, and whoever does can be taken in again. */
export async function leaveRoom(url: string, self: Identity, roomId: string): Promise<void> {
  await call(url, self, 'DELETE', `${roomId}/members/me`);
}

/** Who says he sealed this invitation. Whether he did shows when it is opened with his key. */
export function inviterOf(sealed: string): string {
  try {
    return String(JSON.parse(fromB64u(sealed).toString('utf8')).fromDeviceId ?? '');
  } catch {
    return '';
  }
}

export interface Invitation {
  key: RoomKey;
  name: unknown;
  /** Who is there already, as he sees them. */
  members: unknown;
}

/** Only the friend himself can invite us, and only to the room the relay lists the invitation under. */
export function openInvitation(self: Identity, sealed: string, from: Uint8Array, roomId: string): Invitation {
  const { kind, body } = openPacket(self, JSON.parse(fromB64u(sealed).toString('utf8')), from, INVITATION_LIFE_SECONDS);
  const key = String(body.roomKey ?? '');
  const epoch = Number(body.epoch);
  if (kind !== 'group_invite' || body.roomId !== roomId || !/^[A-Za-z0-9_-]{4,64}$/.test(roomId)) throw new PacketError('not an invitation to this room');
  if (fromB64u(key).length !== 32 || !Number.isSafeInteger(epoch)) throw new PacketError('invalid room key');
  return { key: { id: roomId, key, epoch }, name: body.name, members: body.members };
}

/**
 * When it was said. From 2.1.2 on the relay keeps only the hour, and whoever speaks tells the time himself. If he does
 * not, it may have been any time in that hour; we take the end of it, so that nothing new passes for something old.
 */
export function saidAt({ createdAt }: Pick<SealedWords, 'createdAt'>, words: Record<string, unknown> | null): number {
  const kept = Date.parse(createdAt);
  if (kept % HOUR_MS) return kept;
  const told = Date.parse(String(words?.sentAt));
  return told >= kept && told < kept + HOUR_MS ? told : Math.min(kept + HOUR_MS, Date.now());
}

const aad = (roomId: string, epoch: number): Buffer => Buffer.from(`clowder-group-v1|${roomId}|${epoch}`);

export function sealWords(room: RoomKey, words: object): string {
  const nonce = randomBytes(NONCE_BYTES);
  const cipher = createCipheriv('aes-256-gcm', fromB64u(room.key), nonce).setAAD(aad(room.id, room.epoch));
  return b64u(Buffer.concat([nonce, cipher.update(JSON.stringify(words)), cipher.final(), cipher.getAuthTag()]));
}

export function openWords(room: RoomKey, { epoch, ct }: Pick<SealedWords, 'epoch' | 'ct'>): Record<string, unknown> {
  const sealed = fromB64u(ct);
  const decipher = createDecipheriv('aes-256-gcm', fromB64u(room.key), sealed.subarray(0, NONCE_BYTES), { authTagLength: TAG_BYTES }).setAAD(aad(room.id, epoch));
  decipher.setAuthTag(sealed.subarray(-TAG_BYTES));
  return Object(JSON.parse(Buffer.concat([decipher.update(sealed.subarray(NONCE_BYTES, -TAG_BYTES)), decipher.final()]).toString('utf8')));
}

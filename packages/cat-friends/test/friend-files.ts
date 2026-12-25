import { createCipheriv, randomBytes } from 'node:crypto';
import { loadIdentity } from '../src/identity.ts';
import { b64u, newId, sha256 } from '../src/protocol/keys.ts';
import { sealPacket } from '../src/protocol/packet.ts';
import { RelayClient } from '../src/protocol/relay.ts';
import type { Home } from './fake-home.ts';
import type { startRelay } from './fake-relay.ts';

type Relay = Awaited<ReturnType<typeof startRelay>>;
const CHUNK = 64 * 1024;

export const png = (size = 40) => Buffer.concat([Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), randomBytes(size)]);

/** Seals a file the way clowder-ai-air does: one that fills its last piece gets an empty one after it. */
export function sealFile(plain: Buffer, name: string) {
  const [key, nonce] = [randomBytes(32), randomBytes(12)];
  const pieces = [Buffer.from('CGF1')];
  for (let index = 0, final = false; !final; index++) {
    const piece = plain.subarray(index * CHUNK, (index + 1) * CHUNK);
    final = piece.length < CHUNK;
    const at = Buffer.alloc(8);
    at.writeBigUInt64BE(BigInt(index));
    const iv = Buffer.from(nonce);
    for (let i = 0; i < 8; i++) iv[4 + i] = (iv[4 + i] ?? 0) ^ (at[i] ?? 0);
    const cipher = createCipheriv('aes-256-gcm', key, iv).setAAD(Buffer.concat([at, Buffer.from([final ? 1 : 0])]));
    const sealed = Buffer.concat([cipher.update(piece), cipher.final(), cipher.getAuthTag()]);
    const head = Buffer.alloc(5);
    head.writeUInt32BE(sealed.length);
    head[4] = final ? 1 : 0;
    pieces.push(head, sealed);
  }
  const ref = { name, size: plain.length, sha256: sha256(plain).toString('hex'), fileKey: b64u(key), nonce: b64u(nonce) };
  return { bytes: Buffer.concat(pieces), ref };
}

/** The friend goes on in clowder-ai-air, which can send files. His home here is stopped first: a key has one line to the relay. */
export async function inAir(t: { after(fn: () => unknown): void }, relay: Relay, theirs: Home, ours: Home) {
  await theirs.stop();
  const [from, to] = [await loadIdentity(theirs.host.dataPath), await loadIdentity(ours.host.dataPath)];
  const line = new RelayClient({ url: relay.url, identity: from, deviceName: 'air', watch: () => [], receive: async () => null, log: () => {} });
  await line.connect();
  t.after(() => line.stop());
  const upload = (plain: Buffer, name: string, sender = from.deviceId) => {
    const { bytes, ref } = sealFile(plain, name);
    const fileId = newId('pf_');
    relay.files.set(`/relay/peer-files/${fileId}`, { bytes, from: sender, to: to.deviceId });
    return { ...ref, fileId, transport: 'relay', hubUrl: 'http://somewhere.else' };
  };
  // A letter with files is a kind of its own there, so that a home which cannot take them refuses it instead of losing them.
  const send = (files: object[], text = '', more = {}) =>
    line.send(to.deviceId, sealPacket(from, to.publicKey, files.length ? 'file_message' : 'message', { reqId: newId('fm_'), threadId: newId('t_'), hop: 1, fromCatName: '砚砚', text, files, ...more }));
  return { upload, send };
}

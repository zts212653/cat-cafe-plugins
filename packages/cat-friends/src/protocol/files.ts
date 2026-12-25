import { createDecipheriv } from 'node:crypto';
import { Readable } from 'node:stream';
import type { ReadableStream } from 'node:stream/web';
import { fromB64u, type Identity, sha256 } from './keys.ts';
import { signedHeaders } from './signed.ts';

/** A file sent along with a letter. The relay keeps it sealed for a week; the letter itself brought the key. */
export interface SentFile {
  /** Where the relay has it. */
  path: string;
  /** Who must have put it there. The relay only tells for files sent from home to home. */
  from?: string;
  name: string;
  size: number;
  sha256: string;
  key: string;
  nonce: string;
}

const MAX_FILES = 8;
const MAX_BYTES = 20 * 1024 * 1024;
/** Sealed, a file grows by a few bytes per piece. */
const MAX_SEALED_BYTES = MAX_BYTES + 1024 * 1024;
const TIMEOUT_MS = 60_000;
const MAGIC = 'CGF1';
const HEAD_BYTES = 5;
const NONCE_BYTES = 12;
const TAG_BYTES = 16;

/** What came along, from home to home or said in a room. Without a path when we have no way to it: it stayed on the sender's own network, or the entry is broken. */
export function readFiles(raw: unknown, from: { deviceId: string } | { roomId: string }): (Omit<SentFile, 'path'> & { path?: string })[] {
  return (Array.isArray(raw) ? raw : []).slice(0, MAX_FILES).map((entry) => {
    const { fileId, transport, name, size, sha256: hash, fileKey, nonce } = Object(entry);
    const file = { name: String(name ?? ''), size: Number(size), sha256: String(hash).toLowerCase(), key: String(fileKey), nonce: String(nonce) };
    const whole =
      /^[A-Za-z0-9_-]{1,64}$/.test(String(fileId)) &&
      file.size > 0 &&
      file.size <= MAX_BYTES &&
      /^[0-9a-f]{64}$/.test(file.sha256) &&
      fromB64u(file.key).length === 32 &&
      fromB64u(file.nonce).length === NONCE_BYTES;
    if (!whole) return file;
    if ('roomId' in from) return { ...file, path: `/relay/rooms/${from.roomId}/files/${fileId}` };
    return transport === 'relay' ? { ...file, from: from.deviceId, path: `/relay/peer-files/${fileId}` } : file;
  });
}

/** Fetches a file from our own relay, never from an address a letter names, and opens it. */
export async function fetchFile(url: string, self: Identity, file: SentFile, signal?: AbortSignal): Promise<Buffer> {
  const target = new URL(url + file.path);
  const patience = AbortSignal.timeout(TIMEOUT_MS);
  const response = await fetch(target, { headers: signedHeaders(self, 'GET', target.pathname), signal: signal ? AbortSignal.any([signal, patience]) : patience });
  if (!response.ok || !response.body) throw new Error(`relay has no such file (${response.status})`);
  if (file.from && (response.headers.get('x-clowder-uploader') !== file.from || response.headers.get('x-clowder-recipient') !== self.deviceId))
    throw new Error('this file is not from the friend, or not for us');
  const pieces: Uint8Array[] = [];
  let size = 0;
  for await (const piece of Readable.fromWeb(response.body as ReadableStream<Uint8Array>)) {
    size += piece.length;
    if (size > MAX_SEALED_BYTES) throw new Error('file is too large');
    pieces.push(piece);
  }
  const bytes = openFile(Buffer.concat(pieces), file);
  if (bytes.length !== file.size || sha256(bytes).toString('hex') !== file.sha256) throw new Error('file is not the one the letter names');
  return bytes;
}

/** `CGF1`, then pieces of [length | is it the last | sealed bytes]. Each piece is bound to its place, so none can be moved, dropped or added. */
export function openFile(sealed: Buffer, { key, nonce }: Pick<SentFile, 'key' | 'nonce'>): Buffer {
  if (sealed.subarray(0, MAGIC.length).toString('latin1') !== MAGIC) throw new Error('not a sealed file');
  const pieces: Buffer[] = [];
  let at = MAGIC.length;
  for (let index = 0n, last = false; !last; index++) {
    const length = sealed.readUInt32BE(at);
    last = sealed.readUInt8(at + 4) === 1;
    const piece = sealed.subarray(at + HEAD_BYTES, at + HEAD_BYTES + length);
    if (piece.length !== length || length < TAG_BYTES) throw new Error('sealed file is cut off');
    const place = Buffer.alloc(9);
    place.writeBigUInt64BE(index);
    place[8] = last ? 1 : 0;
    const decipher = createDecipheriv('aes-256-gcm', fromB64u(key), nonceAt(fromB64u(nonce), index), { authTagLength: TAG_BYTES }).setAAD(place);
    decipher.setAuthTag(piece.subarray(-TAG_BYTES));
    pieces.push(decipher.update(piece.subarray(0, -TAG_BYTES)), decipher.final());
    at += HEAD_BYTES + length;
  }
  if (at !== sealed.length) throw new Error('sealed file goes on after its end');
  return Buffer.concat(pieces);
}

export function nonceAt(base: Buffer, index: bigint): Buffer {
  const nonce = Buffer.from(base);
  nonce.writeBigUInt64BE(nonce.readBigUInt64BE(4) ^ index, 4);
  return nonce;
}

import { b64u, type Identity, sha256 } from './keys.ts';
import { FriendOfflineError } from './relay.ts';

type Method = 'GET' | 'POST' | 'DELETE';

const TIMEOUT_MS = 10_000;

/** The relay hands out what is kept for a home only to whoever signs with its key. */
export function signedHeaders(self: Identity, method: Method, path: string, text?: string): Record<string, string> {
  const ts = String(Math.floor(Date.now() / 1000));
  const signed = ['clowder-room-v1', method, path, ts, text ? sha256(text).toString('hex') : ''].join('|');
  return { 'x-clowder-device': self.deviceId, 'x-clowder-pub': b64u(self.publicKey), 'x-clowder-ts': ts, 'x-clowder-sig': self.sign(signed) };
}

/** Null when the relay does not have what was asked for, or knows nothing of the kind at all. */
export async function signedCall(url: string, self: Identity, method: Method, path: string, body?: object): Promise<unknown> {
  const target = new URL(`${url}/relay/${path}`);
  const text = body && JSON.stringify(body);
  const headers = signedHeaders(self, method, target.pathname, text);
  if (text) headers['content-type'] = 'application/json';
  const response = await fetch(target, { method, headers, signal: AbortSignal.timeout(TIMEOUT_MS), ...(text ? { body: text } : {}) }).catch((error: Error) => {
    throw new FriendOfflineError(`relay unreachable: ${error.message}`);
  });
  if ([403, 404, 501].includes(response.status)) return null;
  if (!response.ok) throw new FriendOfflineError(`relay could not do it now (${response.status})`);
  return await response.json().catch((error: Error) => {
    throw new FriendOfflineError(`relay answer cut off: ${error.message}`);
  });
}

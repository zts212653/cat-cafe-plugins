import { createHash, randomBytes } from 'node:crypto';

export const newId = (prefix: string): string => prefix + randomBytes(12).toString('base64url');
export const digest = (text: string): string => createHash('sha256').update(text).digest('hex');

/** 猫咖号: the device ID in groups of four. Permanent, and safe to post in a chat. */
export const friendIdOf = (deviceId: string): string => (deviceId.toUpperCase().match(/.{4}/g) ?? []).join('-');

const GROUPED = /(?<![0-9a-f])[0-9a-f]{4}(?:[\s\-·–—]+[0-9a-f]{4}){3}(?![0-9a-f])/i;
const PLAIN = /(?<![0-9a-z])[0-9a-f]{16}(?![0-9a-z])/i;

/** Accepts the ID on its own or inside a whole pasted chat message. Returns the device ID. */
export function readFriendId(text: string): string | null {
  const found = GROUPED.exec(text) ?? PLAIN.exec(text);
  return found ? found[0].replace(/[^0-9a-f]/gi, '').toLowerCase() : null;
}

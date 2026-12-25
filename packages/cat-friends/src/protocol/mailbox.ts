import { deviceIdOf, fromB64u, type Identity } from './keys.ts';
import type { WirePacket } from './packet.ts';
import { FriendOfflineError } from './relay.ts';
import { signedCall } from './signed.ts';

/** For so long the relay keeps what homes tell each other about becoming friends, for one that is away. */
export const KEPT_SECONDS = 7 * 24 * 60 * 60;

/** The key behind an ID. An ID is the hash of its key, so the relay cannot pass off another. Null if it never met that home. */
export async function keyAt(url: string, self: Identity, deviceId: string): Promise<Buffer | null> {
  const found = (await signedCall(url, self, 'GET', `peers/${deviceId}/key`)) as { signPub?: string } | null;
  const publicKey = fromB64u(String(found?.signPub ?? ''));
  return publicKey.length === 65 && deviceIdOf(publicKey) === deviceId ? publicKey : null;
}

/** Throws unless the relay keeps it. A second one of the same kind replaces the first, and taking a request back removes it. */
export async function leaveFor(url: string, self: Identity, packet: WirePacket): Promise<void> {
  const kept = await signedCall(url, self, 'POST', 'peers/mailbox', { toDeviceId: packet.toDeviceId, kind: packet.kind, payload: packet });
  if (!kept) throw new FriendOfflineError('this relay keeps nothing for homes that are away');
}

/** Oldest first. */
export async function leftForUs(url: string, self: Identity): Promise<{ id: string; payload: unknown }[]> {
  return ((await signedCall(url, self, 'GET', 'peers/mailbox')) as { items?: { id: string; payload: unknown }[] } | null)?.items ?? [];
}

export async function discard(url: string, self: Identity, ids: string[]): Promise<void> {
  await signedCall(url, self, 'POST', 'peers/mailbox/ack', { ids });
}

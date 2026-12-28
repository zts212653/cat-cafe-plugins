import type { AirPeople, AirRequest } from './air/shapes.ts';
import { requestId, settled } from './envelope.ts';
import { readAvatar } from './faces.ts';
import type { Home } from './home.ts';
import { friendIdOf } from './ids.ts';
import { clean, readCats } from './names.ts';
import type { Fate, Request } from './state.ts';

/** Friends and requests as the program behind this plugin has them now. What only we know about them stays. */
export async function learnPeople(home: Home, now: AirPeople): Promise<void> {
  home.connected = now.relayConnected;
  home.unreachable = !now.relayConnected && Boolean(now.relayError);
  home.online.clear();
  for (const f of now.friends) if (f.status !== 'offline') home.online.add(f.deviceId);
  await home.state.change((s) => {
    const before = new Map(s.friends.map((f) => [f.deviceId, f]));
    s.friends = now.friends.toSorted((a, b) => Date.parse(a.addedAt) - Date.parse(b.addedAt)).map(({ deviceId, name, cats, addedAt, avatar }) => {
      const known = before.get(deviceId);
      const face = readAvatar(avatar);
      return { ...(known ?? { isNew: true }), deviceId, name: clean(name, 48) || '猫咖好友', cats: readCats(cats), addedAt: Date.parse(addedAt) || (known?.addedAt ?? Date.now()), ...(face ? { avatar: face } : {}) };
    });
    const friends = new Set(s.friends.map((f) => f.deviceId));
    for (const r of s.received) if (before.has(r.deviceId) && !friends.has(r.deviceId)) r.waiting = false;

    const asking = [...now.incomingRequests.map((r) => read(home, r, 'them')), ...now.outgoingRequests.map((r) => read(home, r, 'us'))];
    const end = (r: Request, how: Fate['end']) => void s.fates.push(settled(r.deviceId, requestId(r), { end: how }));
    s.requests = s.requests.filter((r) => {
      if (friends.has(r.deviceId)) {
        if (r.outcome === 'accepted') return true;
        end(r, 'friends');
        // The cat he told to ask has yet to hear of it.
        if (r.by === 'us' && r.askedIn) r.outcome = 'accepted';
        return r.outcome === 'accepted';
      }
      const still = asking.some((a) => a.deviceId === r.deviceId && a.by === r.by && a.at === r.at);
      if (still || r.outcome) return !asking.some((a) => a.deviceId === r.deviceId && a.at !== r.at);
      if (r.by === 'us') r.outcome = 'rejected';
      else end(r, 'gone');
      return r.by === 'us';
    });
    for (const a of asking) if (!s.requests.some((r) => r.deviceId === a.deviceId)) s.requests.push(a);
  });
  await home.openMissing();
}

const read = ({ foundAs }: Home, { deviceId, name, note, cats, requestedAt }: AirRequest, by: Request['by']): Request => ({
  deviceId,
  // One that program knows nothing about goes by its ID there.
  name: clean(name, 48).replace(friendIdOf(deviceId), '') || foundAs.get(deviceId) || friendIdOf(deviceId),
  note: clean(note, 120),
  cats: readCats(cats),
  at: Date.parse(requestedAt) || 0,
  by,
});

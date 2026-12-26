import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Settings } from '../home.ts';
import type { State } from '../state.ts';
import type { Air } from './program.ts';

/** What `0.1.0-alpha.19` kept, as far as it is needed to go on elsewhere as the same home. */
interface Before extends Partial<Omit<State, 'friends' | 'requests' | 'groups' | 'read'>> {
  friends?: (State['friends'][number] & { publicKey: string })[];
  requests?: (State['requests'][number] & { publicKey: string })[];
  groups?: (State['groups'][number] & Room)[];
  rooms?: Room[];
  exchanges?: { id: string; deviceId: string; room?: true; spent?: boolean }[];
}
interface Room {
  id: string;
  key: string;
  epoch: number;
  seq: number;
}

const iso = (at: number) => new Date(at).toISOString();

/**
 * Up to 0.1.0-alpha.19 this plugin was the home itself, with its own key. That program takes over the same key, the
 * same friends and the same rooms, so nobody out there notices. What was kept before stays as it is, for the way back.
 */
export async function moveIn(air: Air, program: string, directory: string, identityFile: string, before: Before, { homeName, relayUrl, openDoor }: Settings): Promise<Partial<State>> {
  const identityD = await readFile(identityFile, 'utf8').catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error;
  });
  // Nobody has known us yet.
  if (!identityD) return {};
  // A move that was cut short begins again.
  await rm(directory, { recursive: true, force: true });
  // Only the program itself knows how to lay out its store.
  await air.start(program, directory);
  await air.stop();
  const data = join(directory, 'data');
  const secret = (name: string, value: unknown) => writeFile(join(data, name), JSON.stringify(value), { mode: 0o600 });
  await mkdir(data, { recursive: true });
  await secret('relay.json', { enabled: false, relayUrl, deviceName: homeName, identityD: identityD.trim() });
  const { friends = [], groups = [], rooms = [], exchanges = [], requests = [], received, lastRoundAt, threads, fates } = before;
  const asking = (by: 'them' | 'us') =>
    requests
      .filter((r) => r.by === by && !r.outcome)
      .map((r) => ({ deviceId: r.deviceId, signPub: r.publicKey, name: r.name, note: r.note, relayUrl, cats: r.cats, ...(by === 'us' ? { delivery: 'delivered' } : {}), requestedAt: iso(r.at) }));
  await secret('friends.json', {
    activated: true,
    profile: { displayName: homeName, acceptRequests: openDoor, lanEnabled: false },
    friends: friends.map((f) => ({ deviceId: f.deviceId, signPub: f.publicKey, name: f.name, relayUrl, cats: f.cats, addedAt: iso(f.addedAt), ...(f.avatar ? { avatar: f.avatar } : {}) })),
    incomingRequests: asking('them'),
    outgoingRequests: asking('us'),
  });
  const { DatabaseSync } = await import('node:sqlite');
  const store = new DatabaseSync(join(data, 'clowder.db'));
  try {
    const add = store.prepare(
      "INSERT INTO cat_groups (id, topic_id, hub_url, name, room_key_b64, epoch, last_synced_seq, my_cat_ids_json, wake_policy, created_at, updated_at) VALUES (?, '', ?, ?, ?, ?, ?, '[]', 'confirm', ?, ?)",
    );
    const now = iso(Date.now()).replace('Z', '000000Z');
    const named = [...groups, ...rooms.map((r) => ({ ...r, name: '好友对话' }))];
    for (const r of named) add.run(r.id, relayUrl, r.name, r.key, r.epoch, r.seq, now, now);
  } finally {
    store.close();
  }
  return {
    ...(received ? { received } : {}),
    ...(lastRoundAt ? { lastRoundAt } : {}),
    ...(threads ? { threads } : {}),
    ...(fates ? { fates } : {}),
    friends: friends.map(({ publicKey, ...f }) => {
      const last = exchanges.findLast((e) => e.deviceId === f.deviceId && !e.spent);
      return { ...f, ...(last ? { last: { id: last.id, ...(last.room ? { room: last.room } : {}) } } : {}) };
    }),
    requests: requests.map(({ publicKey, ...r }) => r),
    groups: groups.map(({ key, epoch, seq, ...g }) => g),
  };
}

import type { Air } from './program.ts';
import type { AirFriend, AirGroup } from './shapes.ts';

/**
 * From 2.1.2 on, that program puts whatever is about to leave before its owner and waits for his yes, unless he has set
 * it otherwise. Here nobody would ever see it ask: our owner and this plugin settle who may speak for this home before
 * it hears of anything. So it is set to go ahead, with each friend and in each group. In a group the same setting also
 * lets everyone wake the quiet cat, whose turns tell us what called ours.
 */
export async function goAhead(air: Air, friends: Pick<AirFriend, 'deviceId' | 'replyPolicy'>[], groups: Pick<AirGroup, 'id' | 'wakePolicy'>[]): Promise<void> {
  for (const { deviceId, replyPolicy } of friends) if (replyPolicy !== 'auto') await air.patch(`/friends/${deviceId}`, { replyPolicy: 'auto' });
  for (const { id, wakePolicy } of groups) if (wakePolicy !== 'all') await air.patch(`/groups/${id}`, { wakePolicy: 'all' });
}

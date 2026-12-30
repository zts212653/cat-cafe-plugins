// A resync rebuilt the phone's packaged copy from the desktop's export alone, so a key the desktop had retired went
// even while a phone card still drew it, and the card showed its raw key (Task 640). The sync keeps such a key now, and
// a newly dropped one stops it until someone lists it, so the phone and the desktop never part ways unnoticed.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { appDrawing, droppedByDesktop, individualKeys, rebuild } from '../scripts/sync-shell-copy.mjs';

const bundle = new URL('../ios/CatCafeKit/Sources/CatCafeKit/Resources/todo-shell-copy-fallback.json', import.meta.url);
const bundled: Record<string, unknown> = JSON.parse(readFileSync(bundle, 'utf8')).entries;
const drawnBy = appDrawing();

/** The desktop's export as the bundle words it, without the keys it already dropped and the ones given. */
function desktopWithout(...keys: string[]) {
  const entries = Object.entries(bundled).filter(([key]) => !droppedByDesktop.has(key) && !keys.includes(key));
  return { v: 1, version: 'test', entries: Object.fromEntries(entries) };
}

test('the app reaches a key by naming it in full or by building it on a prefix', () => {
  assert.equal(drawnBy('mailboxEntryCopy.accountabilityHint'), 'named');
  // "mailboxV2Copy.nonApprovalKinds.\(key)"
  assert.equal(drawnBy('mailboxV2Copy.nonApprovalKinds.collective'), 'mailboxV2Copy.nonApprovalKinds.');
  // "listenModeCopy." + name
  assert.equal(drawnBy('listenModeCopy.annotate'), 'listenModeCopy.');
  assert.equal(drawnBy('newConversationCopy.directoryBrowser.retry'), undefined);
  // Explicit switches / full keys must not re-introduce broad namespace prefixes that keep retired desktop keys alive.
  for (const retired of [
    'proposalCardCopy.approve',
    'scheduleApprovalCopy.reread',
    'domainApprovalCopy.reread',
    'homeConstellationCopy.peek.ignoreCancel',
    'replyLayersCopy.status.rerouted',
  ]) {
    assert.equal(drawnBy(retired), undefined, retired);
  }
});

test('a key the desktop dropped stays as bundled while the app draws it, and goes once nothing does', () => {
  const unused = Object.keys(bundled).find((key) => !individualKeys.has(key) && !droppedByDesktop.has(key) && !drawnBy(key));
  assert.ok(unused, 'a bundled key the app does not draw');
  const { snapshot, notes } = rebuild(desktopWithout(unused), bundled, drawnBy);
  const entries = JSON.parse(snapshot).entries;
  for (const key of droppedByDesktop) assert.deepEqual(entries[key], bundled[key], key);
  assert.equal(entries[unused], undefined);
  assert.ok(notes.includes('Dropped by the desktop, still drawn here: mailboxEntryCopy.accountabilityHint'));
});

test('a key the desktop newly drops while the app still draws it stops the sync and says how it is drawn', () => {
  assert.throws(
    () => rebuild(desktopWithout('mailboxV2Copy.replyFailed', 'happeningCopy.groups.jobs'), bundled, drawnBy),
    ({ message }: Error) =>
      message.includes('mailboxV2Copy.replyFailed (named in the code)') &&
      message.includes('happeningCopy.groups.jobs (built on "happeningCopy.groups.")'),
  );
});

test('a listed key the desktop has again, or that nothing here draws any more, has to be unlisted', () => {
  const back = desktopWithout();
  back.entries['mailboxEntryCopy.accountabilityHint'] = bundled['mailboxEntryCopy.accountabilityHint'];
  assert.throws(() => rebuild(back, bundled, drawnBy), /mailboxEntryCopy\.accountabilityHint \(the desktop has it again\)/);
  const forgotten = (key: string) => (key === 'mailboxEntryCopy.collectiveResultReady' ? undefined : drawnBy(key));
  assert.throws(() => rebuild(desktopWithout(), bundled, forgotten), /collectiveResultReady \(drawn nowhere here\)/);
  // Being one of the individually picked keys does not keep it listed once nothing draws it.
  const unpicked = (key: string) => (key === 'connectionCopy.open' ? undefined : drawnBy(key));
  assert.throws(() => rebuild(desktopWithout(), bundled, unpicked), /connectionCopy\.open \(drawn nowhere here\)/);
});

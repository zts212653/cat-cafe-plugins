// Rebuild the packaged offline subset from the same export served by GET /api/ui/shell-copy.
// node scripts/sync-shell-copy.mjs <host-export.json> [--check]
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const target = new URL('../ios/CatCafeKit/Sources/CatCafeKit/Resources/todo-shell-copy-fallback.json', import.meta.url);
const pkg = fileURLToPath(new URL('../', import.meta.url));

export const namespaces = new Set([
  'approvalEffectCopy', 'backgroundCopy', 'approvalHistoryCopy', 'approvalMemberCopy', 'approvalResultLineCopy',
  'catProfileCardCopy', 'chatApprovalReceiptCopy', 'chatComposerCopy', 'clipboardCopy', 'composerContextCopy', 'composerRoutingCopy',
  'conversationViewCopy', 'decisionResultCopy', 'domainApprovalCopy', 'effortCopy', 'entityConflictCopy', 'handledHistoryCopy',
  'headerCountsCopy', 'homeConstellationCopy', 'htmlWorkAnnotationsCopy', 'htmlWorkPictureCopy', 'humanDispositionCopy', 'listenModeCopy', 'mailboxEntryCopy', 'memoryGroupCopy',
  'mailboxRuntimeCopy', 'mailboxV2Copy', 'mailboxV2RoundCopy', 'messageActionsCopy', 'messageReadingCopy',
  'newConversationCopy', 'noteDestinationCopy', 'originalApprovalCopy', 'processTalkCopy', 'proposalCardCopy', 'proposalResultCopy',
  'quotaCardCopy', 'quotaPinCopy', 'replyBodyCopy', 'replyLayersCopy', 'scheduleApprovalCopy', 'subexecutionCopy', 'threadActionsCopy',
  'workNotePaperCopy', 'worksPanelCopy', 'workspaceToolsCopy',
]);
export const individualKeys = new Set([
  // Picture brush annotation undo on the mobile note paper.
  'artifactReviewCopy.canvas.undo',

  // A task's state and whether it waits on him, as the desktop's schedule words them.
  'scheduleCopy.needsJudgment', 'scheduleCopy.status.blocked', 'scheduleCopy.status.doing', 'scheduleCopy.status.done',
  'scheduleCopy.status.todo',

  // Other threads' tasks an approve can bring along (F342 AC-A2), as the desktop handover card words them.
  'threadHandoverCopy.otherConversationsHeading', 'threadHandoverCopy.otherSelectedCount', 'threadHandoverCopy.statusTodo',
  'threadHandoverCopy.statusDoing', 'threadHandoverCopy.statusBlocked', 'threadHandoverCopy.statusDone',
  'threadHandoverCopy.statusCancelled', 'threadHandoverCopy.otherOrdinaryWaitNote', 'threadHandoverCopy.otherEntrustedWaitNote',

  // Account usage: the button that moves a family to another account.
  'quotaCopy.switchTo',

  // Memory receipts in a conversation (Task 640 ②): the source lines of a matter write, as the desktop words them.
  'memoryMatterDetailCopy.by', 'memoryMatterDetailCopy.citation', 'memoryMatterDetailCopy.conversation',
  'memoryMatterDetailCopy.external', 'memoryMatterDetailCopy.location', 'memoryMatterDetailCopy.message',
  'memoryMatterDetailCopy.missing', 'memoryMatterDetailCopy.pointer', 'memoryMatterDetailCopy.quoted',
  'memoryMatterDetailCopy.replaced', 'memoryMatterDetailCopy.retiredEntry', 'memoryMatterDetailCopy.thread',
  'memoryMatterDetailCopy.threadOnly', 'memoryMatterDetailCopy.unknownAuthor', 'memoryMatterDetailCopy.watcher',
  'memoryMatterDetailCopy.you', 'memoryNotesLabels.watcherSummary', 'memoryNotesWords.sourceChanged',

  // File paths in a cat reply (Task 640 ⑨): a folder, a path that is gone and a read that failed, as the desktop's
  // file chips word them.
  'chatReferenceCopy.directory', 'chatReferenceCopy.failed', 'chatMissingFileCopy.missing',

  // A whisper's mark and an outside person's chat app on a message (Task 640 a/c), as the desktop words them.
  'messageWhisperCopy.to', 'messageWhisperCopy.revealed', 'connectorSenderCopy.external',

  // Phone dictation (F124 1372) reuses the desktop microphone wording.
  'connectionCopy.open', 'microphoneCopy.noTranscript', 'microphoneCopy.opening', 'microphoneCopy.recording',
  'memorySearchWords.close', 'trajectoryCopy.error', 'trajectoryCopy.hidden',
  'trajectoryCopy.running', 'trajectoryCopy.tool',

  // Home uses these desktop keys for activity, quiet rows, and execution inspection.
  'executionDetailCopy.cancel',
  'executionDetailCopy.close',
  'executionDetailCopy.loading',
  'executionDetailCopy.retry',
  'executionDetailCopy.stop',
  'executionDetailCopy.stopFailed',
  'executionDetailCopy.stopPersistenceUnconfirmed',
  'executionDetailCopy.stopRequested',
  'executionDetailCopy.title',
  'executionDetailCopy.unavailable',
  'executionRowCopy.compact.working',
  'executionRowCopy.liveness.errorTail',
  'executionRowCopy.liveness.onStep',
  'executionRowCopy.liveness.quiet',
  'executionRowCopy.liveness.stuck',
  'happeningCopy.dur.hours',
  'happeningCopy.dur.hoursMinutes',
  'happeningCopy.dur.minutes',
  'happeningCopy.dur.seconds',
  'happeningCopy.dur.verboseHours',
  'happeningCopy.dur.verboseMinutes',
  'happeningCopy.groups.jobs',
  'happeningCopy.groups.needsLook',
  'happeningCopy.groups.restart',
  'happeningCopy.groups.scheduled',
  'happeningCopy.groups.working',
  'happeningCopy.job.confirmingCleanup',
  'happeningCopy.job.noLimitWakes',
  'happeningCopy.job.pastLimit',
  'happeningCopy.job.progressWakes',
  'happeningCopy.job.progressWatching',
  'happeningCopy.job.running',
  'happeningCopy.more',
  'happeningCopy.partialProjects',
  'happeningCopy.restartFoot.jobsKeepRunning',
  'happeningCopy.restartFoot.lead',
  'happeningCopy.restartFoot.releases',
  'happeningCopy.restartFoot.stopsAtLeastTurns',
  'happeningCopy.restartFoot.stopsNoTurns',
  'happeningCopy.restartFoot.stopsTurns',
  'happeningCopy.restartFoot.turnsUnverified',
  'happeningCopy.scheduleUnavailable',
  'happeningCopy.scheduled.everyDay',
  'happeningCopy.scheduled.everyHour',
  'happeningCopy.scheduled.everyHours',
  'happeningCopy.scheduled.everyMinutes',
  'happeningCopy.scheduled.everyWeek',
  'happeningCopy.scheduled.laterCount',
  'happeningCopy.scheduled.moreToday',
  'happeningCopy.scheduled.onceAt',
  'happeningCopy.scheduled.onceIn',
  'happeningCopy.scheduled.onceRoutine',
  'happeningCopy.scheduled.openSchedule',
  'happeningCopy.scheduled.overdueHold',
  'happeningCopy.scheduled.overdueTask',
  'happeningCopy.scheduled.recurring',
  'happeningCopy.scope.jobs',
  'happeningCopy.scope.needsLook',
  'happeningCopy.scope.restart',
  'happeningCopy.scope.scheduled',
  'happeningCopy.scope.working',
  'happeningCopy.showLess',
  'happeningCopy.summary.catChecksBack',
  'happeningCopy.summary.catJob',
  'happeningCopy.summary.longestJob',
  'happeningCopy.summary.longestJobShort',
  'happeningCopy.summary.nextRestart',
  'happeningCopy.summary.nextScheduled',
  'happeningCopy.summary.nextScheduledTime',
  'happeningCopy.summary.readyToResume',
  'happeningCopy.summary.scheduledLaterOnly',
  'happeningCopy.working.companionJobs',
  'happeningCopy.working.watching',
  'homeCopy.live.cancelHold',
  'homeCopy.live.loading',
  'homeCopy.live.stale',
  'homeCopy.live.title',
  'homeCopy.live.unverified',
  'homeCopy.wait.afterReturn',
  'homeCopy.wait.awaitingNewBoot',
  'homeCopy.wait.awaitingRevision',
  'homeCopy.wait.canContinue',
  'homeCopy.wait.error',
  'homeCopy.wait.nextStepFallback',
  'homeCopy.wait.ownerUnknown',
  'homeCopy.wait.readyDetails',
  'homeCopy.wait.readyShort',
  'homeCopy.wait.reasonIncomplete',
  'homeCopy.wait.reasonRecheck',
  'homeCopy.wait.reasonUnavailable',
  'homeCopy.wait.resumeForecast',
  'homeCopy.wait.returnDetails',
  'homeCopy.wait.satisfiedNewBoot',
  'homeCopy.wait.satisfiedRevision',
  'homeCopy.wait.undetermined',
  'homeCopy.wait.unknownEvidence',
  'homeCopy.wait.unknownShort',
  'homeCopy.wait.updateShort',
  'identityCopy.close',
  'identityCopy.follow',
  'identityCopy.retryPortraits',
  'managedJobCopy.details',
  'managedJobCopy.exit',
  'managedJobCopy.noOutput',
  'managedJobCopy.retryRead',
  'managedJobCopy.state.cancelled',
  'managedJobCopy.state.cancelling',
  'managedJobCopy.state.failed',
  'managedJobCopy.state.lost',
  'managedJobCopy.state.queued',
  'managedJobCopy.state.running',
  'managedJobCopy.state.succeeded',
  'managedJobCopy.state.timed_out',
  'managedJobCopy.title',
  'managedJobCopy.trace',
  'threadSignalsCopy.activity.days',
  'threadSignalsCopy.activity.hours',
  'threadSignalsCopy.activity.minutes',
  'threadSignalsCopy.activity.now',
  'threadSignalsCopy.collapseGroup',
  'threadSignalsCopy.expandGroup',
  'threadSignalsCopy.toSee',
  'threadSignalsCopy.unreadBadge',
  'threadSignalsCopy.untitled',
  'threadSignalsCopy.working',
  'trajectoryCopy.deletedMessage',
  'trajectoryCopy.done',
  'trajectoryCopy.invisibleMessage',
  'trajectoryCopy.missingMessage',
  'trajectoryCopy.returnMessage',
  'trajectoryCopy.toolDetails',
  'trajectoryCopy.triggerInput',
  'trajectoryCopy.triggerUnavailable',
  'trajectoryCopy.unknownResult',
  'workspaceV3Copy.confirmExecutionMessage',
  'workspaceV3Copy.confirmStopNamed',
  'workspaceV3Copy.empty',
  'workspaceV3Copy.worksUnavailable',
  'workspaceV3Copy.stopNamed',
  'workspaceV3Copy.trajectoryNamed',
]);
// Dropped by the desktop, still drawn here: kept as bundled until each view moves to a desktop key. A sync keeps this
// list exact, so it is where the phone and the desktop word the same thing differently.
export const droppedByDesktop = new Set([
  // The composer's button that turns dictation on.
  'connectionCopy.open',
  // The attention card's accountability lines and collective result, and two of its kinds.
  'mailboxEntryCopy.accountabilityHint', 'mailboxEntryCopy.accountabilityProject', 'mailboxEntryCopy.accountabilityRequester',
  'mailboxEntryCopy.collectiveResultReady', 'mailboxV2Copy.nonApprovalKinds.collective',
  'mailboxV2Copy.nonApprovalKinds.content_review',
  // Dropped on the desktop 12-31 and still drawn here until the phone follows: the routing policy line under the
  // composer (cat-cafe #9283), and two Happening now title counts (#9310, the title no longer repeats each group's count).
  'composerRoutingCopy.threadPolicy', 'happeningCopy.scope.restart', 'happeningCopy.scope.scheduled',
]);

/**
 * How the app draws a key: `'named'` when its code spells the key out, the prefix when the key is built on it
 * (`"ns.part." + x`, `"ns.part\(x)"`, `'ns.part.' + x`, `` `ns.part.${x}` ``), `undefined` when nothing does. It reads
 * the app's Swift and the gateway's TypeScript (which sends the phone keys to draw). Any literal counts, so this errs
 * on keeping.
 */
export function appDrawing() {
  const named = new Set();
  const prefixes = new Set();
  for (const dir of ['ios/CatCafe', 'ios/CatCafeKit/Sources', 'src']) {
    for (const file of readdirSync(join(pkg, dir), { recursive: true })) {
      if (!file.endsWith('.swift') && !file.endsWith('.ts')) continue;
      const source = readFileSync(join(pkg, dir, file), 'utf8');
      for (const [, , path, end] of source.matchAll(/(["'`])([a-z][A-Za-z0-9]*(?:\.[^\s"'`\\.${}()]+)*\.?)(\\\(|\$\{|\1)/g)) {
        if (!path.includes('.')) continue;
        if (end.length === 1 && !path.endsWith('.')) named.add(path);
        else prefixes.add(path);
      }
    }
  }
  return (key) => (named.has(key) ? 'named' : [...prefixes].find((prefix) => key.startsWith(prefix)));
}

/**
 * The subset of the host's export the app packages. A key the desktop has dropped stays as bundled while the app still
 * draws it, so its card never shows the raw key. Each such key has to be in `droppedByDesktop`: a newly dropped one stops
 * the sync until someone lists it (and moves its view over) or stops drawing it, and so does a listed one gone stale.
 */
export function rebuild({ v, version, entries }, bundled, drawnBy) {
  if (v !== 1 || !version || !entries) throw new Error('Unsupported shell-copy export');
  const selected = Object.entries(entries).filter(([key]) => namespaces.has(key.split('.')[0]) || individualKeys.has(key));
  const included = new Set(selected.map(([key]) => key.split('.')[0]));
  for (const name of namespaces) if (!included.has(name)) throw new Error('Missing namespace ' + name);
  for (const key of individualKeys) if (!entries[key] && !bundled[key]) throw new Error('Missing key ' + key);

  const how = (key) => {
    const drawn = drawnBy(key);
    if (drawn === 'named') return 'named in the code';
    if (drawn) return `built on "${drawn}"`;
    return individualKeys.has(key) ? 'in individualKeys' : undefined;
  };
  const unlisted = Object.keys(bundled).filter((key) => !entries[key] && !droppedByDesktop.has(key) && how(key));
  if (unlisted.length) {
    throw new Error(
      "The desktop's export lacks keys the app draws. One it has yet to add: sync once it does. One it dropped: keep it " +
        'in droppedByDesktop and move its view to a desktop key, or stop drawing it.\n' +
        unlisted.map((key) => `  ${key} (${how(key)})`).join('\n'),
    );
  }
  const stale = [...droppedByDesktop].flatMap((key) => {
    if (entries[key]) return [`  ${key} (the desktop has it again)`];
    if (!bundled[key]) return [`  ${key} (not bundled either)`];
    return drawnBy(key) ? [] : [`  ${key} (drawn nowhere here)`];
  });
  if (stale.length) throw new Error('Unlist from droppedByDesktop:\n' + stale.join('\n'));

  for (const key of droppedByDesktop) selected.push([key, bundled[key]]);
  const notes = [...droppedByDesktop].map((key) => 'Dropped by the desktop, still drawn here: ' + key);
  const snapshot = JSON.stringify({ v, version, entries: Object.fromEntries(selected) }, null, 2) + '\n';
  return { snapshot, count: selected.length, notes };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [source, mode] = process.argv.slice(2);
  if (!source || (mode && mode !== '--check')) throw new Error('Expected <host-export.json> [--check]');
  const host = JSON.parse(readFileSync(source, 'utf8'));
  const { snapshot, count, notes } = rebuild(host, JSON.parse(readFileSync(target, 'utf8')).entries, appDrawing());
  for (const note of notes) console.warn(note);
  if (mode === '--check') {
    if (readFileSync(target, 'utf8') !== snapshot) throw new Error('Rebuild the mobile shell-copy subset');
  } else {
    writeFileSync(target, snapshot);
  }
  console.log(host.version, count, 'mobile keys');
}

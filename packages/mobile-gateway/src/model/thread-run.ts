/**
 * What runs in one conversation, as the host judged it (`threadRuns` of `GET /api/executions/active?scope=all`,
 * cat-cafe `threadRunStates`): the groups of Home's "Happening now", one per conversation, the most pressing one.
 * The gateway only passes it on; it never sorts a run into a group itself.
 */
export const RUN_KINDS = ['needsLook', 'working', 'jobs'] as const;
export type RunKind = (typeof RUN_KINDS)[number];

/** The silence of a turn that needs a look, in the shape Home's own working rows have on the phone. */
export interface RunActivity {
  readonly kind: 'quiet';
  /** Whole minutes, in ms: what the phone shows. A finer number would make every read a change of home. */
  readonly elapsedMs: number;
  readonly errorTail?: true;
  readonly step?: { readonly toolName: string };
}

/** The command that runs on its own. */
export interface RunJob {
  readonly startedAt: number;
  /** Null when it has none. */
  readonly limitMs: number | null;
  /** It ended; the host is still confirming the cleanup. */
  readonly finalizing: boolean;
}

export interface ThreadRun {
  readonly kind: RunKind;
  /** The cats behind `kind`. */
  readonly catIds: readonly string[];
  readonly activity?: RunActivity;
  readonly job?: RunJob;
}

const MINUTE = 60_000;
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;

function activityOf(v: unknown): RunActivity | undefined {
  if (!isRecord(v) || v.kind !== 'quiet' || typeof v.elapsedMs !== 'number') return undefined;
  const toolName = isRecord(v.step) && typeof v.step.toolName === 'string' ? v.step.toolName : '';
  return {
    kind: 'quiet',
    elapsedMs: Math.floor(v.elapsedMs / MINUTE) * MINUTE,
    ...(v.errorTail === true ? { errorTail: true as const } : {}),
    ...(toolName ? { step: { toolName } } : {}),
  };
}

function jobOf(v: unknown): RunJob | undefined {
  if (!isRecord(v) || typeof v.startedAt !== 'number') return undefined;
  return { startedAt: v.startedAt, limitMs: typeof v.limitMs === 'number' ? v.limitMs : null, finalizing: v.finalizing === true };
}

/** By conversation. Null when the host sends no such list (older than it): then nothing is said about kinds. */
export function parseThreadRuns(value: unknown): Map<string, ThreadRun> | null {
  if (!Array.isArray(value)) return null;
  const runs = new Map<string, ThreadRun>();
  for (const v of value) {
    if (!isRecord(v) || typeof v.threadId !== 'string') continue;
    const kind = RUN_KINDS.find((k) => k === v.kind);
    if (!kind) continue;
    const activity = activityOf(v.activity);
    const job = jobOf(v.job);
    runs.set(v.threadId, {
      kind,
      catIds: Array.isArray(v.catIds) ? v.catIds.filter((id): id is string => typeof id === 'string') : [],
      ...(activity ? { activity } : {}),
      ...(job ? { job } : {}),
    });
  }
  return runs;
}

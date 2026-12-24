/**
 * The helpers a cat sent off while answering (`Message.subagents`, the `subagents` event and
 * `GET .../messages/:messageId/subagents/:key`). The host counts, orders and folds them
 * (cat-cafe `viewReplySubexecutions`, asked for with `include=subexecutions`), so the phone says what the
 * desktop says; nothing is decided here. A helper's reports can run to thousands of characters each: the
 * message says how many there are, and they are read when the phone opens that helper.
 */

import type { MessageSubagents, SubagentReport, SubagentRow } from './protocol.js';

interface UpstreamRow extends Omit<SubagentRow, 'reports'> {
  readonly reports?: readonly SubagentReport[];
}

interface UpstreamPhase {
  readonly title?: string;
  readonly finished: number;
  readonly total: number;
  readonly shown: readonly UpstreamRow[];
  readonly folded: readonly UpstreamRow[];
}

export interface UpstreamSubexecutions extends Omit<MessageSubagents, 'phases'> {
  readonly phases: readonly UpstreamPhase[];
}

const phasesOf = (view: unknown): readonly UpstreamPhase[] | null => {
  const phases = (view as UpstreamSubexecutions | null | undefined)?.phases;
  return Array.isArray(phases) ? phases : null;
};

const rowOf = ({ reports, ...row }: UpstreamRow): SubagentRow => ({ ...row, reports: reports?.length ?? 0 });

/** Undefined when the reply sent nobody off, or the host is older than counting them. */
export function subagentsOf(view: unknown): MessageSubagents | undefined {
  const phases = phasesOf(view);
  if (!phases) return undefined;
  return {
    ...(view as UpstreamSubexecutions),
    phases: phases.map((phase) => ({ ...phase, shown: phase.shown.map(rowOf), folded: phase.folded.map(rowOf) })),
  };
}

/** What one helper reported, the one to read first at the front; null when the reply has no such helper. */
export function subagentReports(view: unknown, key: string): readonly SubagentReport[] | null {
  for (const phase of phasesOf(view) ?? [])
    for (const row of [...phase.shown, ...phase.folded]) if (row.key === key) return row.reports ?? [];
  return null;
}

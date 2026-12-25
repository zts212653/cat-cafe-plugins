// Types for the sync script, so the gateway's tests can drive it (test/shell-copy-sync.test.ts).
type Entries = Record<string, unknown>;
/** `'named'` when the app's Swift spells the key out, the interpolated prefix that could reach it, or `undefined`. */
export type DrawnBy = (key: string) => string | undefined;
export declare const namespaces: ReadonlySet<string>;
export declare const individualKeys: ReadonlySet<string>;
export declare const droppedByDesktop: ReadonlySet<string>;
export declare function appDrawing(): DrawnBy;
export declare function rebuild(
  host: { v: number; version: string; entries: Entries },
  bundled: Entries,
  drawnBy: DrawnBy,
): { snapshot: string; count: number; notes: string[] };

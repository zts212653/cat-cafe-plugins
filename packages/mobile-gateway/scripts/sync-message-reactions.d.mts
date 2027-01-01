// Types for the sync script, so the gateway's tests can drive it (test/reactions.test.ts).
/** The App's copy of the host's reaction lists, read from the host's `message-reactions.ts` text. */
export declare function tableFrom(source: string): { source: string; quick: string[]; cats: string[] };

export type Element = { elementId: string } & (
  | { kind: 'text'; payload: { text: string } }
  /** The Host asks us for the bytes under this reference, once the message is accepted, and shows it when it has them. */
  | { kind: 'media_ref'; payload: { type: 'image'; reference: string; sourceId: string; fileName: string } }
  | { kind: 'rich_block'; payload: { id: string; kind: 'file'; v: 1; url: string; fileName: string; fileSize: number } }
);

/** The parts of the module Host this plugin uses. */
export interface CatFriendsHost {
  readonly dataPath: string;
  readonly config: { get(key: string): Promise<unknown> };
  readonly storage: {
    get(key: string): Promise<{ readonly revision: number; readonly value: unknown } | undefined>;
    list(): Promise<Readonly<Record<string, { readonly revision: number; readonly value: unknown }>>>;
    set(key: string, value: unknown): Promise<unknown>;
    delete(key: string): Promise<unknown>;
  };
  readonly members?: { get(catId: string): Promise<{ readonly nickname?: string; readonly displayName?: string; readonly avatar?: string } | null> };
  readonly threads: {
    get(threadId: string): Promise<{ readonly id: string; readonly createdBy?: string } | null>;
    create(input: { title: string; participants?: readonly string[] }): Promise<{ readonly id: string }>;
    update(threadId: string, patch: { title: string }): Promise<unknown>;
  };
  readonly messaging: {
    get(messageId: string): Promise<{
      readonly threadId: string;
      readonly userId: string;
      readonly timestamp: number;
      readonly content?: string;
      readonly deliveryStatus?: string;
      readonly from?: { readonly kind: string; readonly userId?: string };
      readonly contentBlocks?: readonly { readonly type: string; readonly url?: string }[];
      /** Where the Host keeps what a cat put into the conversation, a picture of its own among it. */
      readonly extra?: { readonly rich?: { readonly blocks?: readonly { readonly kind: string; readonly items?: readonly { readonly url?: string }[] }[] } };
    } | null>;
    send(input: {
      threadId: string;
      idempotencyKey: string;
      identity: string;
      /** Without it the message lies in the conversation and no cat's turn starts. Without `exact` another cat stands in when this one is away. */
      wake?: { catId: string; exact: true };
      sender: { id: string; name: string };
      payload: {
        provenance: { epistemicStatus: 'observation' };
        elements: readonly Element[];
      };
      /** What `media_ref` elements belong to. */
      sourceEventId?: string;
      /** Next to pictures and files the Host shows only what is in here. */
      contentBlocks?: readonly ({ type: 'text'; text: string } | { type: 'image'; url: string })[];
      /**
       * `letter` is drawn as an envelope around the words, `said` under the face of whoever said it, `brought` under that
       * of our cat with a letter from another conversation below; `aside` folds them away behind one line.
       */
      meta?: { letter: object } | { said: object } | { brought: object } | { aside: string };
    }): Promise<{ readonly messageId: string }>;
  };
  log(level: 'debug' | 'info' | 'warn' | 'error', message: string, fields?: Readonly<Record<string, unknown>>): void;
}

/** A request from our own page. The Host lets only the owner make one. */
export interface PageRequest {
  readonly query?: Readonly<Record<string, unknown>>;
  readonly body?: unknown;
  readonly headers?: Readonly<Record<string, unknown>>;
}

/** A webhook's action is not handed the request itself: the Host puts it next to the parameters from the manifest. */
export interface PageCall {
  readonly request: PageRequest;
}

/** Host-supplied facts about the calling turn; tool input never contributes to them. */
export interface Caller {
  readonly userId: string;
  readonly threadId: string;
  readonly catId: string;
  readonly originTriggerMessageId?: string;
  /** What he told this cat after the turn began and it has read, oldest first. An older Host does not say. */
  readonly laterOwnerMessageIds?: readonly string[];
  readonly ownerAuthProvenance?: string;
  readonly toolExecutionPolicy?: unknown;
  readonly source?: { readonly kind: string };
  assertCurrent(): Promise<void>;
}

/** What we read of that program's answers. It has checked who sent what; names and texts are still whatever they wrote. */
export interface AirCat {
  id: string;
  name: string;
  isDefault?: boolean;
}

export interface AirFriend {
  deviceId: string;
  name: string;
  avatar?: string;
  cats: AirCat[];
  addedAt: string;
  status: 'lan' | 'relay' | 'offline';
  /** Whether it asks its owner before a letter to him leaves. */
  replyPolicy: string;
}

export interface AirRequest {
  deviceId: string;
  name: string;
  note?: string;
  cats: AirCat[];
  /** Ours only: it reached them, the relay keeps it for them, or it is still here. */
  delivery?: 'delivered' | 'mailbox' | 'local';
  requestedAt: string;
}

export interface AirPeople {
  deviceId: string;
  profile: { exposedCatIds?: string[] };
  relayConnected: boolean;
  relayError?: string;
  friends: AirFriend[];
  incomingRequests: AirRequest[];
  outgoingRequests: AirRequest[];
}

export interface AirGroup {
  id: string;
  name: string;
  myCatIds: string[];
  /** Who there may wake our cats and, from 2.1.2 on, whether it asks its owner before anything we say there leaves. */
  wakePolicy: string;
  /** A room for two friends, as it says from 2.1.3 on. */
  isDirect?: boolean;
  /** Us among them. Empty until it has asked the relay. */
  members: { deviceId: string; displayName: string; cats: AirCat[] }[];
  createdAt: string;
}

export interface AirTopic {
  id: string;
  externalKey?: string;
}

export interface AirFile {
  name: string;
  /** Where it lies on this computer, or the address to ask that program for it. */
  path?: string;
  url?: string;
}

export interface AirMessage {
  id: string;
  seq: number;
  /** `event` came from outside, or from a cat of ours in a group. `user` is the owner. */
  senderType: 'event' | 'user' | 'system' | 'agent';
  content: string;
  attachments?: AirFile[];
  eventMeta?: { eventType?: string; title?: string; topicKey?: string };
  /** What a turn of a cat answers, or what it asks its owner about. */
  triggerMessageId?: string;
}

export interface AirAgent {
  id: string;
  displayName: string;
  adapter: string;
  /** False for the one it sets up by itself for every program it knows how to run. */
  customName: boolean;
}

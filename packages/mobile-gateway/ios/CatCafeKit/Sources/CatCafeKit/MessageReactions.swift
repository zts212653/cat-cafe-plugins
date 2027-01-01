import Foundation

/// One sticker or emoji stuck on a cat's message (gateway `reactions`, F124), as the desktop's strip under a reply.
/// `key` is one of the host's emojis (`❤️`), `emote:<id>` (a household cat emote) or `sticker:<id>` (a catalogue
/// sticker, picture at `/v1/stickers/<id>`).
public struct MessageReaction: Codable, Hashable, Sendable {
    public var key: String
    /// `owner` (he stuck it, and can peel it) or `cat`.
    public var actorKind: String
    public var actorId: String
    public var createdAt: EpochMs

    public init(key: String, actorKind: String = "owner", actorId: String = "default-user", createdAt: EpochMs = 0) {
        self.key = key
        self.actorKind = actorKind
        self.actorId = actorId
        self.createdAt = createdAt
    }

    public var isOwner: Bool { actorKind == "owner" }
}

/// SSE `reactions`: a message's stickers as they are now, stuck or peeled anywhere (the desktop, this phone).
public struct ReactionsEvent: Codable, Hashable, Sendable {
    public var conversationId: String
    public var messageId: String
    public var reactions: [MessageReaction]

    public init(conversationId: String, messageId: String, reactions: [MessageReaction]) {
        self.conversationId = conversationId
        self.messageId = messageId
        self.reactions = reactions
    }
}

/// The answer of `POST …/reactions`: whether the key is stuck now, and the message's stickers.
public struct ReactionToggle: Codable, Hashable, Sendable {
    public var active: Bool
    public var reactions: [MessageReaction]
}

/// What a key draws as.
public enum ReactionKind: Hashable, Sendable {
    case emoji(String)
    case emote(HomeEmote)
    /// A catalogue sticker's id: its picture is `/v1/stickers/<id>`.
    case sticker(String)
    /// `emote:` with an id the phone's table does not have: shown as the host wrote it.
    case unknown(String)

    public init(key: String) {
        if key.hasPrefix(Self.emotePrefix) {
            let id = String(key.dropFirst(Self.emotePrefix.count))
            self = HomeEmotes.all.first { $0.id == id }.map(ReactionKind.emote) ?? .unknown(key)
        } else if key.hasPrefix(Self.stickerPrefix) {
            let id = String(key.dropFirst(Self.stickerPrefix.count))
            self = id.range(of: #"^[a-z0-9][a-z0-9-]{0,79}$"#, options: .regularExpression) != nil ? .sticker(id) : .unknown(key)
        } else {
            self = .emoji(key)
        }
    }

    public static let emotePrefix = "emote:"
    public static let stickerPrefix = "sticker:"

    public static func key(for emote: HomeEmote) -> String { emotePrefix + emote.id }

    /// What a reader hears for it: the emote's English name, "Sticker" for a catalogue one (its label stays on the
    /// Mac), the emoji itself.
    public var label: String {
        switch self {
        case .emoji(let emoji): emoji
        case .emote(let emote): emote.enName
        case .sticker: "Sticker"
        case .unknown(let key): key
        }
    }
}

/// The emojis a message can be stuck with, as the desktop's picker offers them (synced from the host's
/// `message-reactions.ts` by `scripts/sync-message-reactions.mjs`; never written by hand).
public enum MessageReactionCatalog {
    private struct Table: Decodable {
        let quick: [String]
        let cats: [String]
    }

    private static let table: Table = {
        guard let url = Bundle.module.url(forResource: "message-reactions", withExtension: "json"),
              let data = try? Data(contentsOf: url),
              let table = try? JSONDecoder().decode(Table.self, from: data)
        else { return Table(quick: [], cats: []) }
        return table
    }()

    /// The row shown first: ❤️ 👍 😹 👀 🎉 🐾.
    public static var quick: [String] { table.quick }
    /// Under "+", after the household cats: the cat faces.
    public static var cats: [String] { table.cats }
}

/// A sticker as the strip shows it: stuck, or on its way to being stuck or peeled (`pending`).
public struct ShownReaction: Hashable, Sendable {
    public var key: String
    public var isOwner: Bool
    public var pending: Bool
}

public enum MessageReactions {
    /// Whether he has `key` stuck on the message.
    public static func ownerHas(_ key: String, in reactions: [MessageReaction]) -> Bool {
        reactions.contains { $0.isOwner && $0.key == key }
    }

    /// The strip: the host's stickers in its order, with what he asked for and the Mac has not answered yet
    /// (`pending`, key → stick or peel) shown faint: a sticker on its way on after the others, one on its way off
    /// where it was. Nothing looks stuck that the Mac has not taken.
    public static func shown(_ reactions: [MessageReaction], pending: [String: Bool] = [:]) -> [ShownReaction] {
        var out = reactions.map { ShownReaction(key: $0.key, isOwner: $0.isOwner, pending: $0.isOwner && pending[$0.key] == false) }
        for (key, active) in pending.sorted(by: { $0.key < $1.key }) where active && !ownerHas(key, in: reactions) {
            out.append(ShownReaction(key: key, isOwner: true, pending: true))
        }
        return out
    }
}

/// Keeps the stickers shown in the Mac's order when its answers, its events and the pages read from it arrive out of
/// order. The events come in the order the Mac made the changes, so each one is taken. A toggle's answer or a page is
/// what the Mac held when it was read: it is taken for a message only when nothing changed that message here after the
/// request went out; otherwise what shows is at least as new, and the event for anything newer is on its way (a
/// page read after the events stop brings the rest).
public struct ReactionLedger: Sendable, Equatable {
    /// A stick (`active`) or peel of `key` on a message, sent when the ledger stood at `sentAt`.
    public struct Ask: Sendable, Equatable {
        public let messageId: String
        public let key: String
        public let active: Bool
        public let sentAt: Int
    }

    /// Counts the changes made here; each message remembers the count at its last one.
    private var clock = 0
    private var lastChange: [String: Int] = [:]
    /// The asks still out, by message and key (true: a stick): one per key at a time.
    public private(set) var pending: [String: [String: Bool]] = [:]

    public init() {}

    /// Where the ledger stands: give it to `changed(_:since:)` when what a request read comes back.
    public var now: Int { clock }

    /// Whether `messageId`'s stickers changed here after a request sent at `sentAt`.
    public func changed(_ messageId: String, since sentAt: Int) -> Bool {
        (lastChange[messageId] ?? 0) > sentAt
    }

    /// `messageId`'s stickers changed here (from an event, an answer or a page).
    public mutating func note(_ messageId: String) {
        clock += 1
        lastChange[messageId] = clock
    }

    /// A stick, or a peel when he has `key` stuck in `current`; nil while an ask for that key is out.
    public mutating func ask(_ key: String, on messageId: String, current: [MessageReaction]) -> Ask? {
        guard pending[messageId]?[key] == nil else { return nil }
        let active = !MessageReactions.ownerHas(key, in: current)
        pending[messageId, default: [:]][key] = active
        return Ask(messageId: messageId, key: key, active: active, sentAt: clock)
    }

    /// The Mac took `ask`. Whether the stickers in its answer are to be shown: not when the message changed here since
    /// it went out, as they may be older than what shows.
    public mutating func answered(_ ask: Ask) -> Bool {
        settle(ask)
        return !changed(ask.messageId, since: ask.sentAt)
    }

    /// `ask` got no answer, or a refusal. Whether what shows (`current`) already has it done, brought by an event, so
    /// that nothing failed to report.
    public mutating func failed(_ ask: Ask, current: [MessageReaction]) -> Bool {
        settle(ask)
        return MessageReactions.ownerHas(ask.key, in: current) == ask.active
    }

    /// Messages read from the Mac going in over `held`. A message already held keeps the stickers it shows when they
    /// may be newer than the ones read: always for a message from an event (`readAt` nil: stickers change only by
    /// their own events), and for a page read by a request sent at `readAt` when the message changed here since.
    /// Stickers a page changes are noted, so an older answer still on its way does not undo them.
    public mutating func takePage(_ incoming: [Message], over held: [Message], readAt: Int?) -> [Message] {
        var shown: [String: [MessageReaction]] = [:]
        for message in held where shown[message.id] == nil { shown[message.id] = message.reactions }
        return incoming.map { message in
            guard let kept = shown[message.id] else { return message }
            if let readAt, !changed(message.id, since: readAt) {
                if kept != message.reactions { note(message.id) }
                return message
            }
            var message = message
            message.reactions = kept
            return message
        }
    }

    private mutating func settle(_ ask: Ask) {
        pending[ask.messageId]?[ask.key] = nil
        if pending[ask.messageId]?.isEmpty == true { pending[ask.messageId] = nil }
    }
}

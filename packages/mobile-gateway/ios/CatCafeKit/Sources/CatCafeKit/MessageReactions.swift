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
    /// where it was. When the phone is not sure what the Mac holds (`unsure`), all of them are faint. Nothing looks
    /// stuck that the Mac has not taken.
    public static func shown(_ reactions: [MessageReaction], pending: [String: Bool] = [:], unsure: Bool = false) -> [ShownReaction] {
        var out = reactions.map {
            ShownReaction(key: $0.key, isOwner: $0.isOwner, pending: unsure || ($0.isOwner && pending[$0.key] == false))
        }
        for (key, active) in pending.sorted(by: { $0.key < $1.key }) where active && !ownerHas(key, in: reactions) {
            out.append(ShownReaction(key: key, isOwner: true, pending: true))
        }
        return out
    }
}

/// Keeps the stickers shown in step with the Mac when its answers, its events and the pages read from it arrive out
/// of order. Everything the phone hears about a message's stickers is recorded with a count, whether the message is on
/// screen yet or not, and whether or not it changed anything.
/// - An event comes in the order the Mac made the changes, and while the stream is up every later change has its own
///   event, so the last event is what the Mac holds or a newer one is on its way: an event is always shown.
/// - An HTTP answer (a toggle's, a page, the message read again by id) is what the Mac held at some moment between the
///   request and its arrival, so which of two lands first says nothing about which is newer. One is shown when nothing
///   was heard for the message after its request went out. When only events were heard since, they stand. When an
///   answer heard since says otherwise, the two cannot be told apart: the message is unsure, shown faint, and read
///   again once nothing else is out for it; the first answer sent after that settles it.
public struct ReactionLedger: Sendable, Equatable {
    /// A stick (`active`) or peel of `key` on a message, sent when the ledger stood at `sentAt`.
    public struct Ask: Sendable, Equatable {
        public let messageId: String
        public let key: String
        public let active: Bool
        public let sentAt: Int
    }

    /// One thing heard for a message, at count `at`: an event, or an HTTP answer.
    private struct Heard: Sendable, Equatable {
        let at: Int
        let fromEvent: Bool
        let reactions: [MessageReaction]
    }

    /// How many things heard each message keeps; an answer whose request is older than those is unsure.
    private static let remembered = 32

    private var clock = 0
    private var heard: [String: [Heard]] = [:]
    /// The count of the last thing a message let go of (`remembered`).
    private var forgotten: [String: Int] = [:]
    /// What each message shows: its last event, or the last answer taken.
    private var known: [String: [MessageReaction]] = [:]
    /// The asks still out, by message and key (true: a stick): one per key at a time.
    public private(set) var pending: [String: [String: Bool]] = [:]
    /// Unsure messages, with the count when they became so: an answer sent at or after it settles them.
    public private(set) var unsure: [String: Int] = [:]
    /// Messages with a read again out (`startRead`).
    private var readsOut: Set<String> = []

    public init() {}

    /// Where the ledger stands: note it when a page read goes out, and give it back with what the page found.
    public var now: Int { clock }

    /// What `messageId` shows, nil when nothing was heard for it.
    public func known(_ messageId: String) -> [MessageReaction]? { known[messageId] }

    /// The Mac's event: the message's stickers as they are now, taken even when they are what shows, or the message
    /// is not on screen yet (a page on its way is corrected by it).
    public mutating func event(_ reactions: [MessageReaction], on messageId: String) {
        hear(reactions, on: messageId, fromEvent: true)
        known[messageId] = reactions
    }

    /// A stick, or a peel when he has `key` stuck in `current`; nil while an ask for that key is out.
    public mutating func ask(_ key: String, on messageId: String, current: [MessageReaction]) -> Ask? {
        guard pending[messageId]?[key] == nil else { return nil }
        let active = !MessageReactions.ownerHas(key, in: current)
        pending[messageId, default: [:]][key] = active
        return Ask(messageId: messageId, key: key, active: active, sentAt: clock)
    }

    /// The Mac took `ask` and answered the message's stickers: what to show, nil to leave what shows. Then
    /// `startRead`, in case it left the message unsure.
    public mutating func answered(_ ask: Ask, with reactions: [MessageReaction]) -> [MessageReaction]? {
        settle(ask)
        return fromMac(reactions, on: ask.messageId, sentAt: ask.sentAt)
    }

    /// `ask` got a refusal, or no answer (`unanswered`: the Mac may have taken it, so the message is unsure). Whether
    /// what shows (`current`) already has it done, brought by an event, so that nothing failed to report. Then
    /// `startRead`.
    public mutating func failed(_ ask: Ask, current: [MessageReaction], unanswered: Bool) -> Bool {
        settle(ask)
        if unanswered { clock += 1; unsure[ask.messageId] = clock }
        return MessageReactions.ownerHas(ask.key, in: current) == ask.active
    }

    /// Starts reading `messageId` again when that is due: it is unsure and nothing else is out for it (an ask, a
    /// read). Gives the count to hand back with what the read found (`read`), nil when no read is due.
    public mutating func startRead(_ messageId: String) -> Int? {
        guard unsure[messageId] != nil, pending[messageId] == nil, !readsOut.contains(messageId) else { return nil }
        readsOut.insert(messageId)
        return clock
    }

    /// What a read started at `readAt` found: what to show, nil to leave what shows. Then `startRead` again.
    public mutating func read(_ reactions: [MessageReaction], on messageId: String, readAt: Int) -> [MessageReaction]? {
        readsOut.remove(messageId)
        return fromMac(reactions, on: messageId, sentAt: readAt)
    }

    /// A read started by `startRead` got no answer: the message stays unsure.
    public mutating func readFailed(_ messageId: String) {
        readsOut.remove(messageId)
    }

    /// Messages read from the Mac going in over `held`, with the stickers each is to show: for a page read by a request
    /// sent at `readAt`, its own when they are taken (a message not on screen yet included), else what shows; for a
    /// message from an event (`readAt` nil), the ones heard or shown already, as stickers change only by their own
    /// events. Then `startRead` for the unsure ones.
    public mutating func takePage(_ incoming: [Message], over held: [Message], readAt: Int?) -> [Message] {
        var shown: [String: [MessageReaction]] = [:]
        for message in held where shown[message.id] == nil { shown[message.id] = message.reactions }
        return incoming.map { message in
            var message = message
            if let readAt {
                let taken = fromMac(message.reactions, on: message.id, sentAt: readAt)
                message.reactions = taken ?? known[message.id] ?? shown[message.id] ?? message.reactions
            } else if let kept = known[message.id] ?? shown[message.id] {
                message.reactions = kept
            }
            return message
        }
    }

    /// An HTTP answer sent at `sentAt` said `reactions`: judged against what was heard for the message since, then
    /// heard itself. What to show, nil to leave what shows.
    private mutating func fromMac(_ reactions: [MessageReaction], on messageId: String, sentAt: Int) -> [MessageReaction]? {
        let since = sentAt < (forgotten[messageId] ?? 0) ? nil : (heard[messageId] ?? []).filter { $0.at > sentAt }
        hear(reactions, on: messageId, fromEvent: false)
        let settles = unsure[messageId].map { sentAt >= $0 } ?? false
        if let since, !since.contains(where: { !$0.fromEvent && $0.reactions != reactions }) {
            if settles { unsure[messageId] = nil }
            // Events heard since stand; otherwise nothing since, or answers that agree.
            if since.contains(where: \.fromEvent) { return nil }
            known[messageId] = reactions
            return reactions
        }
        unsure[messageId] = clock
        return nil
    }

    private mutating func hear(_ reactions: [MessageReaction], on messageId: String, fromEvent: Bool) {
        clock += 1
        var list = heard[messageId] ?? []
        list.append(Heard(at: clock, fromEvent: fromEvent, reactions: reactions))
        if list.count > Self.remembered { forgotten[messageId] = list.removeFirst().at }
        heard[messageId] = list
    }

    private mutating func settle(_ ask: Ask) {
        pending[ask.messageId]?[ask.key] = nil
        if pending[ask.messageId]?.isEmpty == true { pending[ask.messageId] = nil }
    }
}

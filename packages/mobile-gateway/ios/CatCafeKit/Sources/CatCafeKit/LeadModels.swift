import Foundation

// The lead presentation (PROTOCOL.md "What the app shows"): reply bubbles, what a cat did before it
// answered, and the host draft that choices write into.

// MARK: - Process

/// What a cat did on the way to a reply, folded into one line above its words.
public struct ProcessSummary: Codable, Hashable, Sendable {
    public var toolCalls: Int
    public var durationMs: Int64?

    public init(toolCalls: Int, durationMs: Int64? = nil) {
        self.toolCalls = toolCalls
        self.durationMs = durationMs
    }

    enum CodingKeys: String, CodingKey { case toolCalls, durationMs }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        toolCalls = try c.decodeIfPresent(Int.self, forKey: .toolCalls) ?? 0
        durationMs = try c.decodeIfPresent(Int64.self, forKey: .durationMs)
    }
}

/// `GET /v1/conversations/:id/messages/:messageId/process`: the tool calls of one reply.
public struct ProcessDetail: Codable, Hashable, Sendable {
    public var messageId: String
    /// At most 80.
    public var steps: [ProcessStep]
    /// How many steps were left out.
    public var more: Int

    public init(messageId: String, steps: [ProcessStep], more: Int = 0) {
        self.messageId = messageId
        self.steps = steps
        self.more = more
    }

    enum CodingKeys: String, CodingKey { case messageId, steps, more }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        messageId = try c.decode(String.self, forKey: .messageId)
        steps = try c.decodeIfPresent([ProcessStep].self, forKey: .steps) ?? []
        more = try c.decodeIfPresent(Int.self, forKey: .more) ?? 0
    }
}

public struct ProcessStep: Codable, Hashable, Sendable {
    public enum Status: Hashable, Sendable, Codable {
        case ok, error, running
        case unknown(String)

        public init(from decoder: Decoder) throws {
            switch try decoder.singleValueContainer().decode(String.self) {
            case "ok": self = .ok
            case "error": self = .error
            case "running": self = .running
            case let raw: self = .unknown(raw)
            }
        }

        public func encode(to encoder: Encoder) throws {
            var container = encoder.singleValueContainer()
            switch self {
            case .ok: try container.encode("ok")
            case .error: try container.encode("error")
            case .running: try container.encode("running")
            case .unknown(let raw): try container.encode(raw)
            }
        }
    }

    /// The tool's human name, e.g. 「运行命令」.
    public var tool: String
    public var toolCopyKey: String?
    /// One line about what it did or found.
    public var summary: String
    public var status: Status
    public var at: EpochMs?

    public init(tool: String, summary: String, status: Status = .ok, at: EpochMs? = nil) {
        self.tool = tool
        self.summary = summary
        self.status = status
        self.at = at
    }

    enum CodingKeys: String, CodingKey { case tool, toolCopyKey, summary, status, at }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        tool = try c.decodeIfPresent(String.self, forKey: .tool) ?? ""
        toolCopyKey = try c.decodeIfPresent(String.self, forKey: .toolCopyKey)
        summary = try c.decodeIfPresent(String.self, forKey: .summary) ?? ""
        status = try c.decodeIfPresent(Status.self, forKey: .status) ?? .ok
        at = try c.decodeIfPresent(EpochMs.self, forKey: .at)
    }
}

// MARK: - Host draft

/// The host's draft of a conversation (the same one the desktop composer shows).
public struct Draft: Codable, Hashable, Sendable {
    public var text: String
    public var revision: Int

    public init(text: String, revision: Int) {
        self.text = text
        self.revision = revision
    }

    public static let empty = Draft(text: "", revision: 0)

    enum CodingKeys: String, CodingKey { case text, revision }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        text = try c.decodeIfPresent(String.self, forKey: .text) ?? ""
        revision = try c.decodeIfPresent(Int.self, forKey: .revision) ?? 0
    }
}

/// `PUT /v1/conversations/:id/draft`.
public struct SaveDraftRequest: Codable, Hashable, Sendable {
    public var text: String
    public var expectedRevision: Int
}

/// What a draft save came back with.
public enum DraftSaveResult: Equatable, Sendable {
    case saved(Draft)
    /// `409 draft_changed`: the host draft changed since `expectedRevision` (another device typed).
    case draftChanged(Draft)
}

/// The body of `409 draft_changed`.
struct DraftChangedBody: Decodable {
    var code: String
    var draft: Draft?
}

// MARK: - Presentation helpers

public extension Message {
    /// The bubbles the lead presentation shows: `bubbles`, or the whole text as one bubble
    /// when an older gateway sent none.
    var leadBubbles: [String] {
        if !bubbles.isEmpty { return bubbles }
        return hasLastWord ? [text] : []
    }
}

public extension Message {
    /// The reply ends in words of its own. One cut short, or one that closes with a card, may have only what the cat
    /// said on the way.
    var hasLastWord: Bool { !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }

    /// What the cat said on the way, when nothing came after it: then it is the answer, and is read in full.
    var earlierIsTheAnswer: Bool { !hasLastWord && !earlier.isEmpty }

    /// What the line above the words opens: thinking and steps, and what the cat said before its last word.
    var hasProcess: Bool { process != nil || (!earlier.isEmpty && !earlierIsTheAnswer) }
}

public extension MessageBlock.Card {
    /// What pressing a choice writes into the draft: 「<card title>：选「<label>」」.
    func draftSentence(for action: MessageBlock.Action) -> String {
        "\(title)：选「\(action.label)」"
    }
}

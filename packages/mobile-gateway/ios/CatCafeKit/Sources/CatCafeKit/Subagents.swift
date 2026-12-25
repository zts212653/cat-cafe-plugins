import Foundation

/// The helpers a cat sent off for one reply (gateway `subagents`). The host counts, orders and folds them, so the
/// phone says what the desktop says; it only draws. A helper is not a cat: no colour, face or name plate of its own.
public struct ReplySubagents: Codable, Hashable, Sendable {
    public var total: Int
    public var running: Int
    public var failed: Int
    public var interrupted: Int
    public var completed: Int
    /// The name of the batch they were sent off as.
    public var title: String?
    /// One list per phase of a batch; one unnamed list for everything else.
    public var phases: [Phase]

    public struct Phase: Codable, Hashable, Sendable {
        public var title: String?
        public var finished: Int
        public var total: Int
        public var shown: [Helper]
        /// The finished ones of a long list, behind one line.
        public var folded: [Helper]
    }

    public enum Status: String, Codable, Hashable, Sendable {
        case running, completed, failed, interrupted
    }

    public struct Helper: Codable, Hashable, Sendable, Identifiable {
        /// Opaque; names the helper within its reply.
        public var key: String
        /// What the cat called this piece of work; without it `taskId` is all there is.
        public var title: String?
        public var taskId: String
        public var name: String?
        public var status: Status
        /// 0 for the cat's own helper, 1 for a helper's helper; it follows the one that sent it.
        public var depth: Int
        public var startedAt: EpochMs?
        public var durationMs: Int64?
        /// While it runs: what it is on, and its calls so far.
        public var action: Action?
        public var toolUses: Int?
        /// Why it failed or stopped, in the provider's words.
        public var reason: String?
        /// How many reports it has to open.
        public var reports: Int

        public var id: String { key }
        /// A phone has no hover: a reason cut short in the list is read whole where the reports are.
        public var opens: Bool { reports > 0 || reason != nil }

        /// How long it has been running at `now`, or how long it took; nil when nobody said.
        public func elapsed(at now: EpochMs) -> Int64? {
            guard status == .running else { return durationMs }
            return startedAt.map { max(0, now - $0) }
        }
    }

    public struct Action: Codable, Hashable, Sendable {
        /// The desktop's word for it: `replyLayersCopy.status.<kind>`; `other` is `calling` with the tool's name.
        public var kind: String
        public var tool: String
    }

    /// What the line under a reply says, in order; how each is worded is the desktop's `subexecutionCopy`.
    public enum SummaryPart: Hashable, Sendable {
        case total(Int), allFinished, running(Int), failed(Int), interrupted(Int)
    }

    public var summary: [SummaryPart] {
        if completed == total { return [.total(total), .allFinished] }
        return [.total(total)] + [(running, SummaryPart.running(running)), (failed, .failed(failed)), (interrupted, .interrupted(interrupted))]
            .filter { $0.0 > 0 }.map(\.1)
    }

    public func helper(_ key: String) -> Helper? {
        for phase in phases {
            if let hit = phase.shown.first(where: { $0.key == key }) ?? phase.folded.first(where: { $0.key == key }) { return hit }
        }
        return nil
    }
}

/// `subagents` event: how the helpers of a reply still being written are doing. The finished reply carries them itself.
public struct SubagentsEvent: Codable, Hashable, Sendable {
    public var conversationId: String
    public var messageId: String
    public var catId: String
    public var subagents: ReplySubagents
}

/// `GET /v1/conversations/:id/messages/:messageId/subagents/:key`: what one helper reported, the one to read first at the front.
public struct SubagentReports: Codable, Hashable, Sendable {
    public var reports: [Report]

    /// The one to read first; nil while a helper that was sent out again has not reported anew.
    public var current: Report? { reports.first { $0.earlier != true } }
    public var earlier: [Report] { reports.filter { $0.earlier == true } }

    public struct Report: Codable, Hashable, Sendable, Identifiable {
        public enum Phase: String, Codable, Hashable, Sendable {
            case commentary, unknown
            case final = "final_answer"
        }

        public var id: String
        public var at: EpochMs
        public var phase: Phase
        /// Markdown.
        public var content: String
        public var earlier: Bool?
    }
}

extension Message {
    /// Anything of its own above its helpers: words, a card, a picture.
    public var saysSomething: Bool { !text.isEmpty || !blocks.isEmpty || !earlier.isEmpty || quote != nil }
}

extension Timeline {
    /// A reply that says a helper is still at work: it was read while the reply was being written.
    public static func helpersAtWork(_ messages: [Message]) -> Bool {
        messages.contains { ($0.subagents?.running ?? 0) > 0 }
    }

    /// The cats answering in one turn (from one thing the owner says to the next).
    /// Without a name plate the leading cat's words read as if they belonged to whoever spoke before, so when
    /// several cats answer in a turn it is named too. Returns the replies of such turns; `live` are the cats
    /// whose replies are still arriving, in the last turn.
    public static func repliesAmongSeveralCats(_ messages: [Message], live: Set<String> = []) -> Set<String> {
        var out = Set<String>()
        var turn: [(id: String, cat: String)] = []
        func close(_ alsoHere: Set<String>) {
            if alsoHere.union(turn.map(\.cat)).count > 1 { out.formUnion(turn.map(\.id)) }
            turn = []
        }
        for message in messages {
            switch message.author.kind {
            case .user: close([])
            case .cat: if let cat = message.author.catId { turn.append((message.id, cat)) }
            default: break
            }
        }
        close(live)
        return out
    }

    /// The cats that answered since the owner last spoke.
    public static func catsSinceOwner(_ messages: [Message]) -> Set<String> {
        Set(messages.reversed().prefix { $0.author.kind != .user }.compactMap { $0.author.kind == .cat ? $0.author.catId : nil })
    }
}

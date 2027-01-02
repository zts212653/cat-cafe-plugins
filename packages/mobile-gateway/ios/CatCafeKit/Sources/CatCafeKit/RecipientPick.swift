import CoreGraphics
import Foundation

/// Whom the message goes to and how hard that cat thinks, picked with one finger that never lifts, as Claude's app has it
/// for its model: up and down over the cats, sideways over the levels of the cat it is on. The rows stay as they were
/// when it opened, the cat it goes to now nearest the finger.
public struct RecipientPick: Equatable, Sendable {
    public struct Row: Equatable, Sendable, Identifiable {
        public let id: String
        /// What is written for it (`@opus55 `); nil when it has no `@` of its own.
        public let insert: String?
        /// The message goes to it already.
        public let receives: Bool
        /// Lowest first; fewer than two leave nothing to pick.
        public let levels: [String]
        public let level: String?

        public init(id: String, insert: String?, receives: Bool, levels: [String] = [], level: String? = nil) {
            self.id = id
            self.insert = insert
            self.receives = receives
            self.levels = levels
            self.level = level
        }
    }

    /// Nearest the finger first.
    public private(set) var rows: [Row]
    /// The row under the finger; one past the last is "All cats".
    public private(set) var at = 0
    /// The level under the finger, for the cat in `at`.
    public private(set) var level: String?
    /// The finger that opened it is still down.
    public var held = false
    private var sideways: CGFloat = 0
    /// Every cat's `@`, to know the one a draft begins with.
    private let inserts: [String]
    /// The cat picked while it is open; nil while the message goes where it went before.
    private var sentTo: String?

    public init?(rows: [Row], inserts: [String] = []) {
        guard let first = rows.first else { return nil }
        self.rows = rows
        self.inserts = inserts
        level = first.level
    }

    public var row: Row? { rows.indices.contains(at) ? rows[at] : nil }
    public var onAll: Bool { at == rows.count }

    /// Where the finger is, from where it went down: `rowHeight` up is the next row, `step` to the right the next level.
    public mutating func slide(_ by: CGSize, rowHeight: CGFloat, step: CGFloat) {
        let to = min(max(0, Int((-by.height / rowHeight).rounded())), rows.count)
        if to != at {
            go(to: to)
            sideways = by.width
        }
        guard let row, row.levels.count > 1, let from = row.levels.firstIndex(of: row.level ?? "") else { return }
        let index = from + Int(((by.width - sideways) / step).rounded())
        level = row.levels[min(max(0, index), row.levels.count - 1)]
    }

    public mutating func go(to index: Int) {
        at = min(max(0, index), rows.count)
        level = row?.level
    }

    /// The finger on the bar itself: `share` of its width, 0...1.
    public mutating func setLevel(at share: CGFloat) {
        guard let row, row.levels.count > 1 else { return }
        level = row.levels[min(max(0, Int(share * CGFloat(row.levels.count))), row.levels.count - 1)]
    }

    public mutating func step(up: Bool) {
        guard let row, let from = row.levels.firstIndex(of: level ?? "") else { return }
        level = row.levels[min(max(0, from + (up ? 1 : -1)), row.levels.count - 1)]
    }

    /// The draft as it goes to the cat under the finger; nil when it does already.
    public mutating func address(_ text: String, caret: Int) -> (text: String, caret: Int)? {
        guard let row, let insert = row.insert, sentTo.map({ $0 != row.id }) ?? !row.receives else { return nil }
        sentTo = row.id
        return Self.readdress(text, to: insert, among: inserts, caret: caret)
    }

    /// The level as it now stands, for the next one while it stays open.
    public mutating func keep() {
        guard let row else { return }
        rows[at] = Row(id: row.id, insert: row.insert, receives: row.receives, levels: row.levels, level: level)
    }

    /// The cats offered: those it goes to, then who spoke here, newest first, then `also` (the cats this conversation is
    /// set to), then the rest as the `@` panel has them.
    public init?(recipients: [String], content: MentionPanelContent, also: [String], limit: Int, effort: (String) -> MemberEffort?) {
        let members = content.flatItems.filter { $0.kind == .member }
        let insert = Dictionary(members.map { ($0.targetId, $0.insert) }, uniquingKeysWith: { first, _ in first })
        let spoke = members.filter { $0.inThreadRank != nil }.sorted { $0.inThreadRank! < $1.inThreadRank! }.map(\.targetId)
        var ids: [String] = []
        for id in recipients + (spoke + also + members.map(\.targetId)).filter({ insert[$0] != nil }) where !ids.contains(id) { ids.append(id) }
        self.init(rows: ids.prefix(max(1, limit)).map { id in
            let set = effort(id)
            return Row(id: id, insert: insert[id], receives: recipients.contains(id),
                       levels: set.map { $0.options.isEmpty ? [] : $0.levels } ?? [], level: set?.upcoming)
        }, inserts: Array(insert.values))
    }

    /// The draft sent to another cat, as the desktop does it: the one `@` it begins with gives way, and with none or
    /// several the new one goes in front. `caret` keeps its place among the words.
    static func readdress(_ text: String, to insert: String, among inserts: [String], caret: Int) -> (text: String, caret: Int) {
        if text.hasPrefix(insert) { return (text, caret) }
        let old = inserts.first { other in
            text.hasPrefix(other) && text.dropFirst(other.count).first { !$0.isWhitespace } != "@"
        } ?? ""
        let words = text.dropFirst(old.count)
        let shift = insert.utf16.count - (text.utf16.count - words.utf16.count)
        return (insert + words, max(insert.utf16.count, caret + shift))
    }
}

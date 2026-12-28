/// Those outside this home he talks with, as one line of Home: a line for each plugin that keeps such conversations. The
/// gateway says who came and where the line stands, so the phone and the desktop show the same.
public struct OutsideLine: Codable, Hashable, Sendable, Identifiable {
    /// The same words in both languages.
    public struct Words: Codable, Hashable, Sendable {
        public var zh: String
        public var en: String

        public func said(in language: ShellLanguage) -> String { language == .en ? en : zh }
    }

    public struct Talk: Codable, Hashable, Sendable, Identifiable {
        public var conversationId: String
        public var title: String
        /// Who writes from there, or how many homes are in the group.
        public var by: Words?
        public var face: String?
        public var at: EpochMs
        /// Why he should look: someone came.
        public var waits: Words?

        public var id: String { conversationId }
        public var facePath: String? { face.map { "/v1/faces/\($0)" } }
    }

    public var id: String
    public var label: Words
    public var icon: String?
    public var at: EpochMs
    /// The home row it stands above; nil: below them all.
    public var before: String?
    public var conversations: [Talk]

    /// The plugin's own mark, in one colour.
    public var iconPath: String? { icon.map { "/v1/faces/\($0)" } }
    public var came: [Talk] { conversations.filter { $0.waits != nil } }
    /// The one who came, when nobody else did: the line leads straight to him.
    public var onlyOne: Talk? { came.count == 1 ? came.first : nil }

    /// Those under it, once it is unfolded with `shown`: who comes after that goes on top, and nobody else moves.
    public func under(_ shown: [String]) -> [Talk] {
        came.filter { !shown.contains($0.id) } + shown.compactMap { id in conversations.first { $0.id == id } }
    }

    /// Everyone, once he asks for the rest: those he sees stay where they are, the others follow.
    public func everyone(after shown: [String]) -> [String] {
        let seen = under(shown).map(\.id)
        return seen + conversations.map(\.id).filter { !seen.contains($0) }
    }
}

/// What Home lists: a conversation, or a line for those outside.
public enum HomeEntry: Hashable, Sendable, Identifiable {
    case star(HomeStar)
    case outside(OutsideLine)

    public var id: String {
        switch self {
        case .star(let star): star.id
        case .outside(let line): line.id
        }
    }
}

extension HomeResponse {
    /// The home rows with each line for those outside in its place.
    public var list: [HomeEntry] {
        let stars = rows
        let placed = Dictionary(grouping: outside) { line in stars.contains { $0.id == line.before } ? line.before : nil }
        return stars.flatMap { star in (placed[star.id] ?? []).map(HomeEntry.outside) + [.star(star)] } + (placed[nil] ?? []).map(HomeEntry.outside)
    }
}

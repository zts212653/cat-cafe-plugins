import Foundation

/// File paths written in a cat's reply (`docs/x.md`, `src/a.ts:12`, `` `README` ``), which the desktop draws as small
/// tags that open the file (Task 640 ⑨). Which words count, and where they stand, are the desktop's
/// `remarkChatReferences` (cat-cafe packages/web/src/components/chat-references/remark-chat-references.ts at
/// 9a5055e0's host): inline code counts whole, prose is cut by its `token` pattern, and code blocks, images and the
/// words of a link are left alone. Web addresses and commit numbers, which the desktop also tags, are not drawn on
/// the phone yet. Like the desktop, the phone draws a tag only for what the host found: these are only candidates.
public enum ChatReferences {
    /// A reference and where it stands in an inline text, in UTF-16 units of the text's characters.
    public struct Located: Hashable, Sendable {
        public let range: NSRange
        public let reference: String
    }

    /// The references in one inline text (a paragraph, heading or list item, as parsed for display), in order.
    public static func locate(in inline: AttributedString) -> [Located] {
        var found: [Located] = []
        var prose = ""
        var proseStart = 0
        var offset = 0
        func flushProse() {
            for token in tokens(in: prose) {
                found.append(Located(range: NSRange(location: proseStart + token.range.location, length: token.range.length),
                                     reference: token.reference))
            }
            prose = ""
        }
        for run in inline.runs {
            let words = String(inline[run.range].characters)
            let length = words.utf16.count
            defer { offset += length }
            let code = run.inlinePresentationIntent?.contains(.code) == true
            if code || run.link != nil {
                flushProse()
                if code, isFileReference(words) {
                    found.append(Located(range: NSRange(location: offset, length: length), reference: words))
                }
                proseStart = offset + length
            } else {
                if prose.isEmpty { proseStart = offset }
                prose += words
            }
        }
        flushProse()
        return found
    }

    /// Every reference a message's Markdown names, once each, in order: what the phone asks the host about.
    public static func candidates(in markdown: String) -> [String] {
        var seen = Set<String>()
        var out: [String] = []
        func take(_ inline: String) {
            let options = AttributedString.MarkdownParsingOptions(interpretedSyntax: .inlineOnlyPreservingWhitespace)
            let parsed = (try? AttributedString(markdown: inline, options: options)) ?? AttributedString(inline)
            for located in locate(in: parsed) where seen.insert(located.reference).inserted {
                out.append(located.reference)
            }
        }
        func walk(_ text: String) {
            for block in MarkdownBlock.parse(text) {
                switch block {
                case .paragraph(let words), .heading(_, let words), .listItem(_, _, let words): take(words)
                case .quote(let words): walk(words)
                case .table(let table): (table.headers + table.rows.flatMap { $0 }).forEach(take)
                case .code, .rule: break
                }
            }
        }
        walk(markdown)
        return out
    }

    /// A path the host may know: the desktop's path shape (`isChatPathCandidate`), not a web address, not a commit
    /// number (those are not drawn on the phone yet), and not one of the app's own pages, which start with a slash as
    /// a path does (`/thread/…`, `/memory?…`, `/settings?…`: the desktop's `isAppLink`).
    public static func isFileReference(_ value: String) -> Bool {
        guard !value.isEmpty, !hasPrefix(value, #"^https?://"#), !matches(#"^[0-9a-fA-F]{7,40}$"#, value),
              !matches(#"^/(?:thread|group)/[^/?#]+(?:\?[^#]*)?$|^/(?:memory|settings)\?"#, value) else { return false }
        return WorkspacePath.isCandidate(value)
    }

    /// The desktop's `token`: a word after the start, a space or opening punctuation, ending at a space or closing
    /// punctuation, that is a web address, a rooted path, a path with a folder, a file name with an extension and an
    /// optional `:line[:column]`, or a commit number; closing punctuation stays outside it.
    static func tokens(in prose: String) -> [(range: NSRange, reference: String)] {
        guard !prose.isEmpty else { return [] }
        let ns = prose as NSString
        return token.matches(in: prose, range: NSRange(location: 0, length: ns.length)).compactMap { match in
            let whole = match.range(at: 2)
            guard whole.location != NSNotFound else { return nil }
            let written = ns.substring(with: whole)
            let reference = written.replacingOccurrences(of: #"[.,;:!?，。；：、！？]+$"#, with: "", options: .regularExpression)
            guard isFileReference(reference) else { return nil }
            return (NSRange(location: whole.location, length: (reference as NSString).length), reference)
        }
    }

    private static let stop = #"\s<>\[\]）)」』】》，。；、“‘"#
    private static let token = try! NSRegularExpression(pattern:
        #"(^|[\s（(「『【《，。；：、“‘])("#
        + #"(?:https?://[^"# + stop + #"]+)"#
        + #"|(?:[~.]?/[^"# + stop + #"]+)"#
        + #"|(?:[\p{L}\p{N}_@.-]+/[^"# + stop + #"]*)"#
        + #"|(?:[\p{L}\p{N}_@.-]+\.[a-zA-Z0-9]{1,12}(?::[1-9][0-9]*(?::[1-9][0-9]*)?)?)"#
        + #"|(?:[a-fA-F0-9]{7,40})"#
        + #")(?=\[wt:|$|[\s）)」』】》，。；、“‘.,;:!?！？：])"#)

    private static func hasPrefix(_ value: String, _ pattern: String) -> Bool { matches(pattern, value, caseInsensitive: true) }

    private static func matches(_ pattern: String, _ value: String, caseInsensitive: Bool = false) -> Bool {
        value.range(of: pattern, options: caseInsensitive ? [.regularExpression, .caseInsensitive] : .regularExpression) != nil
    }
}

/// What the host found for a reference in a reply, as the gateway passes it on: never where the file sits on the Mac.
public struct ChatReferenceTarget: Codable, Hashable, Sendable {
    public enum Kind: String, Codable, Sendable { case file, directory, missing }
    public let kind: Kind
    /// The file's name, its folder inside the project (`docs/`, empty at the top) and the line the reference named.
    public let name: String?
    public let directory: String?
    public let line: Int?
    public let mime: String?
    public let size: Int?
    public let modifiedAt: String?

    public init(kind: Kind, name: String? = nil, directory: String? = nil, line: Int? = nil, mime: String? = nil,
                size: Int? = nil, modifiedAt: String? = nil) {
        self.kind = kind
        self.name = name
        self.directory = directory
        self.line = line
        self.mime = mime
        self.size = size
        self.modifiedAt = modifiedAt
    }
}

/// `POST /v1/conversations/:id/messages/:messageId/references`: one result per asked reference, in order.
public struct ChatReferenceResults: Codable, Sendable {
    public struct Result: Codable, Sendable {
        public let reference: String
        public let target: ChatReferenceTarget?
    }
    public let results: [Result]
}

/// `GET …/references/preview?reference=`: the file's start (or the lines around the one named), read-only.
public struct ChatReferencePreview: Codable, Hashable, Sendable {
    public struct Lines: Codable, Hashable, Sendable {
        public let startLine: Int
        public let lines: [String]
        public let truncated: Bool

        public init(startLine: Int, lines: [String], truncated: Bool) {
            self.startLine = startLine
            self.lines = lines
            self.truncated = truncated
        }
    }
    public let kind: ChatReferenceTarget.Kind
    public let name: String?
    public let directory: String?
    public let line: Int?
    public let mime: String?
    public let size: Int?
    public let modifiedAt: String?
    /// The whole file's lines; nil when the host read only its start.
    public let lineCount: Int?
    public let preview: Lines?
    /// Why there is no preview of a file: `binary`.
    public let reason: String?

    public init(kind: ChatReferenceTarget.Kind, name: String? = nil, directory: String? = nil, line: Int? = nil,
                mime: String? = nil, size: Int? = nil, modifiedAt: String? = nil, lineCount: Int? = nil,
                preview: Lines? = nil, reason: String? = nil) {
        self.kind = kind
        self.name = name
        self.directory = directory
        self.line = line
        self.mime = mime
        self.size = size
        self.modifiedAt = modifiedAt
        self.lineCount = lineCount
        self.preview = preview
        self.reason = reason
    }
}

extension ChatReferencePreview {
    /// What a text file's preview shows: its lines, or why none came.
    public enum Shown: Equatable, Sendable {
        case lines(Lines)
        /// The named line is past the end of the file: it got shorter since the reply.
        case pastEnd(line: Int)
        /// Its first line alone is longer than the gateway sends (a minified file), or the host read none of it.
        case tooLong
    }

    /// nil when there are no lines to show (`reason`, a folder, a gone file).
    public var shown: Shown? {
        guard let preview else { return nil }
        guard preview.lines.isEmpty, preview.truncated else { return .lines(preview) }
        if let line, let lineCount, line > lineCount { return .pastEnd(line: line) }
        return .tooLong
    }
}

extension ChatReferencePreview.Lines {
    /// The first and last shown line, when they are not the whole file of `count` lines.
    public func shownRange(of count: Int) -> ClosedRange<Int>? {
        guard !lines.isEmpty else { return nil }
        let last = startLine + lines.count - 1
        return startLine > 1 || last < count ? startLine...last : nil
    }
}

extension GatewayError {
    /// The desktop is away for now: no line to it, or its workspace answered 503 (restarting). The same ask may work
    /// later.
    public var isDesktopAway: Bool {
        if case .http(503, _, _) = self { return true }
        return isUnreachable
    }
}

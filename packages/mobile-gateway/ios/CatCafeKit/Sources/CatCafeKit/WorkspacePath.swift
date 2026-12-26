import Foundation

/// A link in a reply to a file in the workspace (`[字](docs/x.md)`, `docs/x.md#L12`, `file:///…`). The desktop opens it
/// in its workspace; the phone has no workspace, so a tap says where it opens instead of doing nothing.
///
/// Which links count, and how they read, are the desktop's: `isChatPathCandidate`
/// (cat-cafe packages/shared/src/chat-references.ts at 19b8dbe6489) and `localLinkReference`
/// (packages/web/src/components/chat-references/remark-chat-references.ts). In-app links (`/thread/…`, `/group/…`)
/// and web addresses are not file links.
public struct WorkspacePath: Hashable, Sendable, Identifiable {
    /// The path as written, decoded.
    public let path: String
    /// The line a `#L12` link pointed at.
    public let line: Int?

    public var id: String { reference }

    /// What the desktop calls the link: the path, then `:12` for a line.
    public var reference: String { line.map { "\(path):\($0)" } ?? path }

    /// The last part of the path, for the title.
    public var name: String {
        path.split(separator: "/").last.map(String.init) ?? path
    }

    public var isDirectory: Bool { path.hasSuffix("/") }

    public init?(_ url: URL) {
        if url.scheme == "file" {
            let path = url.path(percentEncoded: false)
            guard !path.isEmpty else { return nil }
            self.path = path
            line = nil
            return
        }
        guard url.scheme == nil, InAppLink(url) == nil else { return nil }
        let pieces = url.relativeString.split(separator: "#", omittingEmptySubsequences: false).map(String.init)
        let written = pieces[0]
        let path = written.removingPercentEncoding ?? written
        guard Self.isCandidate(path) else { return nil }
        self.path = path
        let fragment = pieces.count > 1 ? pieces[1] : ""
        line = Self.matches(#"^L[1-9]\d*$"#, fragment) ? Int(fragment.dropFirst()) : nil
    }

    /// `isChatPathCandidate`: not a web address, one line, and shaped like a name, a rooted path, a path with folders,
    /// or a file name with an extension (and an optional `:line[:column]`).
    static func isCandidate(_ value: String) -> Bool {
        guard value.utf16.count <= 2048,
              !value.contains(where: { $0 == "\n" || $0 == "\r" || $0 == "\0" }),
              !matches(#"^[a-z][a-z0-9+.-]*://"#, value, caseInsensitive: true),
              !value.hasPrefix("//"), !value.hasPrefix("#") else { return false }
        return matches(#"^[\p{L}\p{N}_@-]+$"#, value)
            || matches(#"^(?:/|~/|\.\.?/)"#, value)
            || matches(#"^(?:[^\s<>*?"|:]+/)+[^<>*?"|]*$"#, value)
            || matches(#"^[^\s<>*?"|/]+\.[a-z0-9]{1,12}(?::[1-9]\d*(?::[1-9]\d*)?)?$"#, value, caseInsensitive: true)
    }

    private static func matches(_ pattern: String, _ value: String, caseInsensitive: Bool = false) -> Bool {
        guard let regex = try? NSRegularExpression(pattern: pattern, options: caseInsensitive ? [.caseInsensitive] : []) else {
            return false
        }
        return regex.firstMatch(in: value, range: NSRange(value.startIndex..., in: value)) != nil
    }
}

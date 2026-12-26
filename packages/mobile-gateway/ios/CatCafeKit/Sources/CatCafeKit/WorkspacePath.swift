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
        if url.scheme?.lowercased() == "file" {
            guard let local = Self.localFile(url) else { return nil }
            path = local.path
            line = local.line
            return
        }
        guard InAppLink(url) == nil else { return nil }
        let pieces = url.relativeString.split(separator: "#", omittingEmptySubsequences: false).map(String.init)
        let written = pieces[0]
        // `demo.swift:12` reads to Foundation as the scheme `demo.swift`; a scheme is otherwise not a file
        // (`mailto:demo@example.com` fits the desktop's file-name shape too, so it is held to the stricter one here).
        guard url.scheme == nil || Self.matches(Self.rootFileWithLine, written, caseInsensitive: true) else { return nil }
        let path = written.removingPercentEncoding ?? written
        guard Self.isCandidate(path) else { return nil }
        self.path = path
        let fragment = pieces.count > 1 ? pieces[1] : ""
        line = Self.matches(#"^L[1-9][0-9]*$"#, fragment) ? Int(fragment.dropFirst()) : nil
    }

    /// A file name at the top of the workspace with its line: `demo.swift:12`, `demo.swift:12:4`.
    private static let rootFileWithLine = #"^[^:\s<>*?"|/]+\.[a-z0-9]{1,12}:[1-9][0-9]*(?::[1-9][0-9]*)?$"#

    /// `parseLocalFileUrl` (cat-cafe packages/shared/src/local-file-url.ts): a `file:` URL on this computer naming one
    /// exact path, with no query, no `//` or encoded slashes and no control characters; `#L12` and `#L12-L30` give line 12.
    private static func localFile(_ url: URL) -> (path: String, line: Int?)? {
        let href = url.absoluteString
        guard matches(#"^file://(?:localhost)?/"#, href, caseInsensitive: true), !hasControl(href) else { return nil }
        if let host = url.host(percentEncoded: true), !host.isEmpty, host.lowercased() != "localhost" { return nil }
        if let query = url.query(percentEncoded: true), !query.isEmpty { return nil }
        let encoded = url.path(percentEncoded: true)
        guard encoded.hasPrefix("/"), !encoded.hasPrefix("//"), !matches("%(?:2f|5c)", encoded, caseInsensitive: true),
              let path = encoded.removingPercentEncoding, !hasControl(path) else { return nil }
        let fragment = url.fragment(percentEncoded: true) ?? ""
        let line = firstGroup(#"^L([1-9][0-9]*)(?:-L[1-9][0-9]*)?$"#, fragment).flatMap { Int($0) }
        return (path, line)
    }

    private static func hasControl(_ value: String) -> Bool {
        value.unicodeScalars.contains { $0.value < 0x20 || $0.value == 0x7F }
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
            || matches(#"^[^\s<>*?"|/]+\.[a-z0-9]{1,12}(?::[1-9][0-9]*(?::[1-9][0-9]*)?)?$"#, value, caseInsensitive: true)
    }

    private static func matches(_ pattern: String, _ value: String, caseInsensitive: Bool = false) -> Bool {
        guard let regex = try? NSRegularExpression(pattern: pattern, options: caseInsensitive ? [.caseInsensitive] : []) else {
            return false
        }
        return regex.firstMatch(in: value, range: NSRange(value.startIndex..., in: value)) != nil
    }

    private static func firstGroup(_ pattern: String, _ value: String) -> String? {
        guard let regex = try? NSRegularExpression(pattern: pattern),
              let match = regex.firstMatch(in: value, range: NSRange(value.startIndex..., in: value)),
              let range = Range(match.range(at: 1), in: value) else { return nil }
        return String(value[range])
    }
}

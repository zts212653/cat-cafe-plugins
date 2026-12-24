import Foundation

/// Active `@` mention query detected at the composer cursor.
public struct MentionTrigger: Equatable, Hashable, Sendable {
    /// Text typed after `@` (without `@`).
    public var query: String
    /// UTF-16 offset of `@` in the composer string.
    public var startUTF16: Int
    /// UTF-16 offset of the end of the `@query` token.
    public var endUTF16: Int

    public init(query: String, startUTF16: Int, endUTF16: Int) {
        self.query = query
        self.startUTF16 = startUTF16
        self.endUTF16 = endUTF16
    }
}

/// `@` trigger detection and insertion for the composer. What the panel offers is `MentionPanel` (the desktop picker).
public enum MentionPicker {
    public static let maxQueryLength = 12

    /// Detects an active `@query` immediately before `cursorUTF16` (or the end of `text` when omitted).
    /// Trigger rules match the desktop composer: `@` must be at the start of the text or preceded by whitespace,
    /// and the fragment after `@` contains no whitespace and at most `maxQueryLength` characters.
    public static func detectTrigger(in text: String, cursorUTF16: Int? = nil) -> MentionTrigger? {
        let utf16 = text.utf16
        let end = min(max(0, cursorUTF16 ?? utf16.count), utf16.count)
        guard end > 0 else { return nil }
        let prefix = String(utf16.prefix(end)) ?? ""
        guard let atIdx = prefix.lastIndex(of: "@") else { return nil }
        if atIdx > prefix.startIndex {
            let before = prefix[prefix.index(before: atIdx)]
            if !before.isWhitespace && !before.isNewline { return nil }
        }
        let queryStart = prefix.index(after: atIdx)
        let query = String(prefix[queryStart...])
        if query.count > maxQueryLength { return nil }
        if query.contains(where: { $0.isWhitespace || $0.isNewline }) { return nil }
        let startUTF16 = prefix[..<atIdx].utf16.count
        return MentionTrigger(query: query, startUTF16: startUTF16, endUTF16: end)
    }

    /// Replaces the triggered `@query` with the chosen item's `insert` (`@opus55 `), and returns the text and the UTF-16
    /// cursor after it. The trailing space is left out when the text after the cursor already starts with one.
    public static func apply(insert: String, to text: String, trigger: MentionTrigger) -> (text: String, cursorUTF16: Int) {
        let utf16 = text.utf16
        let safeStart = min(max(0, trigger.startUTF16), utf16.count)
        let safeEnd = min(max(safeStart, trigger.endUTF16), utf16.count)
        let startIndex = utf16.index(utf16.startIndex, offsetBy: safeStart)
        let endIndex = utf16.index(utf16.startIndex, offsetBy: safeEnd)
        let head = String(text[..<startIndex])
        let tail = String(text[endIndex...])
        let tailStartsWithSpace = tail.first.map { $0.isWhitespace || $0.isNewline } ?? false
        let inserted = tailStartsWithSpace && insert.hasSuffix(" ") ? String(insert.dropLast()) : insert
        return (head + inserted + tail, safeStart + inserted.utf16.count)
    }

    /// Returns the cat explicitly `@`-mentioned by the first token of `text`, if any.
    /// Matches case-insensitively against each cat's `handle`, `handles`, or `@<id>`.
    public static func leadingMentionedCat(in text: String, cats: [MentionCat]) -> MentionCat? {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard trimmed.hasPrefix("@") else { return nil }
        let delimiters = CharacterSet.whitespacesAndNewlines.union(CharacterSet(charactersIn: ":,，：.。;；!?！？()（）[]【】"))
        let rawToken = String(trimmed.prefix { ch in
            !ch.unicodeScalars.allSatisfy { delimiters.contains($0) }
        })
        let token = rawToken.lowercased()
        guard token.count > 1 else { return nil }
        let bare = String(token.dropFirst())
        for cat in cats {
            var candidates: [String] = [cat.handle, "@\(cat.id)"]
            candidates.append(contentsOf: cat.handles)
            for candidate in candidates {
                let norm = candidate.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
                let normWithAt = norm.hasPrefix("@") ? norm : "@\(norm)"
                if normWithAt == token || norm == bare {
                    return cat
                }
            }
        }
        return nil
    }
}

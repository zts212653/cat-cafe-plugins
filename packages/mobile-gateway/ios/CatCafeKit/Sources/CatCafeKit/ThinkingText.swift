/// The folded line of a reply's thinking, by the desktop's rules (cat-cafe `ReplyThinkingRow`,
/// packages/web/src/components/reply-layers/ReplyRecord.tsx at 19b8dbe6489).
public enum ThinkingText {
    /// The start of the text on one line: runs of white space as one space, at most 160 characters, then 「…」.
    public static func preview(_ text: String) -> String {
        let words = text.split(whereSeparator: { $0.isWhitespace }).joined(separator: " ")
        return words.count > 160 ? String(words.prefix(160)) + "…" : words
    }

    /// Long enough that the opened text gets a second button to fold it, at its end:
    /// more than 280 characters, or more than four lines.
    public static func isLong(_ text: String) -> Bool {
        text.utf16.count > 280 || text.unicodeScalars.reduce(1) { $1 == "\n" ? $0 + 1 : $0 } > 4
    }
}

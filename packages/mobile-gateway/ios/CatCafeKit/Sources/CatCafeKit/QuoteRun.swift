import Foundation

/// Several Markdown blocks of one message shown as one selectable text, so a selection can run from one
/// paragraph into the next (as in ChatGPT). `text` is what is shown: each piece's marker (a list number or
/// bullet, never quoted) and its visible words, the pieces joined by line breaks. A selected range maps back
/// to the visible words, one line per piece, and to the span of the message's Markdown it covers.
public struct QuoteRun: Sendable {
    public struct Piece: Sendable {
        /// Shown before the words (「1. 」, 「● 」), not part of a quote.
        public let marker: String
        /// The block's words as shown (its inline Markdown rendered).
        public let rendered: String
        /// The block's Markdown, as `MarkdownBlock.located` gave it.
        public let markdown: String
        /// Where the block's Markdown sits in the message body.
        public let origin: [ReplyPositions.Span]

        public init(marker: String = "", rendered: String, markdown: String, origin: [ReplyPositions.Span]) {
            self.marker = marker
            self.rendered = rendered
            self.markdown = markdown
            self.origin = origin
        }
    }

    public let pieces: [Piece]
    /// The shown text, UTF-16 offsets as in UITextView.
    public let text: String
    /// Where each piece's words (after its marker) start in `text`.
    public let starts: [Int]

    public init(_ pieces: [Piece]) {
        self.pieces = pieces
        var text = ""
        var starts: [Int] = []
        for (index, piece) in pieces.enumerated() {
            if index > 0 { text += "\n" }
            text += piece.marker
            starts.append(text.utf16.count)
            text += piece.rendered
        }
        self.text = text
        self.starts = starts
    }

    /// The quote for `range` of `text`: the selected words of each piece it touches, one line per piece,
    /// and the body span from the first selected word to the last (nil when a piece cannot be placed in the
    /// body, or the quote had to be shortened). Nil when only markers or line breaks are selected.
    public func select(_ range: NSRange) -> QuoteSelection? {
        var lines: [String] = []
        var start: Int?
        var end: Int?
        var placed = true
        for (index, piece) in pieces.enumerated() {
            let from = starts[index]
            let to = from + piece.rendered.utf16.count
            let low = max(range.location, from)
            let high = min(range.upperBound, to)
            guard high > low else { continue }
            let one = QuoteSelection.select(NSRange(location: low - from, length: high - low),
                                            rendered: piece.rendered, markdown: piece.markdown).inBody(piece.origin)
            guard !one.text.isEmpty else { continue }
            lines.append(one.text)
            if let at = one.range {
                if start == nil { start = at.location }
                end = at.upperBound
            } else {
                placed = false
            }
        }
        guard !lines.isEmpty else { return nil }
        let joined = lines.joined(separator: "\n")
        let text = SendLimits.truncateQuoteUTF16(joined)
        guard placed, text == joined, let start, let end, end > start else { return QuoteSelection(text: text, range: nil) }
        return QuoteSelection(text: text, range: NSRange(location: start, length: end - start))
    }
}

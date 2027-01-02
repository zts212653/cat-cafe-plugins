import CatCafeKit
import SwiftUI
import UIKit

/// Consecutive paragraphs, headings and list items of a settled message shown as one read-only text, so a
/// long-press selection can be dragged from one into the next, with 「引用回复」 first in the edit menu.
/// Looks as the separate blocks did: the same fonts, line spacing, 9 pt between blocks, list markers hanging.
struct SelectableRun: View {
    let blocks: [MarkdownBlock.Located]
    let fontSize: CGFloat
    let heading: (Int) -> (size: CGFloat, weight: UIFont.Weight, color: Color)
    let fill: Bool
    let onQuote: (QuoteSelection) -> Void
    /// Inside a quote: the words slant (`SelectableAttributed.slanted`).
    var slanted = false
    var chips: FileChipContext? = nil

    var body: some View {
        let built = SelectableRunText.build(blocks, fontSize: fontSize, heading: heading, chips: chips)
        let (attributed, key) = slanted ? SelectableAttributed.slanted(built.attributed, key: built.key) : (built.attributed, built.key)
        SelectableTextView(
            attributedText: attributed,
            cacheKey: key,
            fill: fill,
            onQuote: onQuote,
            resolve: { built.run.select($0) }
        )
    }

    /// Whether `block` joins a run (the rest keep their own view: quotes, code, tables, rules).
    static func joins(_ block: MarkdownBlock) -> Bool {
        switch block {
        case .paragraph, .heading, .listItem: true
        default: false
        }
    }
}

@MainActor
enum SelectableRunText {
    struct Built {
        let attributed: NSAttributedString
        let key: String
        let run: QuoteRun
    }

    /// One block as shown, its quote piece, and the line break that follows it.
    private struct Part {
        let shown: NSAttributedString
        let key: String
        let piece: QuoteRun.Piece
        /// The break after the block: its last paragraph's style and its font. Set from the block's style rather
        /// than read from the shown text, which can be empty (a heading or a link with no words of its own).
        let breakAttributes: [NSAttributedString.Key: Any]
    }

    /// Only the look is kept: two runs can look the same yet sit in different places of the body (the same words
    /// on both sides of a rule), so where a block sits always comes from the blocks being shown.
    private static var cache: [String: NSAttributedString] = [:]

    static func build(_ blocks: [MarkdownBlock.Located], fontSize: CGFloat,
                      heading: (Int) -> (size: CGFloat, weight: UIFont.Weight, color: Color),
                      chips: FileChipContext? = nil) -> Built {
        var parts: [Part] = []
        for (index, located) in blocks.enumerated() {
            let last = index == blocks.count - 1
            switch located.block {
            case .paragraph(let text):
                parts.append(piece(text, origin: located.spans, size: fontSize, lineSpacing: fontSize * 0.38,
                                   weight: .regular, before: 0, last: last, chips: chips))
            case .heading(let level, let text):
                let style = heading(level)
                parts.append(piece(text, origin: located.spans, size: style.size, lineSpacing: style.size * 0.25,
                                   weight: style.weight, color: UIColor(style.color), before: index == 0 ? 0 : 2, last: last,
                                   chips: chips))
            case .listItem(let number, let depth, let text):
                parts.append(piece(text, origin: located.spans, size: fontSize, lineSpacing: fontSize * 0.32,
                                   weight: .regular, before: 0, last: last, list: (number, depth), chips: chips))
            default:
                continue
            }
        }
        let key = "run|\(fontSize)|" + parts.map(\.key).joined(separator: "\u{1}")
        let run = QuoteRun(parts.map(\.piece))
        if let hit = cache[key] { return Built(attributed: hit, key: key, run: run) }
        let joined = NSMutableAttributedString()
        for (index, part) in parts.enumerated() {
            // The break belongs to the block before it, so it carries that block's last paragraph style.
            if index > 0 { joined.append(NSAttributedString(string: "\n", attributes: parts[index - 1].breakAttributes)) }
            joined.append(part.shown)
        }
        if cache.count > 400 { cache.removeAll(keepingCapacity: true) }
        cache[key] = joined
        return Built(attributed: joined, key: key, run: run)
    }

    private static func piece(
        _ text: String,
        origin: [ReplyPositions.Span],
        size: CGFloat,
        lineSpacing: CGFloat,
        weight: UIFont.Weight,
        color: UIColor = UIColor(Palette.ink),
        before: CGFloat,
        last: Bool,
        list: (number: Int?, depth: Int)? = nil,
        chips: FileChipContext? = nil
    ) -> Part {
        let (words, wordsKey) = SelectableAttributed.inlineMarkdown(text, fontSize: size, lineSpacing: lineSpacing, weight: weight,
                                                                    color: color, chips: chips)
        let base = NSMutableParagraphStyle()
        base.lineSpacing = lineSpacing
        base.lineBreakMode = .byWordWrapping
        let out = NSMutableAttributedString()
        var marker = ""
        if let list {
            // The marker hangs left of the words, as the separate list rows did (8 pt gap, 16 pt a level).
            let indent = CGFloat(list.depth) * 16 + 2
            let shown: NSAttributedString
            if let number = list.number {
                let font = UIFont.monospacedDigitSystemFont(ofSize: size, weight: .regular)
                shown = NSAttributedString(string: "\(number).", attributes: [.font: font, .foregroundColor: UIColor(Palette.muted)])
            } else {
                shown = NSAttributedString(string: "●", attributes: [
                    .font: UIFont.systemFont(ofSize: size * 0.42),
                    .foregroundColor: UIColor(Palette.primary),
                    .baselineOffset: size * 0.18,
                ])
            }
            let words = indent + ceil(shown.size().width) + 8
            base.firstLineHeadIndent = indent
            base.headIndent = words
            base.tabStops = [NSTextTab(textAlignment: .left, location: words, options: [:])]
            out.append(shown)
            out.append(NSAttributedString(string: "\t", attributes: [.font: UIFont.systemFont(ofSize: size)]))
            marker = shown.string + "\t"
        }
        out.append(words)
        // A line break inside the block starts a new paragraph for the text system, and paragraph styles act on each
        // one: the space before goes on the block's first paragraph only, the 9 pt after on its last only, and a
        // list item's later paragraphs start where its words do, not at its marker.
        func style(first: Bool, closing: Bool) -> NSParagraphStyle {
            let style = base.mutableCopy() as! NSMutableParagraphStyle
            if !first { style.firstLineHeadIndent = base.headIndent }
            style.paragraphSpacingBefore = first ? before : 0
            style.paragraphSpacing = closing && !last ? 9 : 0
            return style
        }
        let whole = out.string as NSString
        var paragraphs: [NSRange] = []
        whole.enumerateSubstrings(in: NSRange(location: 0, length: whole.length), options: [.byParagraphs, .substringNotRequired]) {
            _, _, enclosing, _ in paragraphs.append(enclosing)
        }
        for (index, range) in paragraphs.enumerated() {
            out.addAttribute(.paragraphStyle, value: style(first: index == 0, closing: index == paragraphs.count - 1), range: range)
        }
        let breakAttributes: [NSAttributedString.Key: Any] = [
            .paragraphStyle: style(first: paragraphs.count <= 1, closing: true),
            .font: UIFont.systemFont(ofSize: size, weight: weight),
        ]
        let key = "\(wordsKey)|\(list.map { "\($0.number ?? -1).\($0.depth)" } ?? "")|\(before)|\(last)"
        return Part(shown: out, key: key, piece: QuoteRun.Piece(marker: marker, rendered: HomeEmotes.written(words), markdown: text, origin: origin),
                    breakAttributes: breakAttributes)
    }

    /// A code block's text: monospaced, each line whole (it scrolls sideways).
    static func code(_ text: String, fontSize: CGFloat) -> (NSAttributedString, String) {
        let key = "code|\(fontSize)|\(text)"
        let paragraph = NSMutableParagraphStyle()
        paragraph.lineBreakMode = .byClipping
        let attributed = NSAttributedString(string: text, attributes: [
            .font: UIFont.monospacedSystemFont(ofSize: fontSize, weight: .regular),
            .foregroundColor: UIColor(Palette.ink),
            .paragraphStyle: paragraph,
        ])
        return (attributed, key)
    }
}

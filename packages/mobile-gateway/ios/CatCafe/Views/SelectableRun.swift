import CatCafeKit
import SwiftUI
import UIKit

/// Consecutive paragraphs, headings and list items of a settled message shown as one read-only text, so a
/// long-press selection can be dragged from one into the next, with 「引用回复」 first in the edit menu.
/// Looks as the separate blocks did: the same fonts, line spacing, 9 pt between blocks, list markers hanging.
struct SelectableRun: View {
    @Environment(\.openURL) private var openURL
    let blocks: [MarkdownBlock.Located]
    let fontSize: CGFloat
    let fill: Bool
    let onQuote: (QuoteSelection) -> Void

    var body: some View {
        let built = SelectableRunText.build(blocks, fontSize: fontSize)
        SelectableTextView(
            attributedText: built.attributed,
            cacheKey: built.key,
            fill: fill,
            onQuote: onQuote,
            onOpenURL: { openURL($0) },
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

    private static var cache: [String: Built] = [:]

    static func build(_ blocks: [MarkdownBlock.Located], fontSize: CGFloat) -> Built {
        var parts: [(NSAttributedString, String, QuoteRun.Piece)] = []
        for (index, located) in blocks.enumerated() {
            let last = index == blocks.count - 1
            switch located.block {
            case .paragraph(let text):
                parts.append(piece(text, origin: located.spans, size: fontSize, lineSpacing: fontSize * 0.38,
                                   weight: .regular, before: 0, last: last))
            case .heading(let level, let text):
                let size: CGFloat = level <= 1 ? fontSize + 4 : level == 2 ? fontSize + 2 : fontSize + 0.5
                parts.append(piece(text, origin: located.spans, size: size, lineSpacing: size * 0.25,
                                   weight: .semibold, before: index == 0 ? 0 : 2, last: last))
            case .listItem(let number, let depth, let text):
                parts.append(piece(text, origin: located.spans, size: fontSize, lineSpacing: fontSize * 0.32,
                                   weight: .regular, before: 0, last: last, list: (number, depth)))
            default:
                continue
            }
        }
        let key = "run|\(fontSize)|" + parts.map(\.1).joined(separator: "\u{1}")
        if let hit = cache[key] { return hit }
        let joined = NSMutableAttributedString()
        for (index, part) in parts.enumerated() {
            if index > 0 {
                // The break belongs to the paragraph before it, and carries its style.
                let previous = parts[index - 1].0
                joined.append(NSAttributedString(string: "\n", attributes: previous.attributes(at: max(0, previous.length - 1), effectiveRange: nil)))
            }
            joined.append(part.0)
        }
        let built = Built(attributed: joined, key: key, run: QuoteRun(parts.map(\.2)))
        if cache.count > 400 { cache.removeAll(keepingCapacity: true) }
        cache[key] = built
        return built
    }

    private static func piece(
        _ text: String,
        origin: [ReplyPositions.Span],
        size: CGFloat,
        lineSpacing: CGFloat,
        weight: UIFont.Weight,
        before: CGFloat,
        last: Bool,
        list: (number: Int?, depth: Int)? = nil
    ) -> (NSAttributedString, String, QuoteRun.Piece) {
        let (words, wordsKey) = SelectableAttributed.inlineMarkdown(text, fontSize: size, lineSpacing: lineSpacing, weight: weight)
        let paragraph = NSMutableParagraphStyle()
        paragraph.lineSpacing = lineSpacing
        paragraph.lineBreakMode = .byWordWrapping
        paragraph.paragraphSpacing = last ? 0 : 9
        paragraph.paragraphSpacingBefore = before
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
            paragraph.firstLineHeadIndent = indent
            paragraph.headIndent = words
            paragraph.tabStops = [NSTextTab(textAlignment: .left, location: words, options: [:])]
            out.append(shown)
            out.append(NSAttributedString(string: "\t", attributes: [.font: UIFont.systemFont(ofSize: size)]))
            marker = shown.string + "\t"
        }
        out.append(words)
        out.addAttribute(.paragraphStyle, value: paragraph, range: NSRange(location: 0, length: out.length))
        let key = "\(wordsKey)|\(list.map { "\($0.number ?? -1).\($0.depth)" } ?? "")|\(before)|\(last)"
        return (out, key, QuoteRun.Piece(marker: marker, rendered: words.string, markdown: text, origin: origin))
    }

    /// A code block's text: monospaced, each line whole (it scrolls sideways).
    static func code(_ text: String) -> (NSAttributedString, String) {
        let key = "code|\(text)"
        let paragraph = NSMutableParagraphStyle()
        paragraph.lineBreakMode = .byClipping
        let attributed = NSAttributedString(string: text, attributes: [
            .font: UIFont.monospacedSystemFont(ofSize: 13.5, weight: .regular),
            .foregroundColor: UIColor(Palette.ink),
            .paragraphStyle: paragraph,
        ])
        return (attributed, key)
    }
}

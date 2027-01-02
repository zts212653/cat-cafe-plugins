import CatCafeKit
import SwiftUI

/// All rows share the same column widths. Only the table scrolls horizontally; while columns are left on the right, its
/// edge fades, or a table cut between two columns reads as the whole of it.
struct MarkdownTableView: View {
    let table: MarkdownTable
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.fileChips) private var fileChips
    /// Settled text: each cell is selectable with 「引用回复」 (the quote is the selected words; a cell is not
    /// placed in the message body).
    var onQuote: ((QuoteSelection) -> Void)? = nil
    @State private var more = false

    var body: some View {
        let unit = ReadingText.beside.points(typeSize)
        let widths = table.headers.indices.map { column in
            let length = ([table.headers] + Array(table.rows.prefix(30))).map { row in
                row[column].unicodeScalars.reduce(0) { $0 + ($1.isASCII ? 1 : 2) }
            }.max() ?? 0
            return min(max(CGFloat(length) * unit * 0.54 + 20, 63), 12.5 * unit)
        }
        ScrollView(.horizontal, showsIndicators: true) {
            LazyVStack(alignment: .leading, spacing: 0) {
                row(table.headers, widths: widths, header: true)
                ForEach(table.rows.indices, id: \.self) { index in
                    Divider()
                    row(table.rows[index], widths: widths, header: false)
                }
            }
            .frame(width: widths.reduce(0, +))
        }
        .onScrollGeometryChange(for: Bool.self) { $0.contentSize.width - $0.contentOffset.x - $0.containerSize.width > 1 } action: { more = $1 }
        .overlay(alignment: .trailing) {
            if more {
                LinearGradient(colors: [Palette.canvas.opacity(0), Palette.canvas], startPoint: .leading, endPoint: .trailing)
                    .frame(width: 32)
                    .allowsHitTesting(false)
            }
        }
        .background(Palette.canvas, in: RoundedRectangle(cornerRadius: 10))
        .clipShape(RoundedRectangle(cornerRadius: 10))
        .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(Palette.hairline))
        .accessibilityIdentifier("markdownTable")
    }

    private func row(_ cells: [String], widths: [CGFloat], header: Bool) -> some View {
        HStack(alignment: .top, spacing: 0) {
            ForEach(cells.indices, id: \.self) { column in
                let alignment = table.alignments[column]
                cell(cells[column], header: header, alignment: alignment)
                    .padding(.horizontal, 9)
                    .padding(.vertical, 8)
                    .frame(width: widths[column], alignment: alignment == .center ? .center : alignment == .trailing ? .trailing : .leading)
            }
        }
        .background(header ? Palette.surface2 : Color.clear)
    }

    @ViewBuilder
    private func cell(_ text: String, header: Bool, alignment: MarkdownTable.Alignment) -> some View {
        if let onQuote {
            let (attributed, key) = Self.cellText(text, size: ReadingText.beside.points(typeSize), header: header, alignment: alignment,
                                                  chips: fileChips)
            SelectableTextView(attributedText: attributed, cacheKey: key, fill: true,
                               onQuote: { onQuote(QuoteSelection(text: $0.text, range: nil)) }, markdown: text)
        } else {
            EmoteText.inline(MessageText.inline(text, cache: true), font: ReadingText.beside.uiFont(typeSize))
                .font(.subheadline.weight(header ? .semibold : .regular))
                .foregroundStyle(Palette.ink)
                .multilineTextAlignment(alignment == .center ? .center : alignment == .trailing ? .trailing : .leading)
                .fixedSize(horizontal: false, vertical: true)
                .textSelection(.enabled)
        }
    }

    @MainActor
    private static func cellText(_ text: String, size: CGFloat, header: Bool, alignment: MarkdownTable.Alignment,
                                 chips: FileChipContext?) -> (NSAttributedString, String) {
        let (words, key) = SelectableAttributed.inlineMarkdown(text, fontSize: size, lineSpacing: 2, weight: header ? .semibold : .regular,
                                                               chips: chips)
        guard alignment != .leading else { return (words, key) }
        let aligned = NSMutableAttributedString(attributedString: words)
        let paragraph = NSMutableParagraphStyle()
        paragraph.lineSpacing = 2
        paragraph.alignment = alignment == .center ? .center : .right
        aligned.addAttribute(.paragraphStyle, value: paragraph, range: NSRange(location: 0, length: aligned.length))
        return (aligned, key + "|\(alignment)")
    }
}

import CatCafeKit
import SwiftUI

/// All rows share the same column widths. Only the table scrolls horizontally.
struct MarkdownTableView: View {
    let table: MarkdownTable
    let fontSize: CGFloat
    /// Settled text: each cell is selectable with 「引用回复」 (the quote is the selected words; a cell is not
    /// placed in the message body).
    var onQuote: ((QuoteSelection) -> Void)? = nil
    @ScaledMetric(relativeTo: .body) private var unit: CGFloat = 15

    var body: some View {
        let widths = table.headers.indices.map { column in
            let length = ([table.headers] + Array(table.rows.prefix(30))).map { row in
                row[column].unicodeScalars.reduce(0) { $0 + ($1.isASCII ? 1 : 2) }
            }.max() ?? 0
            return min(max(CGFloat(length) * unit * 0.54 + 20, 4.2 * unit), 12.5 * unit)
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
        let size = max(fontSize - 1, unit)
        if let onQuote {
            let (attributed, key) = Self.cellText(text, size: size, header: header, alignment: alignment)
            SelectableTextView(attributedText: attributed, cacheKey: key, fill: true,
                               onQuote: { onQuote(QuoteSelection(text: $0.text, range: nil)) }, markdown: text)
        } else {
            Text(MessageText.inline(text, cache: true))
                .font(.system(size: size, weight: header ? .semibold : .regular))
                .foregroundStyle(Palette.ink)
                .multilineTextAlignment(alignment == .center ? .center : alignment == .trailing ? .trailing : .leading)
                .fixedSize(horizontal: false, vertical: true)
                .textSelection(.enabled)
        }
    }

    @MainActor
    private static func cellText(_ text: String, size: CGFloat, header: Bool, alignment: MarkdownTable.Alignment) -> (NSAttributedString, String) {
        let (words, key) = SelectableAttributed.inlineMarkdown(text, fontSize: size, lineSpacing: 2, weight: header ? .semibold : .regular)
        guard alignment != .leading else { return (words, key) }
        let aligned = NSMutableAttributedString(attributedString: words)
        let paragraph = NSMutableParagraphStyle()
        paragraph.lineSpacing = 2
        paragraph.alignment = alignment == .center ? .center : .right
        aligned.addAttribute(.paragraphStyle, value: paragraph, range: NSRange(location: 0, length: aligned.length))
        return (aligned, key + "|\(alignment)")
    }
}

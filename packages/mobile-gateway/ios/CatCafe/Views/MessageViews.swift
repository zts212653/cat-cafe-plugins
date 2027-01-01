import CatCafeKit
import SwiftUI
import UIKit

/// Markdown in messages: blocks from CatCafeKit's parser, inline syntax (bold, italic,
/// inline code, links) through AttributedString. Links go through the environment's
/// `openURL`, which the conversation screen routes to in-app links or Safari.
@MainActor
enum MessageText {
    private static var blockCache: [String: [MarkdownBlock.Located]] = [:]
    private static var inlineCache: [String: AttributedString] = [:]

    /// Parsed once per text: the list re-renders on every streamed word.
    static func blocks(_ text: String) -> [MarkdownBlock.Located] {
        if let cached = blockCache[text] { return cached }
        let parsed = MarkdownBlock.located(text)
        if blockCache.count > 400 { blockCache.removeAll(keepingCapacity: true) }
        blockCache[text] = parsed
        return parsed
    }

    static func inline(_ text: String, cache: Bool = true) -> AttributedString {
        if cache, let cached = inlineCache[text] { return cached }
        let options = AttributedString.MarkdownParsingOptions(interpretedSyntax: .inlineOnlyPreservingWhitespace)
        var result = (try? AttributedString(markdown: text, options: options)) ?? AttributedString(text)
        for run in result.runs {
            if run.link != nil {
                result[run.range].foregroundColor = Palette.primaryActive
                result[run.range].underlineStyle = .single
            }
            if run.inlinePresentationIntent?.contains(.code) == true {
                result[run.range].font = .system(.subheadline, design: .monospaced)
                result[run.range].backgroundColor = Palette.surface3
            }
        }
        if cache {
            if inlineCache.count > 800 { inlineCache.removeAll(keepingCapacity: true) }
            inlineCache[text] = result
        }
        return result
    }

    /// The first sentence, for a folded line (Markdown markers stripped roughly).
    static func firstSentence(_ text: String) -> String {
        let flat = text
            .replacingOccurrences(of: "\n", with: " ")
            .replacingOccurrences(of: "**", with: "")
            .replacingOccurrences(of: "`", with: "")
            .trimmingCharacters(in: .whitespaces)
        let plain = flat.drop(while: { $0 == "#" || $0 == " " || $0 == "-" || $0 == ">" })
        if let end = plain.firstIndex(where: { "。！？!?".contains($0) }) {
            return String(plain[...end])
        }
        return String(plain)
    }
}

/// Renders a message's Markdown as blocks. `caret` is set while a reply is streaming:
/// a terracotta bar is drawn after the last word.
struct MarkdownView: View {
    @Environment(\.dynamicTypeSize) private var typeSize
    let text: String
    var size: ReadingText = .main
    var caret: Bool? = nil
    /// Takes the full width (messages, cards); false hugs the text (bubbles).
    var fill = true
    /// When set on settled (non-streaming) text, uses a read-only `UITextView` so selecting characters
    /// surfaces 「引用回复」 directly beside 「拷贝」 in the native iOS edit menu.
    var onQuote: ((QuoteSelection) -> Void)? = nil
    /// The words of a quote (`> `), drawn inside it: they slant, as the desktop's quote is in italics.
    var quoted = false

    private var fontSize: CGFloat { size.points(typeSize) }

    var body: some View {
        let streaming = caret != nil
        let blocks = streaming ? MarkdownBlock.located(MarkdownBlock.trimDanglingInline(text)) : MessageText.blocks(text)
        VStack(alignment: .leading, spacing: 9) {
            if !streaming, let onQuote {
                // Settled text: paragraphs, headings and list items in a row are one selectable text, so a
                // selection runs across them; quotes, code and tables are selectable on their own.
                ForEach(Array(Self.segments(blocks).enumerated()), id: \.offset) { _, segment in
                    if segment.count > 1 || SelectableRun.joins(segment[0].block) {
                        SelectableRun(blocks: segment, fontSize: fontSize, heading: heading, fill: fill, onQuote: onQuote, slanted: quoted)
                    } else {
                        blockView(segment[0].block, origin: segment[0].spans, last: false)
                    }
                }
            } else {
                ForEach(Array(blocks.enumerated()), id: \.offset) { index, block in
                    blockView(block.block, origin: block.spans, last: index == blocks.count - 1)
                }
            }
            if blocks.isEmpty, let caret { caretText(caret) }
        }
        .frame(maxWidth: fill ? .infinity : nil, alignment: .leading)
        .modifier(TextSelectionFallback(enabled: onQuote == nil || streaming))
    }

    /// Blocks in order, those that join a run (`SelectableRun.joins`) grouped with their neighbours.
    static func segments(_ blocks: [MarkdownBlock.Located]) -> [[MarkdownBlock.Located]] {
        var segments: [[MarkdownBlock.Located]] = []
        for block in blocks {
            if SelectableRun.joins(block.block), let last = segments.last?.last, SelectableRun.joins(last.block) {
                segments[segments.count - 1].append(block)
            } else {
                segments.append([block])
            }
        }
        return segments
    }

    @ViewBuilder private func blockView(_ block: MarkdownBlock, origin: [ReplyPositions.Span], last: Bool) -> some View {
        switch block {
        case .paragraph(let text):
            selectableOrInline(text, origin: origin, fontSize: fontSize, lineSpacing: fontSize * 0.38, weight: .regular, color: Palette.ink, last: last, fillWidth: fill)
        case .heading(let level, let text):
            let style = heading(level)
            selectableOrInline(text, origin: origin, fontSize: style.size, lineSpacing: style.size * 0.25, weight: style.weight, color: style.color, last: last, fillWidth: fill)
                .padding(.top, 2)
        case .listItem(let number, let depth, let text):
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                if let number {
                    Text("\(number).")
                        .font(.system(size: fontSize))
                        .monospacedDigit()
                        .foregroundStyle(Palette.muted)
                } else {
                    Text("●")
                        .font(.system(size: fontSize * 0.42))
                        .foregroundStyle(Palette.primary)
                        .baselineOffset(fontSize * 0.18)
                }
                selectableOrInline(text, origin: origin, fontSize: fontSize, lineSpacing: fontSize * 0.32, weight: .regular, color: Palette.ink, last: last, fillWidth: fill)
            }
            .padding(.leading, CGFloat(depth) * 16 + 2)
        case .code(let language, let code):
            CodeBlockView(language: language, code: code) {
                if caret == nil, let onQuote {
                    let (attributed, key) = SelectableRunText.code(code, fontSize: ReadingText.beside.points(typeSize))
                    SelectableTextView(attributedText: attributed, cacheKey: key, fill: false,
                                       onQuote: { onQuote($0.inBody(origin)) }, markdown: code, wraps: false)
                        .padding(.horizontal, 12)
                        .padding(.top, 4)
                        .padding(.bottom, 10)
                } else {
                    (Text(code) + (last && caret != nil ? caretText(caret ?? true) : Text("")))
                        .font(.system(.subheadline, design: .monospaced))
                        .foregroundStyle(Palette.ink)
                        .padding(.horizontal, 12)
                        .padding(.top, 4)
                        .padding(.bottom, 10)
                }
            }
        case .quote(let text):
            // The desktop's quote (`MarkdownContent.tsx`): a 3-point bar, italics, at 80%, and the lists and code in
            // it drawn as lists and code. Its words are Markdown of their own; a selection there comes back in the
            // quote's words and maps through the quote's runs to the message.
            MarkdownView(text: text, size: size, caret: last ? caret : nil, fill: fill,
                         onQuote: (caret == nil ? onQuote : nil).map { handler in { handler($0.inBody(origin)) } },
                         quoted: true)
                .padding(.leading, 12)
                .overlay(alignment: .leading) { Rectangle().fill(Palette.hairlineStrong).frame(width: 3) }
                .opacity(0.8)
        case .table(let table):
            MarkdownTableView(table: table, onQuote: caret == nil ? onQuote : nil)
        case .rule:
            Rectangle().fill(Palette.hairline).frame(height: 1).padding(.vertical, 4)
        }
    }

    /// The desktop's six levels (`MarkdownContent.tsx`): three in bold, the third as large as the text; the fourth as
    /// large, semibold; the last two a step smaller, the sixth grey. The desktop puts the fifth in capitals as well. Here
    /// the letters on the screen are the ones he selects and quotes, so they stay as the cat wrote them.
    private func heading(_ level: Int) -> (size: CGFloat, weight: UIFont.Weight, color: Color) {
        switch level {
        case ...1: (fontSize + 4, .bold, Palette.ink)
        case 2: (fontSize + 2, .bold, Palette.ink)
        case 3: (fontSize, .bold, Palette.ink)
        case 4: (fontSize, .semibold, Palette.ink)
        case 5: (size.smaller.points(typeSize), .semibold, Palette.ink)
        default: (size.smaller.points(typeSize), .medium, Palette.muted)
        }
    }

    @ViewBuilder
    private func selectableOrInline(
        _ text: String,
        origin: [ReplyPositions.Span],
        fontSize: CGFloat,
        lineSpacing: CGFloat,
        weight: UIFont.Weight,
        color: Color,
        last: Bool,
        fillWidth: Bool
    ) -> some View {
        if caret == nil, let onQuote {
            let inline = SelectableAttributed.inlineMarkdown(
                text,
                fontSize: fontSize,
                lineSpacing: lineSpacing,
                weight: weight,
                color: UIColor(color)
            )
            let (attr, key) = quoted ? SelectableAttributed.slanted(inline.0, key: inline.1) : inline
            SelectableTextView(
                attributedText: attr,
                cacheKey: key,
                fill: fillWidth,
                onQuote: { selected in onQuote(selected.inBody(origin)) },
                markdown: text
            )
        } else {
            inlineText(text, last: last, font: UIFont.systemFont(ofSize: fontSize, weight: weight))
                .font(.system(size: fontSize, weight: drawn(weight)))
                .italic(quoted)
                .lineSpacing(lineSpacing)
                .foregroundStyle(color)
                .fixedSize(horizontal: false, vertical: true)
        }
    }

    private func drawn(_ weight: UIFont.Weight) -> Font.Weight {
        switch weight {
        case .bold: .bold
        case .semibold: .semibold
        case .medium: .medium
        default: .regular
        }
    }

    /// `font` is the words' own, which the emotes in them are drawn beside.
    private func inlineText(_ text: String, last: Bool, font: UIFont) -> Text {
        let base = EmoteText.inline(MessageText.inline(text, cache: caret == nil), font: font)
        if last, let caret { return base + caretText(caret) }
        return base
    }

    private func caretText(_ on: Bool) -> Text {
        Text(" ▍").foregroundColor(Palette.primary.opacity(on ? 1 : 0.2))
    }
}

private struct TextSelectionFallback: ViewModifier {
    let enabled: Bool

    @ViewBuilder
    func body(content: Content) -> some View {
        if enabled {
            content.textSelection(.enabled)
        } else {
            content
        }
    }
}

struct OwnerBubble: View {
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(AppModel.self) private var app
    enum Meta: Equatable {
        case none
        case time(EpochMs, delivered: Bool)
        case sending
        case failed(String, notSent: Bool = false)
    }

    let text: String
    /// Which bubble this is, for remembering a long one open: its row's id, the same from sending to sent.
    let foldKey: String
    let quote: Quote?
    let meta: Meta
    var highlighted = false
    /// Cocoa in the lead presentation, the selected surface in the plain one.
    var fill = Palette.surface3
    /// The pictures the message carries, from the host (`images` blocks).
    var blocks: [MessageBlock] = []
    /// The pictures of a message still on its way: this phone's own bytes.
    var localPictures: [Data] = []
    /// Attached work annotations carried by this message (from gateway `notes`).
    var notes: [MessageNote] = []
    /// True when `text` is only the legacy fallback summary of `notes` (new App hides duplicate plain text).
    var notesOnly: Bool = false
    var onOpenNote: ((MessageNote) -> Void)? = nil
    var onQuote: ((QuoteSelection) -> Void)? = nil
    var onRetry: (() -> Void)?

    private var showsBodyText: Bool {
        !text.isEmpty && !(notesOnly && !notes.isEmpty)
    }

    var body: some View {
        VStack(alignment: .trailing, spacing: 5) {
            // Pictures above the words, outside the bubble, as in Messages.
            ForEach(Array(pictureBlocks.enumerated()), id: \.offset) { _, images in
                ImagesBlockView(images: images, trailing: true)
            }
            if !localPictures.isEmpty {
                PictureGrid(count: localPictures.count, alignment: .trailing) { index, single in
                    LocalPicture(data: localPictures[index], single: single)
                }
            }
            ForEach(Array(fileBlocks.enumerated()), id: \.offset) { _, files in
                FileBlockView(files: files, trailing: true)
            }
            if quote != nil || !notes.isEmpty || showsBodyText {
                if onQuote == nil || !showsBodyText {
                    bubble.contextMenu { MessageTextActions(text: text) }
                } else {
                    // A long-press selects the words, with 「引用回复」 first in the edit menu.
                    bubble
                }
            }
            metaLine
        }
        .frame(maxWidth: .infinity, alignment: .trailing)
        .padding(.leading, 44)
    }

    private var pictureBlocks: [MessageBlock.Images] {
        blocks.compactMap { if case .images(let images) = $0 { images } else { nil } }
    }

    private var fileBlocks: [MessageBlock.Files] {
        blocks.compactMap { if case .files(let files) = $0 { files } else { nil } }
    }

    private var bubble: some View {
        VStack(alignment: .leading, spacing: 7) {
            if let quote {
                QuoteBlock(text: quote.text)
            }
            if !notes.isEmpty {
                VStack(alignment: .leading, spacing: 6) {
                    ForEach(notes) { note in
                        MessageNoteRowView(note: note, onTap: onOpenNote.map { open in { open(note) } })
                    }
                }
            }
            if showsBodyText {
                FoldedBody(text: text, key: foldKey) {
                    if let onQuote {
                        let (attr, key) = SelectableAttributed.plain(text, fontSize: ReadingText.main.points(typeSize))
                        SelectableTextView(attributedText: attr, cacheKey: key, fill: false, onQuote: onQuote)
                    } else {
                        Text(text)
                            .font(.body)
                            .lineSpacing(5)
                            .foregroundStyle(Palette.ink)
                            .textSelection(.enabled)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
            }
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 10)
        .background(
            UnevenRoundedRectangle(topLeadingRadius: 14, bottomLeadingRadius: 14, bottomTrailingRadius: 4, topTrailingRadius: 14)
                .fill(fill)
        )
        .overlay {
            if highlighted {
                UnevenRoundedRectangle(topLeadingRadius: 14, bottomLeadingRadius: 14, bottomTrailingRadius: 4, topTrailingRadius: 14)
                    .strokeBorder(Palette.warning, lineWidth: 2)
            }
        }
    }

    @ViewBuilder private var metaLine: some View {
        switch meta {
        case .none:
            EmptyView()
        case .time(let at, let delivered):
            HStack(spacing: 4) {
                Text(TimeText.short(at))
                if delivered {
                    Image(systemName: "checkmark").font(.footnote.weight(.semibold)).foregroundStyle(Palette.success)
                }
            }
            .font(Fonts.meta)
            .foregroundStyle(Palette.muted)
            .padding(.trailing, 2)
        case .sending:
            HStack(spacing: 5) {
                ProgressView().controlSize(.mini)
                Text(app.todo.mobileText("mobile.outbox.sending"))
            }
            .font(Fonts.meta)
            .foregroundStyle(Palette.muted)
            .padding(.trailing, 2)
        case .failed(let reason, let notSent):
            Button {
                onRetry?()
            } label: {
                HStack(spacing: 5) {
                    Circle().fill(Palette.critical).frame(width: 7, height: 7)
                    Text(app.todo.mobileText(notSent ? "mobile.outbox.notDelivered" : "mobile.outbox.unknown")
                         + " · " + app.todo.t("messageReadingCopy.retry"))
                }
                .font(.footnote.weight(.medium))
                .foregroundStyle(Palette.criticalText)
                .padding(.vertical, 2)
            }
            .buttonStyle(.plain)
            .accessibilityHint(reason)
            .accessibilityIdentifier("retryFailed")
        }
    }
}

/// The long-press menu of a bubble whose words are not selectable (a message still on its way): copy.
/// Settled messages select words on a long-press instead; cat replies have `MessageActionRow` below them.
struct MessageTextActions: View {
    @Environment(AppModel.self) private var app
    let text: String

    var body: some View {
        if !text.isEmpty {
            Button(app.todo.t("clipboardCopy.copyMessageBody"), systemImage: "doc.on.doc") { UIPasteboard.general.string = text }
        }
    }
}

struct QuoteBlock: View {
    let text: String

    var body: some View {
        EmoteWords(text: text, style: .beside)
            .font(.subheadline)
            .lineSpacing(2)
            .foregroundStyle(Palette.body)
            .lineLimit(4)
            .padding(.horizontal, 10)
            .padding(.vertical, 5)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Palette.primary.opacity(0.07), in: UnevenRoundedRectangle(bottomTrailingRadius: 6, topTrailingRadius: 6))
            .overlay(alignment: .leading) { Rectangle().fill(Palette.primary).frame(width: 2.5) }
    }
}

/// One work annotation card inside a chat bubble: cropped picture thumbnail (when present) + note text + work/picture title.
/// Tapping jumps straight back to that work revision and circled spot.
struct MessageNoteRowView: View {
    @Environment(AppModel.self) private var app
    let note: MessageNote
    var onTap: (() -> Void)? = nil

    private var primaryLine: String {
        if let comment = note.comment?.trimmingCharacters(in: .whitespacesAndNewlines), !comment.isEmpty {
            return comment
        }
        return note.quote
    }

    private var secondaryLine: String {
        var parts: [String] = []
        if let picName = note.picture?.name.trimmingCharacters(in: .whitespacesAndNewlines), !picName.isEmpty {
            parts.append(picName)
        } else if let comment = note.comment?.trimmingCharacters(in: .whitespacesAndNewlines),
                  !comment.isEmpty,
                  !note.quote.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            parts.append(note.quote)
        }
        if !note.title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            parts.append(note.title)
        }
        if let rev = note.ownerRevision, rev > 0 {
            parts.append(app.todo.t("worksPanelCopy.version", args: [.int(rev)]))
        }
        return parts.joined(separator: " · ")
    }

    private var cardContent: some View {
        HStack(alignment: .top, spacing: 9) {
            if let pic = note.picture {
                WorkPictureCropView(
                    snapshotSrc: pic.snapshotSrc,
                    snapshotWidth: pic.width,
                    snapshotHeight: pic.height,
                    region: pic.region,
                    size: CGSize(width: 44, height: 34),
                    cornerRadius: 6
                )
            } else {
                RoundedRectangle(cornerRadius: 1.5)
                    .fill(Palette.primary)
                    .frame(width: 3, height: 32)
                    .padding(.top, 2)
            }

            VStack(alignment: .leading, spacing: 2) {
                if !primaryLine.isEmpty {
                    EmoteWords(text: primaryLine, style: .beside)
                        .font(.subheadline.weight(.medium))
                        .foregroundStyle(Palette.ink)
                        .lineLimit(3)
                        .multilineTextAlignment(.leading)
                }
                if !secondaryLine.isEmpty {
                    EmoteWords(text: secondaryLine, style: .label)
                        .font(.footnote)
                        .foregroundStyle(Palette.muted)
                        .lineLimit(1)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)

            if onTap != nil {
                Image(systemName: "chevron.right")
                    .font(.footnote.weight(.semibold)).imageScale(.small)
                    .foregroundStyle(Palette.faint)
                    .padding(.top, 4)
            }
        }
        .padding(.horizontal, 9)
        .padding(.vertical, 7)
        .background(Palette.canvas.opacity(0.9), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).strokeBorder(Palette.hairline))
        .contentShape(Rectangle())
    }

    var body: some View {
        if let onTap {
            Button(action: onTap) { cardContent }
                .buttonStyle(.plain)
                .accessibilityIdentifier("messageNoteCard-\(note.annotationId)")
        } else {
            cardContent
                .accessibilityIdentifier("messageNoteCard-\(note.annotationId)")
        }
    }
}

/// The writer's face, name and time above a cat message (on the front desk, whoever is on
/// duty can change, so each message shows its own author).
struct AuthorLine: View {
    @Environment(AppModel.self) private var app
    let cat: CatRef
    var at: EpochMs?
    var messageId: String?
    var onTap: (() -> Void)? = nil

    var body: some View {
        HStack(spacing: 7) {
            if let onTap {
                Button(action: onTap) { identity }
                    .buttonStyle(.plain)
                    .accessibilityElement(children: .ignore)
                    .accessibilityLabel(app.todo.t("catProfileCardCopy.title", args: [.string(cat.name)]))
                    .accessibilityIdentifier(messageId.map { "authorLine-\($0)" } ?? "authorLine-\(cat.id)")
            } else {
                identity
            }
            if let at {
                Text(TimeText.short(at))
                    .font(Fonts.meta)
                    .foregroundStyle(Palette.muted)
            }
        }
    }

    private var identity: some View {
        HStack(spacing: 7) {
            AvatarView(cat: cat, size: 22)
            Text(cat.name)
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(Palette.catNameColor(cat.id))
        }
        .contentShape(Rectangle())
    }
}

/// A cat's message in the plain presentation: an optional quote, its earlier parts and its
/// Markdown text, and its cards. (The lead presentation is `LeadReplyView`.)
struct CatMessageView: View {
    let message: Message
    var author: CatRef?
    var highlighted = false
    var onLink: (InAppLink) -> Void
    var onQuote: ((QuoteSelection) -> Void)? = nil
    var onSubagents: () -> Void = {}
    var onCatTap: ((CatRef) -> Void)? = nil

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            if let author {
                AuthorLine(cat: author, at: message.at, messageId: message.id, onTap: onCatTap.map { tap in { tap(author) } })
            }
            if let quote = message.quote { QuoteBlock(text: quote.text) }
            MessageContent(message: message, onLink: onLink, onQuote: onQuote)
            if let subagents = message.subagents {
                SubagentsLine(subagents: subagents, messageId: message.id, ruled: message.saysSomething, open: onSubagents)
            }
            MessageActionRow(message: message, onQuote: onQuote)
        }
        .padding(.vertical, 6)
        .padding(.horizontal, 10)
        .background {
            // The message a link or needs-you item pointed at: a warm wash and the warning edge.
            RoundedRectangle(cornerRadius: 10)
                .fill(Palette.warning.opacity(highlighted ? 0.14 : 0))
                .overlay(alignment: .leading) {
                    Rectangle().fill(Palette.warning.opacity(highlighted ? 1 : 0)).frame(width: 3)
                }
                .clipShape(RoundedRectangle(cornerRadius: 10))
        }
        .padding(.horizontal, -10)
        .padding(.vertical, -6)
    }
}

/// Words from outside this home (a friend's cat, a person in another chat app): a sheet of paper of its own under
/// the writer's name. Replies in the plain presentation carry no name, so without an edge a letter would read on
/// into the cat's answer.
struct GuestMessageView: View {
    let message: Message
    var highlighted = false
    var onLink: (InAppLink) -> Void
    var onQuote: ((QuoteSelection) -> Void)? = nil

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                // A person who gave no name goes by the chat app's, which the role after it already says.
                if let name = message.author.name, name != message.author.via {
                    Text(name)
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(Palette.body)
                }
                // A person from another chat app: which one, as the desktop's sender role does. A plugin's guest has none.
                if let via = message.author.via { ChatAppRole(via: via) }
                Text(TimeText.short(message.at))
                    .font(.footnote)
                    .foregroundStyle(Palette.muted)
                    .fixedSize()
            }
            .accessibilityElement(children: .combine)
            .accessibilityIdentifier("guestName-\(message.id)")
            if let quote = message.quote { QuoteBlock(text: quote.text) }
            MessageContent(message: message, onLink: onLink, onQuote: onQuote)
            // Like a cat reply: a long-press selects the letter's words, and the whole letter is copied, read aloud or
            // quoted from the light row under it (a long-press menu here would take the press from the words).
            MessageActionRow(message: message, onQuote: onQuote)
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Palette.canvas, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
        .overlay {
            RoundedRectangle(cornerRadius: 12, style: .continuous)
                .strokeBorder(highlighted ? Palette.warning : Palette.hairlineStrong, lineWidth: highlighted ? 1.5 : 1)
        }
    }
}

/// The body of a cat reply in the plain presentation: the earlier parts, then the final part,
/// as consecutive messages, then its cards (an approval's is its To-do card).
struct MessageContent: View {
    let message: Message
    var size: ReadingText = .main
    var onLink: (InAppLink) -> Void
    var onQuote: ((QuoteSelection) -> Void)? = nil

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            // Each part folds on its own, as each is its own message on the desktop.
            ForEach(Array(message.earlier.enumerated()), id: \.offset) { index, part in
                FoldedBody(text: part.text, key: "\(message.id)#\(index)") {
                    MarkdownView(text: part.text, size: size, onQuote: onQuote.map { handler in
                        { selected in
                            var earlier = selected
                            earlier.earlierIndex = index
                            handler(earlier)
                        }
                    })
                }
                .padding(.bottom, 6)
            }
            if !message.text.isEmpty {
                FoldedBody(text: message.text, key: message.id) {
                    MarkdownView(text: message.text, size: size, onQuote: onQuote)
                }
            }
            let authorCat: CatRef? = message.author.catId.map {
                CatRef(id: $0, name: message.author.name ?? $0, model: message.author.model, avatarUrl: "/v1/avatars/\($0)")
            }
            // Under the words and above the cards, where the desktop's plain reply puts it.
            if let thinking = message.thinking { ReplyThinkingRow(text: thinking, messageId: message.id) }
            MessageBlocksView(message: message, authorCat: authorCat, onLink: onLink)
        }
    }
}

/// A reply's earlier parts behind 「前面还有 N 段话 ›」, expanding inline: the lead presentation's
/// fold for replies that carry no process card (from gateways older than the process card).
struct EarlierFold: View {
    @Environment(AppModel.self) private var app
    let message: Message
    @State private var earlierOpen = false

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            earlierToggle
            if earlierOpen {
                VStack(alignment: .leading, spacing: 12) {
                    ForEach(Array(message.earlier.enumerated()), id: \.offset) { _, part in
                        MarkdownView(text: part.text, size: .beside)
                    }
                }
                .padding(.leading, 12)
                .overlay(alignment: .leading) { Rectangle().fill(Palette.hairlineStrong).frame(width: 2) }
                .transition(.opacity)
            }
        }
    }

    private var earlierToggle: some View {
        Button {
            withAnimation(.easeOut(duration: 0.18)) { earlierOpen.toggle() }
        } label: {
            HStack(spacing: 4) {
                Text(earlierOpen ? app.todo.t("messageReadingCopy.collapse")
                     : app.todo.t("processTalkCopy.earlier", args: [.int(message.earlier.count)]))
                Image(systemName: earlierOpen ? "chevron.up" : "chevron.right")
                    .font(.footnote.weight(.semibold)).imageScale(.small)
            }
            .font(.footnote.weight(.medium))
            .foregroundStyle(Palette.muted)
            .padding(.horizontal, 10)
            .frame(minHeight: 26)
            .background(Palette.surface2, in: Capsule())
            .overlay(Capsule().strokeBorder(Palette.hairline))
            .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("earlier-\(message.id)")
    }
}

/// Another cat speaking in a conversation it does not lead: one line (avatar, name,
/// first sentence); tap to read it all.
struct OtherCatFold: View {
    let message: Message
    let cat: CatRef
    var highlighted = false
    var onLink: (InAppLink) -> Void
    var onQuote: ((QuoteSelection) -> Void)? = nil
    var onSubagents: () -> Void = {}
    @State private var expanded = false

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Button {
                withAnimation(.easeOut(duration: 0.18)) { expanded.toggle() }
            } label: {
                HStack(spacing: 8) {
                    AvatarView(cat: cat, size: 20)
                    Text(cat.name)
                        .font(.subheadline.weight(.medium))
                        .foregroundStyle(Palette.catNameColor(cat.id))
                        .fixedSize()
                    if !expanded {
                        Text(MessageText.firstSentence(message.text.isEmpty ? (message.blocks.first.map(Self.blockTitle) ?? "") : message.text))
                            .font(.subheadline)
                            .foregroundStyle(Palette.muted)
                            .lines(1)
                    }
                    Spacer(minLength: 0)
                    Image(systemName: expanded ? "chevron.up" : "chevron.down")
                        .font(.footnote.weight(.semibold)).imageScale(.small)
                        .foregroundStyle(Palette.muted)
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            if expanded {
                MessageContent(message: message, onLink: onLink, onQuote: onQuote)
            }
            // Folded, it says so only while there is something to know: helpers at work, or one that failed.
            if let subagents = message.subagents, expanded || subagents.running + subagents.failed > 0 {
                SubagentsLine(subagents: subagents, messageId: message.id, open: onSubagents)
                    .padding(.bottom, expanded ? 0 : -8)
            }
            // The words' actions come last, under the helpers line, as on a cat's reply.
            if expanded {
                MessageActionRow(message: message, onQuote: onQuote)
            }
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 8)
        .background(Palette.surface2, in: RoundedRectangle(cornerRadius: 10))
        .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(highlighted ? Palette.warning : Palette.hairline, lineWidth: highlighted ? 1.5 : 1))
        .onAppear { if highlighted { expanded = true } }
    }

    private static func blockTitle(_ block: MessageBlock) -> String {
        switch block {
        case .card(let card): card.title
        case .work(let work): work.title
        case .images(let images): images.title ?? String(ui: "图片")
        case .files(let files): files.items.first?.name ?? String(ui: "文件")
        case .choice(let choice): choice.title ?? String(ui: "选择")
        case .widget(let widget): widget.title ?? String(ui: "小工具")
        case .unsupported(let title): title ?? ""
        }
    }
}

// MARK: - Blocks

struct BlockView: View {
    @Environment(AppModel.self) private var app
    let block: MessageBlock
    var conversationId: String? = nil
    var sourceMessageId: String? = nil
    var authorCat: CatRef? = nil
    var onLink: (InAppLink) -> Void
    /// Lead presentation: the card's actions are choices that write the draft.
    var choices: CardView.Choices?

    var body: some View {
        switch block {
        case .card(let card):
            if card.resolution == nil, let stamp = card.approval,
               let item = app.todo.approvalItem(producerId: stamp.producerId, proposalId: stamp.proposalId) {
                // The To-do card itself, decided right here (desktop draws the producer's card in the conversation too).
                TodoDecisionCardView(item: item, onOpenThread: { id, messageId in
                    app.open(conversationId: id, title: app.knownConversation(id)?.title ?? "", focusMessageId: messageId)
                }, conversationInView: conversationId)
            } else if card.resolution == nil, let stamp = card.approval, stamp.producerId != "F128" {
                // Its row has left To-do: the host's settled record says what came of it, in the line desktop draws
                // under a decided approval. An open-thread card's result stays the gateway's read (`card.resolution`).
                let settled = app.todo.settledApproval(producerId: stamp.producerId, proposalId: stamp.proposalId)
                CardView(card: card, onLink: onLink, result: settled.flatMap { ApprovalResultLine(settled: $0) })
                    .task(id: "\(stamp.producerId):\(stamp.proposalId)") {
                        await app.todo.readSettledApproval(
                            producerId: stamp.producerId, proposalId: stamp.proposalId, client: app.client
                        )
                    }
            } else {
                // An approval's actions are decisions, never a sentence for the composer.
                CardView(card: card, onLink: onLink, choices: card.approval == nil ? choices : nil)
            }
        case .work(let work):
            WorkCardView(
                title: work.title,
                kind: work.mediaKind,
                revision: work.ownerRevision,
                coverSrc: work.coverSrc,
                accessibilityId: "messageWork-\(work.contentRef)"
            ) {
                let threadTitle = conversationId.flatMap { id in
                    app.knownConversation(id)?.title ?? app.store(for: id).conversation?.title
                }
                app.openWork(block: work, threadId: conversationId, threadTitle: threadTitle, cat: authorCat)
            }
        case .images(let images):
            ImagesBlockView(images: images)
        case .files(let files):
            FileBlockView(files: files, conversationId: conversationId, sourceMessageId: sourceMessageId)
        case .choice(let choice):
            // Drawn with its message by MessageBlocksView, which answers it; a lone block has no message to answer.
            UnsupportedLine(title: choice.title ?? String(ui: "选择"))
        case .widget(let widget):
            if let conversationId, let sourceMessageId {
                HtmlWidgetView(widget: widget, conversationId: conversationId, messageId: sourceMessageId)
            } else {
                // Its page is read by message; without one there is nothing to read.
                UnsupportedLine(title: widget.title ?? String(ui: "小工具"))
            }
        case .unsupported(let title):
            UnsupportedLine(title: title)
        }
    }
}

/// Renders attached generic files (`MessageBlock.files`) as clean file cards.
struct FileBlockView: View {
    @Environment(AppModel.self) private var app
    let files: MessageBlock.Files
    var conversationId: String?
    var sourceMessageId: String?
    var trailing: Bool = false

    var body: some View {
        VStack(alignment: trailing ? .trailing : .leading, spacing: 6) {
            ForEach(Array(files.items.enumerated()), id: \.offset) { _, item in
                HStack(spacing: 8) {
                    Image(systemName: "doc.fill")
                        .font(.subheadline)
                        .foregroundStyle(Palette.primary)
                    VStack(alignment: .leading, spacing: 1) {
                        Text(item.name)
                            .font(.subheadline.weight(.medium))
                            .foregroundStyle(Palette.ink)
                            .lines(1)
                        if let size = item.size {
                            Text(ByteCountFormatter.string(fromByteCount: Int64(size), countStyle: .file))
                                .font(.footnote)
                                .foregroundStyle(Palette.faint)
                        }
                    }
                }
                .padding(.horizontal, 11)
                .padding(.vertical, 8)
                .background(Palette.canvas, in: RoundedRectangle(cornerRadius: 11, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: 11, style: .continuous).strokeBorder(Palette.hairline))
                .contentShape(Rectangle())
                .onTapGesture {
                    guard let conversationId, let sourceMessageId, let client = app.client else { return }
                    Task {
                        do {
                            let page = try await client.works(threadId: conversationId)
                            guard app.isCurrent(client), app.isForegroundVisible(conversationId) else { return }
                            let matches = page.works.filter {
                                $0.threadId == conversationId && $0.sourceMessageId == sourceMessageId &&
                                $0.title == item.name && $0.kind != .source
                            }
                            guard matches.count == 1, let match = matches.first else {
                                app.toast = app.todo.t("workspaceV3Copy.worksUnavailable")
                                return
                            }
                            app.openWork(match)
                        } catch {
                            if app.isCurrent(client) { app.toast = app.todo.t("workspaceV3Copy.worksUnavailable") }
                        }
                    }
                }
            }
        }
    }
}

/// One line for what the phone cannot show yet (a chart, a page, a video), sending him to the desktop.
struct UnsupportedLine: View {
    let title: String?

    var body: some View {
        HStack(spacing: 7) {
            Image(systemName: "rectangle.dashed").font(.footnote)
            Text(title.map { "「\($0)」手机上还看不了，在电脑上打开" } ?? "这里有一张手机上还看不了的卡片")
                .font(.footnote)
                .lines(1)
        }
        .foregroundStyle(Palette.muted)
        .padding(.horizontal, 10)
        .padding(.vertical, 7)
        .background(Palette.surface2, in: RoundedRectangle(cornerRadius: 8))
    }
}

/// A card a cat attached: title, Markdown body, label/value rows, links to conversations
/// or groups, and its actions. In the lead presentation the actions are full-width choices
/// that write the draft and the links read 「依据：…」; in the plain one the actions are shown
/// but not pressable.
struct CardView: View {
    @Environment(AppModel.self) private var app
    let card: MessageBlock.Card
    var onLink: (InAppLink) -> Void
    var choices: Choices?
    /// A decided approval's line from the host's settled record, when the card itself carries no resolution.
    var result: ApprovalResultLine?

    struct Choices {
        /// The composer holds this card's sentence for this choice now.
        var chosen: (MessageBlock.Card, MessageBlock.Action) -> Bool
        var choose: (MessageBlock.Card, MessageBlock.Action) -> Void
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 7) {
                Circle().fill(tone).frame(width: 7, height: 7)
                Text(card.title)
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(Palette.ink)
                    .fixedSize(horizontal: false, vertical: true)
            }
            if let body = card.body, !body.isEmpty {
                MarkdownView(text: body)
            }
            if let fields = card.fields, !fields.isEmpty {
                VStack(alignment: .leading, spacing: 8) {
                    ForEach(Array(fields.enumerated()), id: \.offset) { _, field in
                        if CardFieldPresentation.isBlock(field.value) {
                            VStack(alignment: .leading, spacing: 5) {
                                Text(field.label)
                                    .font(.footnote.weight(.medium))
                                    .foregroundStyle(Palette.muted)
                                MarkdownView(text: field.value, size: .beside)
                            }
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .accessibilityIdentifier("cardFieldBlock")
                        } else {
                            HStack(alignment: .firstTextBaseline, spacing: 10) {
                                Text(field.label)
                                    .font(.footnote)
                                    .foregroundStyle(Palette.muted)
                                    .frame(minWidth: 44, alignment: .leading)
                                Text(MessageText.inline(field.value))
                                    .font(.subheadline.weight(.medium))
                                    .foregroundStyle(Palette.ink)
                                    .monospacedDigit()
                                    .fixedSize(horizontal: false, vertical: true)
                                Spacer(minLength: 0)
                            }
                            .accessibilityIdentifier("cardFieldInline")
                        }
                    }
                }
                .padding(.top, 9)
                .overlay(alignment: .top) { Rectangle().fill(Palette.hairline).frame(height: 1) }
            }
            if let resolution = card.resolution {
                cardResolutionView(resolution)
            } else if let result {
                settledResultView(result)
            }
            if card.resolution == nil, let choices, let actions = card.actions, !actions.isEmpty {
                VStack(spacing: 6) {
                    ForEach(Array(actions.enumerated()), id: \.offset) { _, action in
                        ChoiceButton(label: action.label, chosen: choices.chosen(card, action)) {
                            choices.choose(card, action)
                        }
                    }
                }
            }
            if let links = card.links, !links.isEmpty {
                if choices != nil {
                    SourceRow(links: links, onLink: onLink)
                } else {
                    FlowLayout(spacing: 8) {
                        ForEach(Array(links.enumerated()), id: \.offset) { _, link in
                            LinkChip(link: link, onLink: onLink)
                        }
                    }
                }
            }
            // Other cards' actions (the host's own, such as retrying speech) are still done on the desktop.
            if card.resolution == nil, card.approval == nil, choices == nil, let actions = card.actions, !actions.isEmpty {
                VStack(alignment: .leading, spacing: 6) {
                    FlowLayout(spacing: 8) {
                        ForEach(Array(actions.enumerated()), id: \.offset) { _, action in
                            Button(action.label) {}
                                .font(.subheadline.weight(.medium))
                                .foregroundStyle(Palette.muted)
                                .padding(.horizontal, 12)
                                .padding(.vertical, 7)
                                .background(Palette.surface3, in: RoundedRectangle(cornerRadius: 9))
                                .buttonStyle(.plain)
                                .disabled(true)
                                .accessibilityHint("在电脑上处理")
                        }
                    }
                    Label("在电脑上处理", systemImage: "desktopcomputer")
                        .font(.footnote)
                        .foregroundStyle(Palette.muted)
                }
            }
        }
        .padding(.leading, 15)
        .padding(.trailing, 13)
        .padding(.vertical, 12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Palette.canvas)
        .overlay(alignment: .leading) { Rectangle().fill(tone).frame(width: 3) }
        .clipShape(RoundedRectangle(cornerRadius: 12))
        .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(Palette.hairline))
        .shadow(color: Palette.ink.opacity(0.04), radius: 4, y: 1)
    }

    /// Decided proposal receipt aligned with desktop `ThreadProposalResult` / `ApprovalResultRow`
    /// (`proposal-result.shell-copy.ts` and `decision-result.shell-copy.ts`).
    @ViewBuilder
    private func cardResolutionView(_ resolution: MessageBlock.Card.Resolution) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack(alignment: .firstTextBaseline, spacing: 6) {
                Circle()
                    .fill(resolutionDotColor(resolution.status))
                    .frame(width: 7, height: 7)
                    .alignmentGuide(.firstTextBaseline) { d in d[VerticalAlignment.center] + 3 }
                Text(resolutionLabel(resolution))
                    .font(.subheadline.weight(.medium))
                    .foregroundStyle(Palette.body)
                    .fixedSize(horizontal: false, vertical: true)
                if resolution.status == .approved, let threadId = resolution.threadId, !threadId.isEmpty {
                    Text("·")
                        .font(.subheadline)
                        .foregroundStyle(Palette.muted)
                    Button {
                        onLink(.conversation(id: threadId, messageId: nil))
                    } label: {
                        Text(app.todo.t("proposalResultCopy.open"))
                            .font(.subheadline.weight(.medium))
                            .foregroundStyle(Palette.primaryActive)
                    }
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("cardResolutionOpen")
                }
                Spacer(minLength: 0)
            }
            if resolution.status == .approved, let threadId = resolution.threadId, !threadId.isEmpty {
                // The slip of the conversation this card opened (F124 b+d②), as the desktop hangs it under the result.
                DispatchSlipView(conversationId: threadId, fallbackTitle: resolution.threadTitle, onLink: onLink)
                    .padding(.top, 4)
            }
            if resolution.status == .rejected, let reason = resolution.reason?.trimmingCharacters(in: .whitespacesAndNewlines), !reason.isEmpty {
                Text(app.todo.t("proposalResultCopy.reason") + reason)
                    .font(.footnote)
                    .foregroundStyle(Palette.muted)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .padding(.top, 9)
        .overlay(alignment: .top) { Rectangle().fill(Palette.hairline).frame(height: 1) }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("cardResolution")
    }

    /// Desktop `approvalResultLine`: what was decided and what its record proves came of it, when, and by whom.
    @ViewBuilder
    private func settledResultView(_ result: ApprovalResultLine) -> some View {
        let words = result.wordKeys.map { app.todo.t($0) }
            + (result.decidedAt.map { [TimeText.decided($0)] } ?? [])
            + (result.decidedByOwner.map {
                [app.todo.t($0 ? "approvalResultLineCopy.you" : "approvalResultLineCopy.deciderUnavailable")]
            } ?? [])
        HStack(alignment: .firstTextBaseline, spacing: 6) {
            Circle()
                .fill(result.tone == .accepted ? Palette.success : result.tone == .rejected ? Palette.critical : Palette.muted)
                .frame(width: 7, height: 7)
                .alignmentGuide(.firstTextBaseline) { d in d[VerticalAlignment.center] + 3 }
            Text(words.joined(separator: " · "))
                .font(.subheadline.weight(.medium))
                .foregroundStyle(Palette.body)
                .fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: 0)
        }
        .padding(.top, 9)
        .overlay(alignment: .top) { Rectangle().fill(Palette.hairline).frame(height: 1) }
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("cardSettledResult")
    }

    private func resolutionDotColor(_ status: MessageBlock.Card.Resolution.Status) -> Color {
        switch status {
        case .approved: Palette.success
        case .rejected: Palette.critical
        case .withdrawn, .expired, .superseded, .unknown: Palette.muted
        }
    }

    private func resolutionLabel(_ resolution: MessageBlock.Card.Resolution) -> String {
        switch resolution.status {
        case .approved:
            if let threadId = resolution.threadId, !threadId.isEmpty {
                return app.todo.t("proposalResultCopy.approved") + " · " + app.todo.t("proposalResultCopy.opened")
            }
            return app.todo.t("proposalResultCopy.approved")
        case .rejected:
            return app.todo.t("proposalResultCopy.declined")
        case .withdrawn:
            return app.todo.t("proposalCardCopy.withdrawn")
        case .expired:
            return app.todo.t("originalApprovalCopy.expired")
        case .superseded:
            return app.todo.t("proposalResultCopy.superseded")
        case .unknown:
            return app.todo.t("mailboxV2Copy.outcome.unconfirmed")
        }
    }

    private var tone: Color {
        switch card.tone {
        case "info", "progress": Palette.info
        case "warning", "decision": Palette.warning
        case "success", "done": Palette.success
        case "error", "critical", "danger": Palette.critical
        default: Palette.hairlineStrong
        }
    }
}

struct LinkChip: View {
    let link: MessageBlock.Link
    var onLink: (InAppLink) -> Void

    var body: some View {
        let target = InAppLink(link)
        Button {
            if let target { onLink(target) }
        } label: {
            HStack(spacing: 4) {
                Image(systemName: link.groupId != nil ? "square.stack" : "bubble.left")
                    .font(.footnote.weight(.medium)).imageScale(.small)
                Text(link.label)
                    .font(.subheadline.weight(.medium))
                Image(systemName: "chevron.right").font(.footnote.weight(.semibold))
            }
            .foregroundStyle(target == nil ? Palette.muted : Palette.primaryActive)
            .padding(.horizontal, 10)
            .padding(.vertical, 7)
            .background(Palette.canvas, in: RoundedRectangle(cornerRadius: 9))
            .overlay(RoundedRectangle(cornerRadius: 9).strokeBorder(Palette.hairlineStrong))
        }
        .buttonStyle(.plain)
        .disabled(target == nil)
        .accessibilityIdentifier("cardLink-\(link.label)")
    }
}

/// Wraps chips onto as many lines as they need, each at the top of its line, or centred on it (`centersRows`, the
/// desktop's sticker bar: a small sticker beside a tall one sits level with its middle).
struct FlowLayout: Layout {
    var spacing: CGFloat = 8
    var centersRows = false

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let width = proposal.width ?? .infinity
        var x: CGFloat = 0, y: CGFloat = 0, lineHeight: CGFloat = 0, widest: CGFloat = 0
        for subview in subviews {
            let size = subview.sizeThatFits(.unspecified)
            // Half a point of slack: a row measured to fit exactly must not wrap after pixel rounding.
            if x > 0, x + size.width > width + 0.5 {
                y += lineHeight + spacing
                x = 0
                lineHeight = 0
            }
            x += size.width + spacing
            lineHeight = max(lineHeight, size.height)
            widest = max(widest, x - spacing)
        }
        return CGSize(width: min(widest, width), height: y + lineHeight)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        // Lines first (each one's subviews and height), so that a line can be centred once its tallest is known.
        var lines: [(items: [(subview: LayoutSubview, size: CGSize)], height: CGFloat)] = []
        var x = bounds.minX
        for subview in subviews {
            let size = subview.sizeThatFits(.unspecified)
            if lines.isEmpty || (x > bounds.minX && x + size.width > bounds.maxX + 0.5) {
                lines.append(([], 0))
                x = bounds.minX
            }
            lines[lines.count - 1].items.append((subview, size))
            lines[lines.count - 1].height = max(lines[lines.count - 1].height, size.height)
            x += size.width + spacing
        }
        var y = bounds.minY
        for line in lines {
            var x = bounds.minX
            for (subview, size) in line.items {
                let top = centersRows ? y + (line.height - size.height) / 2 : y
                subview.place(at: CGPoint(x: x, y: top), proposal: ProposedViewSize(size))
                x += size.width + spacing
            }
            y += line.height + spacing
        }
    }
}

// MARK: - Small rows

struct SystemNotice: View {
    let text: String

    var body: some View {
        Text(text)
            .font(Fonts.meta)
            .foregroundStyle(Palette.muted)
            .multilineTextAlignment(.center)
            .frame(maxWidth: .infinity)
            .padding(.horizontal, 24)
    }
}

/// A reply arriving word by word, with the terracotta caret at the end.
struct StreamingText: View {
    let text: String
    /// A long reply folds while it streams, as on the desktop; its row's id remembers it open as it grows.
    var foldKey = ""
    var author: CatRef?
    /// The caret blinks only while the cat is still on its run.
    var live: Bool
    /// The lead presentation: the name plate, and the words in a bubble.
    var lead = false
    /// The helpers at work for this reply.
    var helpers: SubagentsEvent?
    var onCatTap: ((CatRef) -> Void)? = nil
    var onSubagents: () -> Void = {}

    var body: some View {
        VStack(alignment: .leading, spacing: lead ? 6 : 10) {
            if let author {
                let tap = onCatTap.map { handler in { handler(author) } }
                if lead { NamePlate(cat: author, onTap: tap) } else { AuthorLine(cat: author, onTap: tap) }
            }
            if lead, !text.isEmpty {
                words(fill: false).bubble()
            } else if !text.isEmpty {
                words(fill: true)
            }
            if let helpers {
                SubagentsLine(subagents: helpers.subagents, messageId: helpers.messageId, ruled: !text.isEmpty, open: onSubagents)
            }
        }
    }


    @ViewBuilder private func words(fill: Bool) -> some View {
        FoldedBody(text: text, key: foldKey) {
            if live {
                TimelineView(.periodic(from: .now, by: 0.5)) { context in
                    MarkdownView(text: text, caret: Int(context.date.timeIntervalSinceReferenceDate * 2) % 2 == 0, fill: fill)
                }
            } else {
                MarkdownView(text: text, caret: false, fill: fill)
            }
        }
    }
}

/// The cat started a run but no words yet: say so near where the reply will appear.
struct ThinkingRow: View {
    let text: String

    var body: some View {
        HStack(spacing: 8) {
            TimelineView(.animation(minimumInterval: 1.0 / 20)) { context in
                let t = context.date.timeIntervalSinceReferenceDate * 4
                HStack(spacing: 4) {
                    ForEach(0..<3) { index in
                        Circle()
                            .fill(Palette.info)
                            .frame(width: 6, height: 6)
                            .opacity(0.3 + 0.7 * max(0, sin(t - Double(index) * 0.9)))
                    }
                }
            }
            Text(text)
                .font(.subheadline)
                .foregroundStyle(Palette.infoText)
                .lines(1)
        }
        .padding(.vertical, 4)
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

struct TimeDivider: View {
    let text: String
    var body: some View {
        Text(text)
            .font(Fonts.meta)
            .foregroundStyle(Palette.muted)
            .frame(maxWidth: .infinity)
            .padding(.top, 4)
    }
}

import CatCafeKit
import SwiftUI
import UIKit

// The lead presentation (PROTOCOL.md "What the app shows"): each cat reply reads like text
// messages, and its choices write the host draft instead of acting.

/// A cat reply in the lead presentation: the name plate when it starts a run of this cat's
/// replies, what it did on the way, the paragraphs as bubbles, then the cards.
struct LeadReplyView: View {
    let message: Message
    let cat: CatRef
    /// The first of this cat's replies in a row: only it carries the name plate.
    var startsRun: Bool
    let store: ConversationStore
    var highlighted = false
    /// The icons stand under the last of a cat's replies in a row; a tap on an earlier one brings them there.
    var showsActions = true
    var onTap: (() -> Void)? = nil
    var onLink: (InAppLink) -> Void
    var onQuote: ((QuoteSelection) -> Void)? = nil
    var onCatTap: ((CatRef) -> Void)? = nil
    var onSubagents: () -> Void = {}
    var onChoose: (MessageBlock.Card, MessageBlock.Action) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            if startsRun {
                NamePlate(cat: cat, at: message.at, messageId: message.id, onTap: onCatTap.map { tap in { tap(cat) } })
            }
            // Inside the reply, so a run's pull-up below keeps it clear and the highlight takes it in.
            if message.whisperTo != nil { WhisperMark(message: message) }
            if let quote = message.quote { QuoteBlock(text: quote.text) }
            ProcessLine(message: message, store: store, onQuote: onQuote)
            if message.earlierIsTheAnswer {
                ForEach(Array(message.earlier.enumerated()), id: \.offset) { index, part in
                    FoldedBody(text: part.text, key: "\(message.id)#\(index)") {
                        MarkdownView(text: part.text, fill: false, onQuote: onQuote.map { quote in { quote($0.inEarlier(index)) } })
                            .bubble()
                    }
                }
            }
            // The bubbles fold together, by the lines of the whole reply, as the desktop's body does.
            if message.hasLastWord {
                FoldedBody(text: message.text, key: message.id) {
                    BubbleStack(bubbles: message.leadBubbles, message: message, onQuote: onQuote)
                }
                .onTapAlongside(onTap)
            }
            MessageBlocksView(
                message: message,
                authorCat: cat,
                onLink: onLink,
                choices: CardView.Choices(
                    chosen: { card, action in store.draft == card.draftSentence(for: action) },
                    choose: onChoose
                )
            )
            if let subagents = message.subagents {
                SubagentsLine(subagents: subagents, messageId: message.id, ruled: message.saysSomething, open: onSubagents)
            }
            MessageActionRow(message: message, showsIcons: showsActions, onQuote: onQuote)
        }
        // A run of one cat's replies reads as one turn.
        .padding(.top, startsRun ? 0 : -10)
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

/// The cat's face and name at the start of its run, on a wash of its colour, and the time.
struct NamePlate: View {
    @Environment(AppModel.self) private var app
    let cat: CatRef
    var at: EpochMs?
    var messageId: String?
    var onTap: (() -> Void)? = nil

    var body: some View {
        HStack(spacing: 8) {
            if let onTap {
                Button(action: onTap) { plate }
                    .buttonStyle(.plain)
                    .accessibilityElement(children: .ignore)
                    .accessibilityLabel(app.todo.t("catProfileCardCopy.title", args: [.string(cat.name)]))
                    .accessibilityIdentifier(messageId.map { "namePlate-\($0)" } ?? "namePlate")
            } else {
                plate
                    .accessibilityElement(children: .combine)
                    .accessibilityIdentifier(messageId.map { "namePlate-\($0)" } ?? "namePlate")
            }
            if let at {
                Text(TimeText.short(at))
                    .font(Fonts.meta)
                    .foregroundStyle(Palette.muted)
            }
        }
        .padding(.top, 2)
    }

    private var plate: some View {
        HStack(spacing: 7) {
            AvatarView(cat: cat, size: 26)
            Text(cat.name)
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(Palette.catNameColor(cat.id))
        }
        .padding(.trailing, 10)
        .background(alignment: .leading) {
            LinearGradient(colors: [Palette.catColor(cat.id).opacity(0.16), Palette.catColor(cat.id).opacity(0)],
                           startPoint: .top, endPoint: .bottom)
                .clipShape(UnevenRoundedRectangle(topLeadingRadius: 8, topTrailingRadius: 8))
                .padding(.leading, 13) // from behind the middle of the avatar
        }
        .contentShape(Rectangle())
    }
}

/// One rounded bubble per paragraph, each as wide as its text.
struct BubbleStack: View {
    let bubbles: [String]
    let message: Message
    var onQuote: ((QuoteSelection) -> Void)? = nil

    var body: some View {
        if !bubbles.isEmpty {
            VStack(alignment: .leading, spacing: 4) {
                let spans = QuoteSelection.ranges(for: bubbles, in: message.text)
                ForEach(Array(bubbles.enumerated()), id: \.offset) { index, text in
                    let handler: ((QuoteSelection) -> Void)? = onQuote.map { quote in
                        { selected in quote(selected.inParent(spans[index])) }
                    }
                    MarkdownView(text: text, fill: false, onQuote: handler)
                        .bubble()
                }
            }
        }
    }
}

extension View {
    /// A cat's bubble: paper on the work surface, leaving room on the right like a text message.
    func bubble() -> some View {
        padding(.horizontal, 13)
            .padding(.vertical, 9)
            .background(Palette.canvas, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(Palette.hairline))
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.trailing, 28)
    }
}

// MARK: - Choices and sources

/// A choice the cat offers: full width; pressing it writes the draft (it never sends).
struct ChoiceButton: View {
    let label: String
    /// The composer holds this choice's sentence now.
    var chosen: Bool
    var action: () -> Void

    var body: some View {
        Button(action: action) {
            Text(label)
                .font(.subheadline.weight(.medium))
                .foregroundStyle(Palette.ink)
                .multilineTextAlignment(.leading)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, minHeight: 22, alignment: .leading)
                .padding(.horizontal, 12)
                .padding(.vertical, 8)
                .background(chosen ? Palette.primarySoft : Palette.canvas, in: RoundedRectangle(cornerRadius: 9))
                .overlay(RoundedRectangle(cornerRadius: 9).strokeBorder(chosen ? Palette.primary : Palette.hairlineStrong))
                .contentShape(RoundedRectangle(cornerRadius: 9))
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(chosen ? .isSelected : [])
        .accessibilityHint("写进草稿，不会直接发出")
        .accessibilityIdentifier("choice-\(label)")
    }
}

/// 「依据：<link> ↗」: where the card's claims come from, back to the original messages.
struct SourceRow: View {
    let links: [MessageBlock.Link]
    var onLink: (InAppLink) -> Void

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 2) {
            Text("依据：")
                .font(.footnote)
                .foregroundStyle(Palette.muted)
            FlowLayout(spacing: 10) {
                ForEach(Array(links.enumerated()), id: \.offset) { _, link in
                    let target = InAppLink(link)
                    Button {
                        if let target { onLink(target) }
                    } label: {
                        Text("\(link.label) ↗")
                            .font(.footnote.weight(.medium))
                            .foregroundStyle(target == nil ? Palette.muted : Palette.primaryActive)
                            .padding(.vertical, 3)
                    }
                    .buttonStyle(.plain)
                    .disabled(target == nil)
                    .accessibilityIdentifier("cardLink-\(link.label)")
                }
            }
        }
    }
}

/// 「已替换草稿 · 撤销」 above the composer for a moment after a choice replaced what it held.
struct UndoDraftChip: View {
    var onUndo: () -> Void

    var body: some View {
        HStack(spacing: 6) {
            Text("已替换草稿")
                .foregroundStyle(Palette.body)
            Text("·").foregroundStyle(Palette.muted)
            Button("撤销", action: onUndo)
                .fontWeight(.semibold)
                .foregroundStyle(Palette.primaryActive)
                .accessibilityIdentifier("undoReplacedDraft")
        }
        .font(.subheadline)
        .padding(.horizontal, 14)
        .frame(minHeight: 32)
        .background(Palette.canvas, in: Capsule())
        .overlay(Capsule().strokeBorder(Palette.hairlineStrong))
        .shadow(color: Palette.ink.opacity(0.08), radius: 8, y: 3)
    }
}

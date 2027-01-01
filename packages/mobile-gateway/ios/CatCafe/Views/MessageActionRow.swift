import CatCafeKit
import SwiftUI
import UIKit

/// Light icons under a cat reply for the whole message: copy, listen, quote, and the desktop's sticker button. A
/// long-press on the words selects them instead (「引用回复」 first in the edit menu), as in ChatGPT. The stickers stuck
/// on the reply stand above the icons, as the desktop's strip stands under the reply.
struct MessageActionRow: View {
    @Environment(AppModel.self) private var app
    /// The conversation's store, where stickers are stuck and peeled; nil outside a conversation (no stickers there).
    @Environment(ConversationStore.self) private var store: ConversationStore?
    let message: Message
    /// Off under a reply the same cat went on from: its stickers still show.
    var showsIcons = true
    var onQuote: ((QuoteSelection) -> Void)?
    @State private var copied = false
    @State private var picking = false
    @Environment(\.leavePanel) private var leavePanel
    /// The sticker face grows with the icons beside it, as an SF Symbol at `.subheadline` would.
    @ScaledMetric(relativeTo: .subheadline) private var faceSide: CGFloat = 18

    var body: some View {
        let text = message.text
        let hasIcons = showsIcons && message.hasLastWord
        let stickers = reactable ? store?.shownReactions(message) ?? [] : []
        if hasIcons || !stickers.isEmpty {
            VStack(alignment: .leading, spacing: 4) {
                if !stickers.isEmpty {
                    ReactionStrip(items: stickers, messageId: message.id) { key in store?.toggleReaction(key, on: message.id) }
                }
                if hasIcons { icons(text) }
            }
        }
    }

    /// A cat's finished reply in a conversation: the host takes stickers on cat messages only, and one still being
    /// written (opened halfway) gets its button when the finished message takes its place.
    private var reactable: Bool { store != nil && message.author.kind == .cat && !message.unfinished }

    private func icons(_ text: String) -> some View {
        HStack(spacing: 0) {
            icon(copied ? "checkmark" : "doc.on.doc", label: app.todo.t("clipboardCopy.copyMessageBody"),
                 id: "copyMessage-\(message.id)") {
                UIPasteboard.general.string = text
                copied = true
            }
            icon("headphones", label: app.todo.t("worksPanelCopy.listen"), id: "listenMessage-\(message.id)") {
                app.listening.read(text, as: message.author.catId,
                                   title: message.author.name ?? app.todo.t("messageActionsCopy.read"), via: app.client)
            }
            if let onQuote {
                icon("quote.opening", label: app.todo.t("messageActionsCopy.reply"), id: "quoteMessage-\(message.id)") {
                    onQuote(QuoteSelection(text: text))
                }
            }
            if reactable { stickerButton }
        }
        .barTextSize()
        .padding(.leading, -8)
        .task(id: copied) {
            guard copied else { return }
            try? await Task.sleep(for: .seconds(1.5))
            copied = false
        }
    }

    /// Opens the sticker picker over the reply, as the desktop's smiley-plus beside a reply does.
    private var stickerButton: some View {
        Button { leavePanel { picking = true } } label: {
            StickerFaceIcon()
                .stroke(style: StrokeStyle(lineWidth: faceSide * 1.5 / 20, lineCap: .round, lineJoin: .round))
                .frame(width: faceSide, height: faceSide)
                .foregroundStyle(picking ? Palette.primary : Palette.muted)
                .frame(width: 36, height: 32)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Add sticker")
        .accessibilityIdentifier("stickMessage-\(message.id)")
        .popover(isPresented: $picking, arrowEdge: .bottom) {
            ReactionPicker(pressed: { MessageReactions.ownerHas($0, in: message.reactions) }) { key in
                picking = false
                store?.toggleReaction(key, on: message.id)
            }
            .presentationCompactAdaptation(.popover)
        }
    }

    private func icon(_ name: String, label: String, id: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: name)
                .font(.subheadline)
                .foregroundStyle(Palette.muted)
                .frame(width: 36, height: 32)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
        .accessibilityIdentifier(id)
    }
}

extension View {
    /// A tap that leaves links, buttons and the selection of words as they are.
    func onTapAlongside(_ action: (() -> Void)?) -> some View {
        simultaneousGesture(TapGesture().onEnded { action?() }, including: action == nil ? .subviews : .all)
    }
}

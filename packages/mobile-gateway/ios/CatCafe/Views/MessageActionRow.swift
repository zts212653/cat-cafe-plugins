import CatCafeKit
import SwiftUI
import UIKit

/// Light icons under a cat reply for the whole message: copy, listen, quote. A long-press on the words selects
/// them instead (「引用回复」 first in the edit menu), as in ChatGPT.
struct MessageActionRow: View {
    @Environment(AppModel.self) private var app
    let message: Message
    var onQuote: ((QuoteSelection) -> Void)?
    @State private var copied = false

    var body: some View {
        let text = message.text
        if !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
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
            }
            .barTextSize()
            .padding(.leading, -8)
            .task(id: copied) {
                guard copied else { return }
                try? await Task.sleep(for: .seconds(1.5))
                copied = false
            }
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

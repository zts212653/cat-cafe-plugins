import CatCafeKit
import SwiftUI
import UIKit

/// A code block as the desktop draws it (`CodeBlock` in the web's MarkdownContent): a strip above the code with its
/// language and 「复制」, which shows 「已复制」 for a moment after a tap; the code scrolls sideways under it. The code's
/// own words stay selectable (`content`), with 「引用回复」 in the edit menu.
struct CodeBlockView<Code: View>: View {
    @Environment(AppModel.self) private var app
    let language: String?
    let code: String
    @ViewBuilder var content: () -> Code
    @State private var copied = false

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 8) {
                Text(language ?? "")
                    .font(.footnote.monospaced())
                    .foregroundStyle(Palette.muted)
                    .lineLimit(1)
                Spacer(minLength: 8)
                Button {
                    UIPasteboard.general.string = code
                    copied = true
                } label: {
                    Label(app.todo.t(copied ? "clipboardCopy.copied" : "clipboardCopy.copy"),
                          systemImage: copied ? "checkmark" : "doc.on.doc")
                        .font(.footnote)
                        .foregroundStyle(Palette.body)
                        .padding(.horizontal, 8)
                        .padding(.vertical, 3)
                        .background(Palette.surface1, in: RoundedRectangle(cornerRadius: 6, style: .continuous))
                        .overlay(RoundedRectangle(cornerRadius: 6, style: .continuous).strokeBorder(Palette.hairline))
                }
                .buttonStyle(.plain)
                .accessibilityLabel(app.todo.t("clipboardCopy.copyCode"))
                .accessibilityValue(copied ? app.todo.t("clipboardCopy.copied") : "")
                .accessibilityIdentifier("codeCopy")
            }
            .padding(.horizontal, 12)
            .padding(.top, 8)
            ScrollView(.horizontal, showsIndicators: false) { content() }
        }
        .background(Palette.surface2, in: RoundedRectangle(cornerRadius: 10))
        .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(Palette.hairline))
        .task(id: copied) {
            guard copied else { return }
            try? await Task.sleep(for: .seconds(1.5))
            copied = false
        }
    }
}

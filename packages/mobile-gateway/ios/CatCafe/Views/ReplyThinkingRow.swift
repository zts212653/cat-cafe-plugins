import CatCafeKit
import SwiftUI

/// What the cat thought before it answered, folded to one line as on the desktop (`ReplyThinkingRow`): an arrow,
/// 「Thinking」 and the start of the text. A tap opens the whole text as written; a long one gets a second button at its
/// end to fold it again, so he need not scroll back up. Folded each time it is shown, as on the desktop.
struct ReplyThinkingRow: View {
    @Environment(AppModel.self) private var app
    let text: String
    let messageId: String
    @State private var open = false

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Button { open.toggle() } label: {
                HStack(spacing: 8) {
                    Image(systemName: "chevron.right")
                        .font(.footnote.weight(.semibold))
                        .foregroundStyle(Palette.muted)
                        .rotationEffect(.degrees(open ? 90 : 0))
                        .frame(width: 12)
                    Text(app.todo.t("replyLayersCopy.record.thinking"))
                        .font(.footnote.weight(.medium))
                        .foregroundStyle(Palette.muted)
                        .layoutPriority(1)
                    if !open {
                        Text(ThinkingText.preview(text))
                            .font(.footnote)
                            .foregroundStyle(Palette.body)
                            .lineLimit(1)
                            .truncationMode(.tail)
                    }
                    Spacer(minLength: 0)
                }
                .frame(minHeight: 30)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("thinking-\(messageId)")
            if open {
                VStack(alignment: .leading, spacing: 4) {
                    Text(verbatim: text)
                        .font(.footnote)
                        .foregroundStyle(Palette.body)
                        .lineSpacing(3)
                        .fixedSize(horizontal: false, vertical: true)
                        .textSelection(.enabled)
                        .accessibilityIdentifier("thinkingText-\(messageId)")
                    if ThinkingText.isLong(text) {
                        Button(app.todo.t("replyLayersCopy.record.collapseThinking")) { open = false }
                            .font(.footnote.weight(.medium))
                            .foregroundStyle(Palette.muted)
                            .frame(minHeight: 30)
                            .accessibilityIdentifier("thinkingFold-\(messageId)")
                    }
                }
                .padding(.leading, 20)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

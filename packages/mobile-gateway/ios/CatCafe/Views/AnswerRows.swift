import CatCafeKit
import SwiftUI

/// A cat answered him and ended its turn without calling him (cat-cafe 「答完就亮」), as desktop `MailboxV2AnswerRow` draws
/// it: how the answer opens, which of his words it answers, and a tap anywhere goes to where it stands in the reply. There
/// is nothing to press on it: once he has the conversation in front of him the host takes it away. `under` the @ of the
/// same conversation it is a line of that row, and says which cat answered.
struct TodoAnswerRowView: View {
    @Environment(AppModel.self) private var app
    let item: OwnerAttentionItem
    var under = false
    let onOpenThread: (String, String?) -> Void

    private var todo: TodoStore { app.todo }

    var body: some View {
        if let answer = item.answer, let threadId = item.threadId, !threadId.isEmpty {
            let catName = todo.catDisplayName(item.catId, fallbackCats: app.mentionCats)
            Button {
                onOpenThread(threadId, answer.messageId)
            } label: {
                if under {
                    underLabel(answer, catName: catName)
                } else {
                    rowLabel(answer, catName: catName)
                }
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("todoAnswer-\(item.id)")
        }
    }

    private func rowLabel(_ answer: OwnerAttentionAnswerPayload, catName: String) -> some View {
        VStack(alignment: .leading, spacing: 5) {
            HStack(spacing: 6) {
                if !catName.isEmpty {
                    Text(catName)
                        .font(.footnote.weight(.semibold))
                        .foregroundStyle(Palette.catNameColor(item.catId))
                }
                if let title = item.threadTitle, !title.isEmpty {
                    Text(title)
                        .font(.footnote)
                        .foregroundStyle(Palette.muted)
                        .lines(1)
                }
                Spacer(minLength: 4)
                if let at = item.at {
                    Text(TimeText.short(at))
                        .font(.footnote)
                        .foregroundStyle(Palette.faint)
                }
            }
            Text(answer.line)
                .font(.body.weight(.medium))
                .foregroundStyle(Palette.ink)
                .lineLimit(2)
                .multilineTextAlignment(.leading)
            // The cat is named above; this line says which of his words it answers.
            Text(todo.t("mailboxV2Copy.answered", args: [.string(""), .string(answer.asked)]))
                .font(.footnote)
                .foregroundStyle(Palette.muted)
                .lines(1)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(12)
        .background(Palette.canvas, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 12, style: .continuous)
                .strokeBorder(Palette.hairline, lineWidth: 1)
        )
        .contentShape(Rectangle())
    }

    private func underLabel(_ answer: OwnerAttentionAnswerPayload, catName: String) -> some View {
        VStack(alignment: .leading, spacing: 3) {
            Text(answer.line)
                .font(.subheadline)
                .foregroundStyle(Palette.ink)
                .lineLimit(2)
                .multilineTextAlignment(.leading)
            Text(todo.t("mailboxV2Copy.answered", args: [.string(catName), .string(answer.asked)]))
                .font(.footnote)
                .foregroundStyle(Palette.muted)
                .lines(1)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(10)
        .background(Palette.surface2.opacity(0.65), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
        .padding(.leading, 14)
        .contentShape(Rectangle())
    }
}

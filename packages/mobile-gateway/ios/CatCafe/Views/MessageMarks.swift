import CatCafeKit
import SwiftUI

/// The mark above a whisper, in the desktop's words and colours (`ChatMessage`): whom it went to by the cats' full names
/// (「悄悄话 → 宪宪 · Opus 5.5」), or 「已揭秘」 once it was made public.
struct WhisperMark: View {
    @Environment(AppModel.self) private var app
    let message: Message

    var body: some View {
        let revealed = message.whisperRevealed
        Text(revealed ? app.todo.t("messageWhisperCopy.revealed") : app.todo.t("messageWhisperCopy.to", args: [.string(names)]))
            .font(Fonts.meta)
            .foregroundStyle(revealed ? Palette.muted : Palette.warningText)
            // Several cats' names may wrap; they keep to the message's side.
            .multilineTextAlignment(message.author.kind == .user ? .trailing : .leading)
            .fixedSize(horizontal: false, vertical: true)
            .padding(.horizontal, 6)
            .padding(.vertical, 2)
            .background(revealed ? Palette.surface2 : Palette.warningSoft, in: RoundedRectangle(cornerRadius: 4))
            .accessibilityIdentifier("whisperMark-\(message.id)")
    }

    /// The gateway's names; an older gateway sends ids only, which the host's cat list names (never the id when it can).
    private var names: String {
        if let cats = message.whisperCats { return cats.map(\.nameWithModel).joined(separator: ", ") }
        return (message.whisperTo ?? []).map { app.todo.catDisplayName($0, fallbackCats: app.mentionCats) }.joined(separator: ", ")
    }
}

/// After the name of a person writing from another chat app, as the desktop's sender role: `External · 飞书`.
struct ChatAppRole: View {
    @Environment(AppModel.self) private var app
    /// The chat app (gateway `author.via`).
    let via: String

    var body: some View {
        Text(app.todo.t("connectorSenderCopy.external", args: [.string(via)]))
            .font(Fonts.meta)
            .foregroundStyle(Palette.muted)
    }
}

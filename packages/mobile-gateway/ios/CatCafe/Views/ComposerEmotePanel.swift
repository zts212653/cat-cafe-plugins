import CatCafeKit
import SwiftUI
import UIKit

/// The desktop's emote picker in the composer (`MessageStickerPickerHost` in insert mode) in the `@` panel's place above
/// the field: the household's emotes, the hidden one left out. A tap writes the emote's code where the caret is, and
/// the panel stays open for the next one, as the desktop's does; the cat button beside the field closes it. The phone's
/// own keyboard has the ordinary emoji the desktop's panel adds below the cats.
struct ComposerEmotePanel: View {
    /// The most height the panel may take; the composer works it out from what the screen has left.
    var maxHeight: CGFloat
    var onPick: (HomeEmote) -> Void

    /// Four rows and a half: the half row says there is more below.
    private static let height: CGFloat = 4.5 * (cell + spacing) + 2 * inset
    private static let cell: CGFloat = 44
    private static let spacing: CGFloat = 2
    private static let inset: CGFloat = 8

    var body: some View {
        ScrollView {
            LazyVGrid(columns: [GridItem(.adaptive(minimum: Self.cell), spacing: Self.spacing)], spacing: Self.spacing) {
                ForEach(HomeEmotes.visible, id: \.id) { emote in
                    Button { onPick(emote) } label: { EmoteCell(emote: emote) }
                        .buttonStyle(.plain)
                        .accessibilityLabel(emote.enName)
                        .accessibilityIdentifier("composerEmote-\(emote.id)")
                }
            }
            .padding(Self.inset)
        }
        .frame(maxHeight: max(0, min(Self.height, maxHeight)))
        .fixedSize(horizontal: false, vertical: true)
        .background(Palette.canvas, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
        .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(Palette.hairlineStrong))
        .shadow(color: Color(red: 60 / 255, green: 40 / 255, blue: 20 / 255, opacity: 0.14), radius: 14, y: 4)
        .accessibilityIdentifier("composerEmotePanel")
    }
}

/// One emote of the panel: the cat as the messages draw it (without the square's empty margins), or a soft square until
/// its picture is here.
private struct EmoteCell: View {
    let emote: HomeEmote

    var body: some View {
        Group {
            if let picture = EmoteImages.shared.picture(emote) {
                Image(uiImage: picture.image)
                    .resizable()
                    .interpolation(.high)
                    .scaledToFit()
                    .frame(width: 32, height: 32)
            } else {
                RoundedRectangle(cornerRadius: 8, style: .continuous)
                    .fill(Palette.surface2)
                    .frame(width: 28, height: 28)
            }
        }
        .frame(width: 44, height: 44)
        .contentShape(Rectangle())
    }
}

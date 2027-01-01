import CatCafeKit
import SwiftUI
import UIKit

/// The desktop's emote picker in the composer (`MessageStickerPickerHost` in insert mode) in the `@` panel's place above
/// the field: the household's emotes, the hidden one left out. A tap writes the emote's code where the caret is, and
/// the panel stays open for the next one, as the desktop's does; sending, or the cat button beside the field, closes
/// it. The phone's own keyboard has the ordinary emoji the desktop's panel adds below the cats.
struct ComposerEmotePanel: View {
    /// The most height the panel may take; the composer works it out from what the screen has left.
    var maxHeight: CGFloat
    /// The cells' identifiers start with it, and the panel is `<idPrefix>Panel`: a comment field's panel has its own.
    var idPrefix = "composerEmote"
    var onPick: (HomeEmote) -> Void

    /// Four rows and a half: the half row says there is more below.
    private static let height: CGFloat = 4.5 * (cell + spacing) + 2 * inset
    private static let cell: CGFloat = 44
    private static let spacing: CGFloat = 2
    private static let inset: CGFloat = 8

    var body: some View {
        ScrollView {
            EmoteGrid(idPrefix: idPrefix, onPick: onPick)
                .padding(Self.inset)
        }
        .frame(maxHeight: max(0, min(Self.height, maxHeight)))
        .fixedSize(horizontal: false, vertical: true)
        .background(Palette.canvas, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
        .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(Palette.hairlineStrong))
        .shadow(color: Color(red: 60 / 255, green: 40 / 255, blue: 20 / 255, opacity: 0.14), radius: 14, y: 4)
        .accessibilityIdentifier("\(idPrefix)Panel")
    }
}

/// The household's emotes, the hidden one left out, 44 points each in the desktop's order: the composer's panel writes
/// the picked one's code, the sticker picker sticks it on a message (`pressed`: the ones he has stuck there).
struct EmoteGrid: View {
    var idPrefix: String
    var pressed: (HomeEmote) -> Bool = { _ in false }
    var onPick: (HomeEmote) -> Void

    var body: some View {
        LazyVGrid(columns: [GridItem(.adaptive(minimum: 44), spacing: 2)], spacing: 2) {
            ForEach(HomeEmotes.visible, id: \.id) { emote in
                Button { onPick(emote) } label: {
                    EmoteCell(emote: emote)
                        .background(pressed(emote) ? Palette.primary.opacity(0.16) : .clear, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                }
                .buttonStyle(.plain)
                .accessibilityLabel(emote.enName)
                .accessibilityAddTraits(pressed(emote) ? .isSelected : [])
                .accessibilityIdentifier("\(idPrefix)-\(emote.id)")
            }
        }
    }
}

/// One emote of a grid: the cat as the messages draw it (without the square's empty margins), or a soft square until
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

/// The cat face on the button that opens the panel: the desktop's `CatEmoteFaceIcon` (`MessageStickersRow.tsx`), its
/// 24-unit lines as they are, so the two composers show the same face. Not the system's standing cat: that one stands
/// for picking a cat (the work note's recipient).
struct CatEmoteFaceIcon: View {
    var side: CGFloat

    var body: some View {
        ZStack {
            Outline().stroke(style: StrokeStyle(lineWidth: side * 1.6 / 24, lineCap: .round, lineJoin: .round))
            Eyes().fill()
        }
        .frame(width: side, height: side)
        .accessibilityHidden(true)
    }

    /// `M5 10.5V5.2l4.2 2.9a8.2 8.2 0 0 1 5.6 0L19 5.2v5.3a7.2 7.2 0 0 1-14 0Z` and the mouth's two curves.
    private struct Outline: Shape {
        func path(in rect: CGRect) -> Path {
            let scale = min(rect.width, rect.height) / 24
            func at(_ x: CGFloat, _ y: CGFloat) -> CGPoint { CGPoint(x: rect.minX + x * scale, y: rect.minY + y * scale) }
            var path = Path()
            path.move(to: at(5, 10.5))
            path.addLine(to: at(5, 5.2))
            path.addLine(to: at(9.2, 8.1))
            // The crown between the ears: radius 8.2 over 5.6 across, its centre below.
            let crown = (8.2 * 8.2 - 2.8 * 2.8).squareRoot()
            path.addArc(center: at(12, 8.1 + crown), radius: 8.2 * scale,
                        startAngle: .radians(atan2(-crown, -2.8)), endAngle: .radians(atan2(-crown, 2.8)), clockwise: false)
            path.addLine(to: at(19, 5.2))
            path.addLine(to: at(19, 10.5))
            // Cheeks and chin: radius 7.2 over 14 across, its centre just above.
            let chin = (7.2 * 7.2 - 7.0 * 7.0).squareRoot()
            path.addArc(center: at(12, 10.5 - chin), radius: 7.2 * scale,
                        startAngle: .radians(atan2(chin, 7)), endAngle: .radians(atan2(chin, -7)), clockwise: false)
            path.closeSubpath()
            path.move(to: at(10.4, 14.8))
            path.addCurve(to: at(12, 15), control1: at(10.95, 15.35), control2: at(11.5, 15.5))
            path.addCurve(to: at(13.6, 14.8), control1: at(12.5, 15.5), control2: at(13.05, 15.35))
            return path
        }
    }

    private struct Eyes: Shape {
        func path(in rect: CGRect) -> Path {
            let scale = min(rect.width, rect.height) / 24
            var path = Path()
            for x: CGFloat in [9.2, 14.8] {
                path.addEllipse(in: CGRect(x: rect.minX + (x - 0.85) * scale, y: rect.minY + (12 - 0.85) * scale,
                                           width: 1.7 * scale, height: 1.7 * scale))
            }
            return path
        }
    }
}

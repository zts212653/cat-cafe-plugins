import CatCafeKit
import SwiftUI
import UIKit

/// The stickers stuck on a cat's message, under its words as the desktop's strip (`MessageStickersStrip`): each one a
/// little askew, in the desktop's turns. A tap on one he stuck peels it; a cat's is not his to peel. One the Mac has
/// not answered for yet is faint.
struct ReactionStrip: View {
    let items: [ShownReaction]
    let messageId: String
    var onTap: (String) -> Void

    /// The desktop's `STICKER_ROTATIONS`.
    private static let turns: [Double] = [-6, 5, -3, 7, -8, 4]

    var body: some View {
        // Centred on the line, as the desktop's bar (`align-items: center`): an emoji beside a cat sticker sits level.
        FlowLayout(spacing: 6, centersRows: true) {
            ForEach(Array(items.enumerated()), id: \.offset) { index, item in
                let kind = ReactionKind(key: item.key)
                Button { onTap(item.key) } label: { StuckReaction(kind: kind) }
                    .buttonStyle(.plain)
                    .rotationEffect(.degrees(Self.turns[index % Self.turns.count]))
                    .opacity(item.pending ? 0.4 : 1)
                    .disabled(!item.isOwner || item.pending)
                    .accessibilityLabel(item.isOwner ? "\(kind.label), tap to remove" : kind.label)
                    .accessibilityIdentifier("reaction-\(messageId)-\(item.key)")
            }
        }
        .padding(.vertical, 2)
        .animation(.spring(duration: 0.3, bounce: 0.4), value: items)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("reactions-\(messageId)")
    }
}

/// One stuck sticker as the desktop draws it: an emoji large, a household cat at 40 points, a catalogue sticker 56
/// points high, each with a thin paper edge.
private struct StuckReaction: View {
    let kind: ReactionKind

    var body: some View {
        switch kind {
        case .emoji(let emoji):
            Text(emoji).font(.title2)
        case .emote(let emote):
            if let picture = EmoteImages.shared.picture(emote) {
                edged(Image(uiImage: picture.image).resizable().interpolation(.high).scaledToFit().frame(width: 40, height: 40))
            } else {
                placeholder(36)
            }
        case .sticker(let id):
            if let image = EmoteImages.shared.sticker(id) {
                edged(Image(uiImage: image).resizable().interpolation(.high).scaledToFit().frame(height: 56))
            } else {
                placeholder(44)
            }
        case .unknown(let key):
            Text(key).font(.footnote).foregroundStyle(Palette.muted)
        }
    }

    /// The desktop's `--sticker-edge`: a one-point paper-white outline around the picture.
    private func edged(_ picture: some View) -> some View {
        picture
            .shadow(color: .white, radius: 0, x: 1, y: 0)
            .shadow(color: .white, radius: 0, x: -1, y: 0)
            .shadow(color: .white, radius: 0, x: 0, y: 1)
            .shadow(color: .white, radius: 0, x: 0, y: -1)
    }

    private func placeholder(_ side: CGFloat) -> some View {
        RoundedRectangle(cornerRadius: 8, style: .continuous).fill(Palette.surface2).frame(width: side, height: side)
    }
}

/// The desktop's sticker picker over a cat's message (`MessageStickerPickerHost`, react mode): the quick row of six,
/// and behind "+" the household cats and the cat faces. A tap sticks the pick (or peels it, when he has it stuck) and
/// the picker closes. Catalogue stickers are not offered here; one stuck from the desktop still shows.
struct ReactionPicker: View {
    var pressed: (String) -> Bool
    var onPick: (String) -> Void
    @State private var more = false

    private static let cell: CGFloat = 44
    private static let width: CGFloat = 7 * cell + 6 * 2 + 12

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 2) {
                ForEach(MessageReactionCatalog.quick, id: \.self) { emoji in
                    emojiButton(emoji, id: "reactionQuick-\(emoji)")
                }
                Button {
                    withAnimation(.easeOut(duration: 0.18)) { more.toggle() }
                } label: {
                    Image(systemName: more ? "minus" : "plus")
                        .font(.body.weight(.medium))
                        .foregroundStyle(Palette.ink)
                        .frame(width: Self.cell, height: Self.cell)
                        .background(Palette.surface2, in: Circle().inset(by: 4))
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel(more ? "Fewer stickers" : "More stickers")
                .accessibilityIdentifier("reactionMore")
            }
            .padding(6)
            if more {
                Divider()
                ScrollView {
                    VStack(alignment: .leading, spacing: 6) {
                        heading("Home cats")
                        EmoteGrid(idPrefix: "reactionEmote", pressed: { pressed(ReactionKind.key(for: $0)) }) { emote in
                            onPick(ReactionKind.key(for: emote))
                        }
                        heading("Cats")
                        LazyVGrid(columns: [GridItem(.adaptive(minimum: Self.cell), spacing: 2)], spacing: 2) {
                            ForEach(MessageReactionCatalog.cats, id: \.self) { emoji in
                                emojiButton(emoji, id: "reactionCat-\(emoji)")
                            }
                        }
                    }
                    .padding(8)
                }
                .frame(maxHeight: 320)
                .accessibilityElement(children: .contain)
                .accessibilityIdentifier("reactionMorePanel")
            }
        }
        .frame(width: Self.width)
        .barTextSize()
        // A container: its buttons keep their own identifiers (an identifier on the stack alone would be theirs too).
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("reactionPicker")
    }

    private func emojiButton(_ emoji: String, id: String) -> some View {
        Button { onPick(emoji) } label: {
            Text(emoji)
                .font(.title2)
                .frame(width: Self.cell, height: Self.cell)
                .background(pressed(emoji) ? Palette.primary.opacity(0.16) : .clear, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(emoji)
        .accessibilityAddTraits(pressed(emoji) ? .isSelected : [])
        .accessibilityIdentifier(id)
    }

    private func heading(_ words: String) -> some View {
        Text(words).font(.footnote.weight(.semibold)).foregroundStyle(Palette.muted).padding(.leading, 4)
    }
}

/// The face on a cat reply's sticker button: the desktop's `StickerFaceIcon` (`MessageStickersRow.tsx`), its 20-unit
/// lines as they are: a smiling face whose outline stops short of a plus at its top right.
struct StickerFaceIcon: Shape {
    func path(in rect: CGRect) -> Path {
        let scale = min(rect.width, rect.height) / 20
        func at(_ x: CGFloat, _ y: CGFloat) -> CGPoint { CGPoint(x: rect.minX + x * scale, y: rect.minY + y * scale) }
        var path = Path()
        // `M17 10.2a7 7 0 1 1-7.2-7.2`: most of a circle of radius 7 about (10, 10), open at the top right.
        path.move(to: at(17, 10.2))
        path.addArc(center: at(10.003, 9.997), radius: 7 * scale,
                    startAngle: .degrees(1.6613), endAngle: .degrees(268.3387), clockwise: false)
        // `M7.3 12.3c1.4 1.6 4 1.6 5.4 0`: the smile.
        path.move(to: at(7.3, 12.3))
        path.addCurve(to: at(12.7, 12.3), control1: at(8.7, 13.9), control2: at(11.3, 13.9))
        // The eyes, each a tenth of a unit long: round caps draw them as dots.
        path.move(to: at(7.7, 8.4))
        path.addLine(to: at(7.7, 8.5))
        path.move(to: at(12.3, 8.4))
        path.addLine(to: at(12.3, 8.5))
        // `M15.5 2.5v5M13 5h5`: the plus.
        path.move(to: at(15.5, 2.5))
        path.addLine(to: at(15.5, 7.5))
        path.move(to: at(13, 5))
        path.addLine(to: at(18, 5))
        return path
    }
}

import CatCafeKit
import SwiftUI

/// The cats the message can go to, each at its level, standing over the box with the one it goes to now where the
/// finger is (`RecipientPick`). Held, it follows the finger and lets go with it; opened by a tap it stays.
struct RecipientPicker: View {
    @Environment(AppModel.self) private var app
    @Environment(\.dynamicTypeSize) private var typeSize
    @ScaledMetric(relativeTo: .subheadline) private var scaledFace: CGFloat = 24
    let pick: RecipientPick
    let rowHeight: CGFloat
    var disabled: (String) -> Bool = { _ in false }
    let onRow: (Int) -> Void
    /// A place on the level's bar, 0...1; `done` once the finger leaves it.
    let onBar: (_ share: CGFloat, _ done: Bool) -> Void
    let onStep: (_ up: Bool) -> Void

    /// Past this the faces run into each other and leave no room for the names.
    private var face: CGFloat { min(scaledFace, 36) }

    static let inset: CGFloat = 6

    static func rowHeight(_ size: DynamicTypeSize) -> CGFloat { size.isAccessibilitySize ? 64 : size >= .xxLarge ? 52 : 44 }

    var body: some View {
        VStack(spacing: 0) {
            Button { onRow(pick.rows.count) } label: {
                HStack(spacing: 8) {
                    Image(systemName: "at").frame(width: face)
                    Text(app.todo.mobileText("mobile.recipient.all"))
                    Spacer(minLength: 0)
                }
                .foregroundStyle(Palette.muted)
                .modifier(RowShape(height: rowHeight, on: pick.onAll))
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("recipientAll")
            ForEach(Array(pick.rows.enumerated().reversed()), id: \.element.id) { index, row in
                line(row, index: index, on: index == pick.at)
            }
            if pick.level == "persistent" {
                Text(app.todo.t("effortCopy.persistentHelp"))
                    .font(.footnote)
                    .foregroundStyle(Palette.warningText)
                    .padding(.horizontal, 10)
                    .padding(.vertical, 6)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
        }
        .font(.subheadline)
        .dynamicTypeSize(...DynamicTypeSize.accessibility2)
        .padding(Self.inset)
        .background(Palette.canvas, in: RoundedRectangle(cornerRadius: 24, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 24, style: .continuous).strokeBorder(Palette.hairlineStrong))
        .shadow(color: Palette.ink.opacity(0.18), radius: 22, y: 8)
        .sensoryFeedback(.selection, trigger: pick.at)
        .sensoryFeedback(.selection, trigger: pick.level)
        .accessibilityElement(children: .contain)
        .accessibilityAddTraits(.isModal)
        .accessibilityIdentifier("recipientPicker")
    }

    private func line(_ row: RecipientPick.Row, index: Int, on: Bool) -> some View {
        let cat = HomeWords.cafeCat(row.id, app: app)
        let level = on ? pick.level : row.level
        return HStack(spacing: 8) {
            Button { onRow(index) } label: {
                HStack(spacing: 8) {
                    AvatarView(cat: cat, size: face)
                    ViewThatFits(in: .horizontal) {
                        Text(cat.nameWithModel).lineLimit(1)
                        Text(cat.name).lineLimit(1).minimumScaleFactor(0.75)
                    }
                    Spacer(minLength: 0)
                }
                .foregroundStyle(on ? Palette.ink : Palette.body)
                .frame(maxHeight: .infinity)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityAddTraits(on ? .isSelected : [])
            .accessibilityIdentifier("recipientRow-\(row.id)")
            if on, row.levels.count > 1, !disabled(row.id) { bar(row.levels, level: level) }
            if let level {
                // As wide as the widest, so the bar does not move as he slides.
                ZStack(alignment: .trailing) {
                    if on { ForEach(row.levels, id: \.self) { Text(app.effortTitle($0)).hidden() } }
                    Text(app.effortTitle(level))
                        .foregroundStyle(level == "persistent" ? Palette.warningText : on ? Palette.primaryActive : Palette.muted)
                }
                .font(Fonts.meta)
                .lineLimit(1)
                .fixedSize()
                .accessibilityHidden(true)
            }
        }
        .modifier(RowShape(height: rowHeight, on: on))
    }

    private func bar(_ levels: [String], level: String?) -> some View {
        let at = levels.firstIndex(of: level ?? "") ?? -1
        return GeometryReader { space in
            HStack(spacing: 3) {
                ForEach(levels.indices, id: \.self) { index in
                    Capsule()
                        .fill(index <= at ? Palette.primary : Palette.hairlineStrong)
                        .frame(height: index == at ? 14 : 7)
                }
            }
            .frame(maxHeight: .infinity)
            .contentShape(Rectangle())
            .gesture(DragGesture(minimumDistance: 0)
                .onChanged { onBar($0.location.x / max(1, space.size.width), false) }
                .onEnded { onBar($0.location.x / max(1, space.size.width), true) })
        }
        .frame(width: typeSize.isAccessibilitySize ? 72 : 110)
        .accessibilityElement()
        .accessibilityLabel(app.todo.mobileText("mobile.effort.title"))
        .accessibilityValue(level.map(app.effortTitle) ?? "")
        .accessibilityAdjustableAction { onStep($0 == .increment) }
        .accessibilityIdentifier("composerEffort")
    }

    private struct RowShape: ViewModifier {
        let height: CGFloat
        let on: Bool

        func body(content: Content) -> some View {
            content
                .padding(.horizontal, 10)
                .frame(height: height)
                .background(on ? Palette.surface3 : .clear, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
                .contentShape(Rectangle())
        }
    }
}

/// A press that is held, then slides without lifting: from where it went down, and whether it ended or was taken away.
struct HoldAndSlide: UIGestureRecognizerRepresentable {
    enum Phase { case held, moved(CGSize), ended(CGSize), cancelled }

    let onPhase: (Phase) -> Void

    final class Start { var at = CGPoint.zero }

    func makeCoordinator(converter: CoordinateSpaceConverter) -> Start { Start() }

    func makeUIGestureRecognizer(context: Context) -> UILongPressGestureRecognizer {
        let press = UILongPressGestureRecognizer()
        press.minimumPressDuration = 0.25
        return press
    }

    func handleUIGestureRecognizerAction(_ press: UILongPressGestureRecognizer, context: Context) {
        let at = context.converter.location(in: .global), start = context.coordinator
        let by = CGSize(width: at.x - start.at.x, height: at.y - start.at.y)
        switch press.state {
        case .began:
            start.at = at
            onPhase(.held)
        case .changed: onPhase(.moved(by))
        case .ended: onPhase(.ended(by))
        case .cancelled, .failed: onPhase(.cancelled)
        default: break
        }
    }
}

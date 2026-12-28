import CatCafeKit
import SwiftUI

/// A star is a way to a conversation, never something to arrange. The dots are too small to hit by name: a tap says
/// which conversation it is, as in the sky, and a tap on that goes there.
struct FamilyMapView: View {
    @Environment(AppModel.self) private var app
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    let family: Family
    let this: Conversation
    let parent: ConversationParent?
    let layout: FamilyMapLayout
    var onPick: (Conversation) -> Void
    var onParent: (ConversationParent) -> Void

    @State private var arrived = false
    /// The dot he tapped.
    @State private var asked: Int?

    var body: some View {
        ZStack(alignment: .topLeading) {
            orbits
            dots
            if let parent, let spot = layout.parent {
                star(family.parent, name: parent.title, spot: spot, from: -26) { onParent(parent) }
                    .accessibilityLabel(app.todo.t("headerCountsCopy.backTo", args: [.string(parent.title)]))
                    .accessibilityIdentifier("familyParent")
            }
            star(this, name: this.title, spot: layout.this, from: 0, action: nil)
            ForEach(Array(zip(family.children, layout.children).enumerated()), id: \.element.0.id) { _, pair in
                let (child, spot) = pair
                star(child.conversation, name: child.name, below: child.below, spot: spot, from: 26) { onPick(child.conversation) }
                    .accessibilityLabel(spoken(child.conversation))
                    .accessibilityIdentifier("row-\(child.id)")
            }
            if let asked, family.siblings.indices.contains(asked) { bubble(family.siblings[asked], at: layout.siblings[asked]) }
        }
        .frame(width: layout.size.width, height: layout.size.height)
        .barTextSize()
        .onAppear { withAnimation(reduceMotion ? nil : .easeOut(duration: 0.32)) { arrived = true } }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("familyMap")
    }

    private func spoken(_ conversation: Conversation) -> String {
        guard let run = conversation.run else { return conversation.title }
        return conversation.title + ", " + app.todo.happening.line(run, now: app.nowMs)
    }

    // MARK: Orbits and dots

    private var orbits: some View {
        ZStack {
            if let parent = layout.parent {
                Path { path in layout.parentOrbit.forEach { path.addLines($0) } }
                    .stroke(Palette.muted.opacity(0.2), lineWidth: 1)
                Path { path in
                    path.move(to: CGPoint(x: parent.center.x + parent.radius + 6, y: parent.center.y))
                    path.addLine(to: CGPoint(x: layout.this.center.x - layout.this.radius - 9, y: parent.center.y))
                }
                .stroke(Palette.muted.opacity(0.42), style: StrokeStyle(lineWidth: 1.2, lineCap: .round, dash: [0.5, 5]))
            }
            Path { $0.addLines(layout.childOrbit) }
                .stroke(Palette.muted.opacity(0.28), lineWidth: 1.2)
            // The background shows between a face and its ring, so the lines stop short of the faces.
            ForEach(Array(([layout.this] + layout.children).enumerated()), id: \.offset) { _, spot in
                Circle().frame(width: spot.radius * 2 + 6, height: spot.radius * 2 + 6).position(spot.center).blendMode(.destinationOut)
            }
        }
        .compositingGroup()
        .accessibilityHidden(true)
    }

    private var beside: [(offset: Int, conversation: Conversation, at: CGPoint)] {
        zip(family.siblings, layout.siblings).enumerated().map { ($0.offset, $0.element.0, $0.element.1) }
    }

    private var dots: some View {
        ZStack {
            // The whole page takes the tap: the nearest dot within a finger's width answers, anywhere else closes the bubble.
            Color.clear
                .contentShape(Rectangle())
                .gesture(SpatialTapGesture().onEnded { tap in
                    let nearest = beside.min { distance($0.at, tap.location) < distance($1.at, tap.location) }
                    asked = nearest.flatMap { distance($0.at, tap.location) <= 26 ? $0.offset : nil }
                })
                .accessibilityHidden(true)
            ForEach(beside, id: \.conversation.id) { dot in
                let kind = dot.conversation.run?.kind
                Circle()
                    .fill(kind.map(Palette.run) ?? (asked == dot.offset ? Palette.primary : Palette.muted.opacity(0.55)))
                    .frame(width: 7, height: 7)
                    .background {
                        if let halo = kind.map(Palette.run) ?? (asked == dot.offset ? Palette.primary : nil) {
                            Circle().fill(halo.opacity(0.2)).frame(width: 15, height: 15)
                        }
                    }
                    .position(dot.at)
                    .allowsHitTesting(false)
                    .accessibilityElement()
                    .accessibilityLabel(spoken(dot.conversation))
                    .accessibilityAddTraits(.isButton)
                    .accessibilityAction { onPick(dot.conversation) }
                    .accessibilityIdentifier("familySibling-\(dot.conversation.id)")
            }
        }
    }

    private func distance(_ a: CGPoint, _ b: CGPoint) -> CGFloat { hypot(a.x - b.x, a.y - b.y) }

    /// Beside the dot, over whatever is there, with room for a finger.
    private func bubble(_ conversation: Conversation, at dot: CGPoint) -> some View {
        Button { onPick(conversation) } label: {
            HStack(spacing: 8) {
                Text(conversation.title).font(.footnote.weight(.medium)).lines(2).multilineTextAlignment(.leading)
                Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(Palette.muted)
            }
            .foregroundStyle(Palette.ink)
            .padding(.horizontal, 12)
            .frame(minHeight: 44)
            .background(Palette.canvas, in: RoundedRectangle(cornerRadius: 12))
            .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(Palette.hairlineStrong))
            .shadow(color: .black.opacity(0.1), radius: 10, y: 4)
        }
        .buttonStyle(.plain)
        .frame(maxWidth: min(230, layout.size.width - dot.x - 28), alignment: .leading)
        .frame(width: layout.size.width - dot.x - 28, height: layout.size.height, alignment: .leading)
        .offset(x: dot.x + 14, y: min(max(dot.y, 30), layout.size.height - 30) - layout.size.height / 2)
        .accessibilityIdentifier("familyBubble")
    }

    // MARK: Stars

    /// The face sits on its spot; the name hangs beside a sub-thread and below the other two, and moves nothing.
    @ViewBuilder private func star(_ conversation: Conversation?, name: String, below: ThreadRun.Kind? = nil,
                                   spot: FamilyMapLayout.Spot, from: CGFloat, action: (() -> Void)?) -> some View {
        let isThis = action == nil
        let beside = from > 0
        // The header already says what runs here, so the middle star keeps its one ring.
        let run = isThis ? nil : conversation?.run?.kind
        let face = Face(cat: conversation?.displayCat, radius: spot.radius, ring: isThis ? Palette.primary : run.map(Palette.run),
                        wide: isThis, below: below)
        let label = Text(name)
            .font(.footnote.weight(isThis ? .semibold : .regular))
            .foregroundStyle(Palette.ink)
            .lineLimit(beside ? 2 : 3)
            .multilineTextAlignment(beside ? .leading : .center)
            .frame(width: spot.labelWidth, alignment: beside ? .leading : .center)
            .fixedSize(horizontal: false, vertical: true)
        let content = Group {
            if beside {
                HStack(spacing: FamilyMapLayout.gap) {
                    face
                    label
                    if let conversation, conversation.unread > 0, run != .working {
                        Circle().fill(Palette.primary).frame(width: 6, height: 6)
                            .frame(width: 0).offset(x: -5)
                    }
                }
            } else {
                VStack(spacing: 8) {
                    face
                    label
                }
            }
        }
        let placed = Group {
            if let action {
                Button(action: action) { content.contentShape(Rectangle()) }.buttonStyle(.plain)
            } else {
                content.accessibilityElement(children: .combine).accessibilityAddTraits(.isSelected)
            }
        }
        placed
            .alignmentGuide(.leading) { d in beside ? spot.radius - spot.center.x : d.width / 2 - spot.center.x }
            .alignmentGuide(.top) { d in (beside ? d.height / 2 : spot.radius) - spot.center.y }
            .offset(x: arrived ? 0 : from)
            .opacity(arrived ? 1 : 0)
    }

    private struct Face: View {
        let cat: CatRef?
        let radius: CGFloat
        let ring: Color?
        let wide: Bool
        let below: ThreadRun.Kind?

        var body: some View {
            Group {
                if let cat { AvatarView(cat: cat, size: radius * 2, ring: false) } else { CatAvatarOrBlank(cat: nil, size: radius * 2) }
            }
            .mask {
                // The dot below sits in a notch cut out of the face.
                Rectangle()
                    .overlay(alignment: .bottomTrailing) {
                        if below != nil { Circle().frame(width: 12, height: 12).offset(x: 2, y: 2).blendMode(.destinationOut) }
                    }
                    .compositingGroup()
            }
            .background {
                if let ring {
                    let (gap, line): (CGFloat, CGFloat) = wide ? (3, 2) : (2, 1.5)
                    Circle().strokeBorder(ring, lineWidth: line).padding(-gap - line)
                        .shadow(color: ring.opacity(0.35), radius: wide ? 12 : 7)
                } else {
                    Circle().strokeBorder(Palette.hairlineStrong, lineWidth: 1).padding(-1)
                }
            }
            .overlay(alignment: .bottomTrailing) {
                if let below {
                    Circle().fill(Palette.run(below)).frame(width: 8, height: 8)
                }
            }
        }
    }
}

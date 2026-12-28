import CoreGraphics
import Foundation

/// A conversation and the ones around it, ready to draw: the one that opened it, up to six of its own sub-threads, and
/// the parent's others as dots. The same choices as the desktop's `use-family.ts`.
public struct Family: Hashable, Sendable {
    public struct Star: Hashable, Sendable, Identifiable {
        public var conversation: Conversation
        /// What the map writes: the title without the F number the whole family shares.
        public var name: String
        /// Something runs further down, below this conversation, while nothing runs in it.
        public var below: ThreadRun.Kind?
        public var id: String { conversation.id }
    }

    /// How many sub-threads the map names; the rest are in the list.
    public static let named = 6

    public var parent: Conversation?
    public var children: [Star]
    public var siblings: [Conversation]

    public init(of id: String, in list: ConversationList) {
        parent = list.parent
        siblings = list.siblings ?? []
        // A gateway that does not say who opened whom: all of them count as opened here.
        let own = list.conversations.filter { ($0.parentId ?? id) == id }
        let openedBy = Dictionary(list.conversations.map { ($0.id, $0.parentId) }, uniquingKeysWith: { first, _ in first })
        let ownIds = Set(own.map(\.id))
        var below: [String: ThreadRun.Kind] = [:]
        for running in list.conversations where !ownIds.contains(running.id) {
            guard let kind = running.run?.kind else { continue }
            var seen: Set<String> = [running.id]
            var at = running.parentId
            while let up = at, !ownIds.contains(up), seen.insert(up).inserted { at = openedBy[up] ?? nil }
            if let at, ownIds.contains(at) { below[at] = min(below[at] ?? kind, kind) }
        }
        let shared = Self.sharedFeatureNumber(own.map(\.title))
        // The list comes in the gateway's order; only what runs further down moves a sub-thread up.
        let order = own.enumerated().sorted { a, b in
            let (left, right) = (a.element.run?.kind ?? below[a.element.id], b.element.run?.kind ?? below[b.element.id])
            return left == right ? a.offset < b.offset : ThreadRun.Kind.rank(left) < ThreadRun.Kind.rank(right)
        }
        children = order.prefix(Self.named).map { _, child in
            Star(conversation: child, name: Self.shortened(child.title, dropping: shared),
                 below: child.run == nil ? below[child.id] : nil)
        }
    }

    /// The F number most of these titles open with. Said once by the whole family, it says nothing on each name.
    static func sharedFeatureNumber(_ titles: [String]) -> String? {
        let numbers = titles.compactMap { $0.prefixMatch(of: /F\d+/).map { String($0.output) } }
        let counts = Dictionary(numbers.map { ($0, 1) }, uniquingKeysWith: +)
        return counts.first { $0.value > 1 && $0.value * 2 > titles.count }?.key
    }

    static func shortened(_ title: String, dropping number: String?) -> String {
        guard let number, title.prefixMatch(of: /F\d+/).map({ String($0.output) }) == number else { return title }
        let rest = title.dropFirst(number.count).drop { " \u{3000}｜|·:：-—".contains($0) }
        return rest.isEmpty ? title : String(rest)
    }
}

extension ThreadRun.Kind: Comparable {
    /// In the order they are said; nothing running comes last.
    static func rank(_ kind: Self?) -> Int { kind.flatMap(allCases.firstIndex) ?? allCases.count }
    public static func < (a: Self, b: Self) -> Bool { rank(a) < rank(b) }
}

/// Where the family goes on a page this wide: the desktop's `family-map-layout.ts`, number for number.
public struct FamilyMapLayout: Hashable, Sendable {
    public struct Spot: Hashable, Sendable {
        public var center: CGPoint
        public var radius: CGFloat
        /// Room for the name: beside a sub-thread's face, under the parent's and this conversation's.
        public var labelWidth: CGFloat
    }

    private struct Scale {
        var parentX, selfX, selfR, parentR, childR, orbitX, selfLabel, parentLabel: CGFloat
        static let roomy = Scale(parentX: 74, selfX: 226, selfR: 36, parentR: 25, childR: 18, orbitX: 110, selfLabel: 138, parentLabel: 118)
        static let compact = Scale(parentX: 46, selfX: 150, selfR: 28, parentR: 20, childR: 15, orbitX: 78, selfLabel: 92, parentLabel: 84)
        static let tiny = Scale(parentX: 36, selfX: 106, selfR: 24, parentR: 18, childR: 15, orbitX: 64, selfLabel: 68, parentLabel: 60)
    }

    public static let gap: CGFloat = 10
    private static let edge: CGFloat = 16
    private static let row: CGFloat = 61

    public var size: CGSize
    public var parent: Spot?
    public var this: Spot
    public var children: [Spot]
    /// Places on the parent's orbit for its other sub-threads, nearest this conversation first.
    public var siblings: [CGPoint]
    /// The parent's orbit, through this conversation and the dots, broken where a name hangs over it.
    public var parentOrbit: [[CGPoint]]
    /// The points of this conversation's own orbit, top to bottom.
    public var childOrbit: [CGPoint]

    public init(maxWidth: CGFloat, hasParent: Bool, children count: Int) {
        let scale: Scale = maxWidth < 360 ? .tiny : maxWidth < 520 ? .compact : .roomy
        let edge = Self.edge
        let shown = min(count, Family.named)
        let height: CGFloat = shown > 4 ? 378 : shown > 2 ? 300 : 230
        let centreY = height / 2 - (shown > 0 ? 6 : 14)
        let selfX = hasParent ? scale.selfX : max(scale.selfR, scale.selfLabel / 2) + edge
        let full: CGFloat = shown > 0 ? 600 : scale.selfX + scale.selfLabel / 2 + edge + 28
        let width = min(maxWidth, full - (scale.selfX - selfX))
        let orbitY = height / 2 + 14
        let orbitAt = { (y: CGFloat) -> CGFloat in
            selfX + scale.orbitX * max(0, 1 - pow((y - centreY) / orbitY, 2)).squareRoot()
        }

        size = CGSize(width: width, height: height)
        this = Spot(center: CGPoint(x: selfX, y: centreY), radius: scale.selfR, labelWidth: scale.selfLabel)
        children = (0 ..< shown).map { index in
            let y = shown > 1 ? height / 2 + (CGFloat(index) - CGFloat(shown - 1) / 2) * Self.row : centreY
            let x = orbitAt(y)
            return Spot(center: CGPoint(x: x, y: y), radius: scale.childR,
                        labelWidth: min(236, width - x - scale.childR - Self.gap - edge))
        }
        childOrbit = shown > 0
            ? stride(from: centreY - orbitY + edge, through: centreY + orbitY - edge, by: 6).map { CGPoint(x: orbitAt($0), y: $0) }
            : []
        guard hasParent else {
            (parent, parentOrbit, siblings) = (nil, [], [])
            return
        }
        let orbit = scale.selfX - scale.parentX
        let above = Spot(center: CGPoint(x: scale.parentX, y: centreY), radius: scale.parentR, labelWidth: scale.parentLabel)
        parent = above
        parentOrbit = Self.orbit(around: above, through: this)
        // Clear of this conversation's face and of its name below: upwards first, then down.
        let angle = { (rise: CGFloat) in asin(min(1, rise / orbit)) }
        let steepest: CGFloat = 1.25, step = 17 / orbit, underName = scale.selfR + 72
        var angles = stride(from: angle(scale.selfR + 18), through: min(steepest, angle(centreY - edge)), by: step).map { -$0 }
        if underName < orbit {
            angles += Array(stride(from: angle(underName), through: min(steepest, angle(height - centreY - edge)), by: step))
        }
        siblings = angles.map { CGPoint(x: scale.parentX + cos($0) * orbit, y: centreY + sin($0) * orbit) }
    }

    private static func orbit(around parent: Spot, through this: Spot) -> [[CGPoint]] {
        let radius = this.center.x - parent.center.x
        let whole = (0 ... 120).map { step -> CGPoint in
            let angle = CGFloat(step) / 120 * 2 * .pi
            return CGPoint(x: parent.center.x + cos(angle) * radius, y: parent.center.y + sin(angle) * radius)
        }
        let names = [parent, this].map { spot -> CGRect in
            let half = spot.labelWidth / 2 + 4
            return CGRect(x: spot.center.x - half, y: spot.center.y + 1, width: half * 2, height: spot.radius + 62)
        }
        return whole.split { point in names.contains { $0.contains(point) } }.map(Array.init)
    }
}

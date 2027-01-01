import Foundation

/// The desktop's fold for a long message body (cat-cafe `packages/web/src/utils/textFold.ts` and
/// `components/CollapsibleMarkdown.tsx`): past 20 lines the body shows its first 320 points with a 36-point fade,
/// and 「展开（还有 N 行）」 under it.
public enum TextFold {
    /// More lines than this and the body folds.
    public static let threshold = 20
    /// How much of a folded body shows, in points (the desktop's 320 CSS pixels).
    public static let foldedHeight: Double = 320
    /// The fade at the bottom of a folded body (the desktop's 36 pixels).
    public static let fadeHeight: Double = 36

    /// The lines a folded body leaves out, for 「展开（还有 N 行）」; nil when the body shows whole.
    /// Lines are counted by line breaks, as the desktop does: trailing blank space does not make a body fold, but
    /// the count under a folded one is every line less 20.
    public static func hiddenLines(_ text: String) -> Int? {
        guard let last = text.lastIndex(where: { !$0.isWhitespace }) else { return nil }
        guard lines(text[...last]) > threshold else { return nil }
        return lines(text[...]) - threshold
    }

    /// Line breaks plus one. Counted on scalars: in a `String` a CRLF is one character, but it is one break.
    private static func lines(_ text: Substring) -> Int {
        text.unicodeScalars.reduce(1) { $1 == "\n" ? $0 + 1 : $0 }
    }
}

/// Where a long body stays on screen while it opens or closes under his finger (01-01: a tap on 「Show more」 sent the
/// list down into blank space). Positions are in points, measured from the top of the list's frame.
public enum FoldPlace {
    /// Where the body's top belongs after the change. Opening keeps it where it was, so the lines he was reading stay
    /// put and the rest comes in below them. Closing keeps it too, unless it was above the visible part of the list,
    /// where the folded body would be out of sight: then it comes to just inside the top.
    public static func top(was top: Double, opening: Bool, visibleTop: Double) -> Double {
        opening ? top : max(top, visibleTop + 8)
    }

    /// The scroll offset that puts a point of the content (`contentY`) at `screenY`, within what the list can reach.
    public static func offset(contentY: Double, at screenY: Double, insetTop: Double, insetBottom: Double,
                              contentHeight: Double, frameHeight: Double) -> Double {
        let lowest = -insetTop
        let highest = max(lowest, contentHeight + insetBottom - frameHeight)
        return min(max(contentY - screenY, lowest), highest)
    }
}

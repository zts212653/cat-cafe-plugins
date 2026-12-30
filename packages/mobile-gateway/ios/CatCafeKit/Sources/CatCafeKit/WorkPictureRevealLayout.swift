import Foundation

/// Scroll-view content insets computed for `WorkPictureViewer`.
public struct WorkPictureScrollInsets: Equatable, Sendable {
    public var top: Double
    public var left: Double
    public var bottom: Double
    public var right: Double

    public init(top: Double, left: Double, bottom: Double, right: Double) {
        self.top = top
        self.left = left
        self.bottom = bottom
        self.right = right
    }
}

/// Deterministic layout result for revealing a circled picture spot above the Note Paper (and keyboard).
public struct WorkPictureRevealResult: Equatable, Sendable {
    public var insets: WorkPictureScrollInsets
    /// Target `UIScrollView.contentOffset.x` when a reveal target is active under occlusion, else `nil`.
    public var targetOffsetX: Double?
    /// Target `UIScrollView.contentOffset.y` when a reveal target is active under occlusion, else `nil`.
    public var targetOffsetY: Double?
    /// Exposed vertical strip inside the canvas container above the Note Paper (`[visibleTop, visibleBottom]`).
    public var visibleTop: Double
    public var visibleBottom: Double

    public init(
        insets: WorkPictureScrollInsets,
        targetOffsetX: Double?,
        targetOffsetY: Double?,
        visibleTop: Double,
        visibleBottom: Double
    ) {
        self.insets = insets
        self.targetOffsetX = targetOffsetX
        self.targetOffsetY = targetOffsetY
        self.visibleTop = visibleTop
        self.visibleBottom = visibleBottom
    }

    /// Screen-space vertical span of a content-space vertical range `[contentMinY, contentMaxY]`
    /// inside the canvas container at the given `scrollPadding` and `offsetY`.
    public static func screenYRange(
        contentMinY: Double,
        contentMaxY: Double,
        scrollPadding: Double,
        offsetY: Double
    ) -> (minY: Double, maxY: Double) {
        (scrollPadding + contentMinY - offsetY, scrollPadding + contentMaxY - offsetY)
    }
}

/// Pure stateless math for computing `UIScrollView` insets and exact target `contentOffset` so the circled
/// picture region always lands strictly between the viewer top bar and the Note Paper (even when zoomed or
/// when the keyboard shrinks the viewport). Never adds/subtracts incremental deltas from an in-flight animation.
public enum WorkPictureRevealLayout {
    public static func compute(
        containerWidth: Double,
        containerHeight: Double,
        scrollPadding: Double = 10,
        contentWidth: Double,
        contentHeight: Double,
        snapshotWidth: Double,
        snapshotHeight: Double,
        paperOcclusion: Double,
        revealedRegion: WorkPictureRegion?,
        shouldRevealWhole: Bool,
        currentOffsetX: Double = 0,
        margin: Double = 10
    ) -> WorkPictureRevealResult {
        let safeContainerW = max(1, containerWidth)
        let safeContainerH = max(1, containerHeight)
        let scrollW = max(1, safeContainerW - 2 * scrollPadding)
        let scrollH = max(1, safeContainerH - 2 * scrollPadding)
        let occlusion = max(0, paperOcclusion)
        let insetX = max(0, (scrollW - contentWidth) / 2)

        guard occlusion > 0.5 else {
            let vertical = max(0, (scrollH - contentHeight) / 2)
            let effMargin = min(margin, safeContainerH * 0.12)
            return WorkPictureRevealResult(
                insets: WorkPictureScrollInsets(top: vertical, left: insetX, bottom: vertical, right: insetX),
                targetOffsetX: nil,
                targetOffsetY: nil,
                visibleTop: effMargin,
                visibleBottom: max(effMargin + 1, safeContainerH - effMargin)
            )
        }

        let exposedHeight = max(0, safeContainerH - occlusion)
        let effMargin = min(margin, exposedHeight * 0.12)
        let visibleTop = effMargin
        let visibleBottom = max(visibleTop + 1, exposedHeight - effMargin)
        let visibleHeight = visibleBottom - visibleTop

        // Bottom inset required so the bottom edge of the image (`cy = contentHeight`) can scroll up to `visibleBottom`.
        let requiredBottom = max(0, scrollH + scrollPadding - visibleBottom)
        let insetTop: Double
        let insetBottom: Double
        if contentHeight <= visibleHeight {
            let desiredTopInContainer = visibleTop + (visibleHeight - contentHeight) / 2
            insetTop = max(0, desiredTopInContainer - scrollPadding)
            insetBottom = max(requiredBottom, scrollH - contentHeight - insetTop)
        } else {
            insetTop = max(0, visibleTop - scrollPadding)
            insetBottom = requiredBottom
        }

        let insets = WorkPictureScrollInsets(top: insetTop, left: insetX, bottom: insetBottom, right: insetX)

        guard contentWidth > 1, contentHeight > 1, revealedRegion != nil || shouldRevealWhole else {
            return WorkPictureRevealResult(
                insets: insets,
                targetOffsetX: nil,
                targetOffsetY: nil,
                visibleTop: visibleTop,
                visibleBottom: visibleBottom
            )
        }

        let regMinX: Double
        let regMaxX: Double
        let regMinY: Double
        let regMaxY: Double
        if let reg = revealedRegion {
            let b = reg.boundingRect
            let sx = contentWidth / max(1, snapshotWidth)
            let sy = contentHeight / max(1, snapshotHeight)
            let x0 = max(0, min(contentWidth, b.x * sx))
            let y0 = max(0, min(contentHeight, b.y * sy))
            let rw = max(12, b.width * sx)
            let rh = max(12, b.height * sy)
            regMinX = x0
            regMaxX = min(contentWidth, x0 + rw)
            regMinY = y0
            regMaxY = min(contentHeight, y0 + rh)
        } else {
            regMinX = 0
            regMaxX = contentWidth
            regMinY = 0
            regMaxY = contentHeight
        }

        let regHeight = max(1, regMaxY - regMinY)
        let regWidth = max(1, regMaxX - regMinX)

        let idealY: Double
        if regHeight <= visibleHeight {
            let visibleCenterY = (visibleTop + visibleBottom) / 2
            let regCenterY = (regMinY + regMaxY) / 2
            idealY = scrollPadding + regCenterY - visibleCenterY
        } else {
            // When the circled region is taller than the exposed strip, align its top edge cleanly below the top bar.
            idealY = scrollPadding + regMinY - visibleTop
        }

        let minOffsetY = -insetTop
        let maxOffsetY = max(minOffsetY, contentHeight + insetBottom - scrollH)
        let targetY = min(maxOffsetY, max(minOffsetY, idealY))

        let minOffsetX = -insetX
        let maxOffsetX = max(minOffsetX, contentWidth + insetX - scrollW)
        let clampedCurX = min(maxOffsetX, max(minOffsetX, currentOffsetX))
        let visLeft = min(margin, safeContainerW * 0.12)
        let visRight = max(visLeft + 1, safeContainerW - visLeft)
        let visWidth = visRight - visLeft
        let curScreenMinX = scrollPadding + regMinX - clampedCurX
        let curScreenMaxX = scrollPadding + regMaxX - clampedCurX

        let targetX: Double
        if curScreenMinX >= visLeft && curScreenMaxX <= visRight {
            targetX = clampedCurX
        } else if regWidth <= visWidth {
            let idealX = scrollPadding + (regMinX + regMaxX) / 2 - (visLeft + visRight) / 2
            targetX = min(maxOffsetX, max(minOffsetX, idealX))
        } else {
            let idealX = scrollPadding + regMinX - visLeft
            targetX = min(maxOffsetX, max(minOffsetX, idealX))
        }

        return WorkPictureRevealResult(
            insets: insets,
            targetOffsetX: targetX,
            targetOffsetY: targetY,
            visibleTop: visibleTop,
            visibleBottom: visibleBottom
        )
    }

    /// Clamps an offset into the scroll view's valid range for the given insets and sizes.
    public static func clampedOffset(
        x: Double,
        y: Double,
        insets: WorkPictureScrollInsets,
        contentWidth: Double,
        contentHeight: Double,
        scrollWidth: Double,
        scrollHeight: Double
    ) -> (x: Double, y: Double) {
        let minX = -insets.left
        let maxX = max(minX, contentWidth + insets.right - scrollWidth)
        let minY = -insets.top
        let maxY = max(minY, contentHeight + insets.bottom - scrollHeight)
        return (min(maxX, max(minX, x)), min(maxY, max(minY, y)))
    }
}

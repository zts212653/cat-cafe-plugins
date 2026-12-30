import CatCafeKit
import SwiftUI
import UIKit

/// Picture markup tool active in the native Picture Viewer (`nil` = pan/zoom browse).
enum WorkPictureTool: String, Equatable {
    case select
    case brush
}

/// A picture opened from an HTML work (either freshly captured from WKWebView or loaded from a saved snapshot).
struct OpenedWorkPicture: Identifiable, Equatable {
    let id = UUID()
    var index: Int
    var name: String
    var tag: WorkPictureTag
    var fingerprint: String?
    var width: Int
    var height: Int
    var snapshotBase64: String?
    var snapshotSrc: String?
    var image: UIImage?
    var captureFailed: Bool
    /// When true (historical/changed picture opened from list/chat), viewing is read-only unless user switches version.
    var readOnly: Bool = false

    static func == (lhs: OpenedWorkPicture, rhs: OpenedWorkPicture) -> Bool {
        lhs.id == rhs.id
            && lhs.index == rhs.index
            && lhs.name == rhs.name
            && lhs.fingerprint == rhs.fingerprint
            && lhs.captureFailed == rhs.captureFailed
            && lhs.readOnly == rhs.readOnly
            && (lhs.image != nil) == (rhs.image != nil)
    }
}

/// Screen-space geometry for positioning non-scaling pin badges beside circled spots.
struct PicturePinPlacement: Identifiable, Equatable {
    let id: String
    let annotation: WorkAnnotation
    let isHeld: Bool
    let isSelected: Bool
    let origin: CGPoint
}

/// Native full-screen picture viewer (sits above the work's persistent bottom chat strip).
/// Warm paper chrome (`Palette.surface1` / `Palette.surface2`) matching the F342 prototype.
struct WorkPictureViewer: View {
    @Environment(AppModel.self) private var app

    let picture: OpenedWorkPicture
    let matchedAnnotations: [WorkAnnotation]
    let heldAnnotationIds: Set<String>
    let selectedAnnotationId: String?
    /// Active unsent draft region (box, brushed strokes, or whole-picture flag) drawn live on the picture.
    let draftRegion: WorkPictureRegion?
    let draftIsWhole: Bool
    /// Whether the floating Note Paper is open (hides the bottom tool pill and disables pull-to-dismiss).
    let isPaperOpen: Bool
    /// Exact bottom overlap of the open Note Paper over this canvas (already excluding `bottomChatBar` height).
    let paperOcclusionHeight: CGFloat
    /// Annotation id to zoom/focus when first opening from chat or All Comments.
    let initialFocusAnnotationId: String?

    @Binding var activeTool: WorkPictureTool?
    @Binding var hasShownTouchHint: Bool

    var onClose: () -> Void
    var onTapAnnotation: (WorkAnnotation) -> Void
    var onSelectWholePicture: () -> Void
    var onSelectRegion: (WorkPictureRegion) -> Void
    var onAddBrushStroke: ([[Double]]) -> Void
    var onDismissPaperForGesture: () -> Void

    @State private var loadedRemoteImage: UIImage?
    @State private var imageFrame: CGRect = .zero
    @State private var canvasSize: CGSize = .zero
    @State private var pullDragY: CGFloat = 0
    @State private var showHintPill = false
    @State private var hintTask: Task<Void, Never>?

    private var displayImage: UIImage? {
        picture.image ?? loadedRemoteImage
    }

    private var canAnnotate: Bool {
        !picture.captureFailed && !picture.readOnly && displayImage != nil && picture.snapshotBase64 != nil
    }

    private var revealedRegion: WorkPictureRegion? {
        if let draftRegion { return draftRegion }
        if let selectedAnnotationId,
           let match = matchedAnnotations.first(where: { $0.id == selectedAnnotationId }) {
            return match.picture?.region
        }
        return nil
    }

    private var shouldRevealWhole: Bool {
        if draftIsWhole { return true }
        if let selectedAnnotationId,
           let match = matchedAnnotations.first(where: { $0.id == selectedAnnotationId }) {
            return match.picture?.region == nil
        }
        return false
    }

    private var ownerInitial: String {
        let name = app.paired?.ownerName.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        return name.isEmpty ? "M" : String(name.prefix(1))
    }

    private var revealedScreenRect: CGRect? {
        guard imageFrame.width > 1, imageFrame.height > 1 else { return nil }
        if let reg = revealedRegion {
            let b = reg.boundingRect
            let sx = imageFrame.width / CGFloat(max(1, picture.width))
            let sy = imageFrame.height / CGFloat(max(1, picture.height))
            return CGRect(
                x: imageFrame.minX + CGFloat(b.x) * sx,
                y: imageFrame.minY + CGFloat(b.y) * sy,
                width: max(12, CGFloat(b.width) * sx),
                height: max(12, CGFloat(b.height) * sy)
            )
        }
        if shouldRevealWhole { return imageFrame }
        return nil
    }

    var body: some View {
        VStack(spacing: 0) {
            topBar
            ZStack {
                Palette.surface2
                if let img = displayImage {
                    PictureAnnotationCanvas(
                        image: img,
                        snapshotWidth: CGFloat(max(1, picture.width)),
                        snapshotHeight: CGFloat(max(1, picture.height)),
                        annotations: matchedAnnotations,
                        heldAnnotationIds: heldAnnotationIds,
                        selectedAnnotationId: selectedAnnotationId,
                        draftRegion: draftRegion,
                        draftIsWhole: draftIsWhole,
                        activeTool: canAnnotate ? activeTool : nil,
                        isPaperOpen: isPaperOpen,
                        paperOcclusionHeight: paperOcclusionHeight,
                        revealedRegion: revealedRegion,
                        shouldRevealWhole: shouldRevealWhole,
                        initialFocusAnnotationId: initialFocusAnnotationId,
                        onImageFrameChanged: { frame, bounds in
                            imageFrame = frame
                            canvasSize = bounds
                        },
                        onPullDismissChanged: { dy in pullDragY = dy },
                        onPullDismissEnded: { shouldClose in
                            if shouldClose {
                                pullDragY = 0
                                onClose()
                            } else {
                                withAnimation(.easeOut(duration: 0.2)) { pullDragY = 0 }
                            }
                        },
                        onSelectWhole: onSelectWholePicture,
                        onSelectRegion: onSelectRegion,
                        onAddBrushStroke: onAddBrushStroke,
                        onBeginInteractiveDraw: onDismissPaperForGesture
                    )
                    .offset(y: pullDragY)

                    if pullDragY == 0 {
                        pinOverlayLayer
                    }
                    if pullDragY == 0, let spot = revealedScreenRect {
                        Color.black.opacity(0.001)
                            .frame(width: spot.width, height: spot.height)
                            .position(x: spot.midX, y: spot.midY)
                            .allowsHitTesting(false)
                            .accessibilityElement(children: .ignore)
                            .accessibilityLabel(app.todo.t("workNotePaperCopy.note"))
                            .accessibilityIdentifier("workPictureRevealedRegion")
                    }
                } else if picture.captureFailed {
                    captureFailedPlaceholder
                } else {
                    ProgressView()
                }

                if picture.captureFailed && displayImage != nil {
                    VStack {
                        captureFailedBanner
                        Spacer()
                    }
                    .padding(.top, 10)
                    .padding(.horizontal, 14)
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .clipped()

            if canAnnotate && !isPaperOpen {
                toolBar
            }
        }
        .background(Palette.surface2)
        .task(id: picture.snapshotSrc) {
            guard picture.image == nil, let src = picture.snapshotSrc, !src.isEmpty else { return }
            if src.hasPrefix("https://"), let url = URL(string: src) {
                if let (data, _) = try? await URLSession.shared.data(from: url), let img = UIImage(data: data) {
                    loadedRemoteImage = img
                }
                return
            }
            if let img = await app.pictures.viewerImage(src) {
                loadedRemoteImage = img
            } else {
                await app.pictures.load(src)
                if case .loaded(let img)? = app.pictures.state(for: src) {
                    loadedRemoteImage = img
                }
            }
        }
        .onAppear {
            showTouchHintIfNeeded(for: activeTool)
        }
        .onChange(of: activeTool) { _, next in
            showTouchHintIfNeeded(for: next)
        }
        .onDisappear { hintTask?.cancel() }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("workPictureViewer")
    }

    private func showTouchHintIfNeeded(for tool: WorkPictureTool?) {
        guard tool != nil, !hasShownTouchHint else { return }
        hasShownTouchHint = true
        showHintPill = true
        hintTask?.cancel()
        hintTask = Task {
            try? await Task.sleep(for: .seconds(3.2))
            guard !Task.isCancelled else { return }
            withAnimation(.easeOut(duration: 0.2)) { showHintPill = false }
        }
    }

    // MARK: Top Bar

    private var topBar: some View {
        HStack(spacing: 10) {
            Button(action: onClose) {
                Image(systemName: "xmark")
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(Palette.ink)
                    .frame(width: 36, height: 36)
                    .background(Palette.canvas, in: Circle())
                    .overlay(Circle().strokeBorder(Palette.hairline))
            }
            .buttonStyle(.plain)
            .accessibilityLabel(app.todo.t("htmlWorkPictureCopy.closeEnlarge"))
            .accessibilityIdentifier("workPictureClose")

            Text(picture.name)
                .font(.subheadline.weight(.medium))
                .foregroundStyle(Palette.muted)
                .lineLimit(1)
                .frame(maxWidth: .infinity)

            Color.clear.frame(width: 36, height: 36)
        }
        .barTextSize()
        .padding(.horizontal, 14)
        .padding(.vertical, 8)
        .background(Palette.surface1)
        .overlay(alignment: .bottom) { Rectangle().fill(Palette.hairline).frame(height: 1) }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("workPictureTopBar")
    }

    // MARK: Tool Bar

    private var toolBar: some View {
        ZStack(alignment: .top) {
            HStack(spacing: 2) {
                toolButton(.select, symbol: "rectangle", title: app.todo.t("htmlWorkPictureCopy.select"), id: "workPictureToolSelect")
                toolButton(.brush, symbol: "paintbrush.pointed", title: app.todo.t("htmlWorkPictureCopy.brush"), id: "workPictureToolBrush")
            }
            .padding(3)
            .background(Palette.canvas, in: Capsule())
            .overlay(Capsule().strokeBorder(Palette.hairlineStrong, lineWidth: 1))
            .padding(.top, 8)
            .padding(.bottom, 10)
            .accessibilityElement(children: .contain)
            .accessibilityLabel(app.todo.t("htmlWorkPictureCopy.toolbarLabel"))

            if showHintPill {
                Text(app.todo.mobileText("mobile.picture.touchHint"))
                    .font(.footnote)
                    .foregroundStyle(.white)
                    .padding(.horizontal, 13)
                    .padding(.vertical, 5)
                    .background(Color.black.opacity(0.82), in: Capsule())
                    .offset(y: -36)
                    .transition(.opacity)
                    .allowsHitTesting(false)
                    .accessibilityIdentifier("workPictureTouchHint")
            }
        }
        .barTextSize()
        .frame(maxWidth: .infinity)
        .background(Palette.surface2)
    }

    private func toolButton(_ tool: WorkPictureTool, symbol: String, title: String, id: String) -> some View {
        let active = activeTool == tool
        return Button {
            activeTool = active ? nil : tool
        } label: {
            HStack(spacing: 6) {
                Image(systemName: symbol)
                    .font(.subheadline.weight(.medium))
                Text(title)
                    .font(.subheadline.weight(.medium))
            }
            .foregroundStyle(active ? Color.white : Palette.muted)
            .padding(.horizontal, 18)
            .frame(height: 42)
            .background(active ? Palette.primary : Color.clear, in: Capsule())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(active ? .isSelected : [])
        .accessibilityIdentifier(id)
    }

    // MARK: Non-Scaling Numbered Pins Layer

    private var pinOverlayLayer: some View {
        let placements = Self.computePinPlacements(
            annotations: matchedAnnotations,
            heldIds: heldAnnotationIds,
            selectedId: selectedAnnotationId,
            imageFrame: imageFrame,
            canvasSize: canvasSize,
            visibleBottom: max(40, canvasSize.height - paperOcclusionHeight),
            snapshotWidth: CGFloat(max(1, picture.width)),
            snapshotHeight: CGFloat(max(1, picture.height))
        )
        return ZStack(alignment: .topLeading) {
            ForEach(placements) { item in
                let cat = item.annotation.authorKind == .cat
                    ? item.annotation.authorCatId.map { id in
                        CatRef(id: id, name: item.annotation.authorName, avatarUrl: "/v1/avatars/\(id)")
                    }
                    : nil
                Button {
                    onTapAnnotation(item.annotation)
                } label: {
                    WorkNotePinBadge(
                        number: item.annotation.index,
                        cat: cat,
                        ownerInitial: ownerInitial,
                        isHeld: item.isHeld,
                        isSelected: item.isSelected,
                        isResolved: item.annotation.resolved
                    )
                }
                .buttonStyle(.plain)
                .position(x: item.origin.x + 22, y: item.origin.y + 12)
                .accessibilityLabel(app.todo.t("workNotePaperCopy.place", args: [.int(item.annotation.index)]))
                .accessibilityIdentifier("workPicturePin-\(item.annotation.index)")
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }

    /// Places each comment badge beside its circle without overlapping the circled text, other rings, or other pins
    /// (matches `app.src.html` 6-candidate placement heuristic).
    static func computePinPlacements(
        annotations: [WorkAnnotation],
        heldIds: Set<String>,
        selectedId: String?,
        imageFrame: CGRect,
        canvasSize: CGSize,
        visibleBottom: CGFloat? = nil,
        snapshotWidth: CGFloat,
        snapshotHeight: CGFloat
    ) -> [PicturePinPlacement] {
        guard imageFrame.width > 1, imageFrame.height > 1, canvasSize.width > 1, canvasSize.height > 1 else {
            return []
        }
        let maxVisibleY = min(canvasSize.height, max(40, visibleBottom ?? canvasSize.height))
        let sx = imageFrame.width / max(1, snapshotWidth)
        let sy = imageFrame.height / max(1, snapshotHeight)
        let pinW: CGFloat = 44
        let pinH: CGFloat = 24

        func screenRect(for ann: WorkAnnotation) -> (rect: CGRect, whole: Bool) {
            guard let reg = ann.picture?.region else {
                return (imageFrame, true)
            }
            let b = reg.boundingRect
            let r = CGRect(
                x: imageFrame.minX + CGFloat(b.x) * sx,
                y: imageFrame.minY + CGFloat(b.y) * sy,
                width: max(8, CGFloat(b.width) * sx),
                height: max(8, CGFloat(b.height) * sy)
            )
            return (r, false)
        }

        let boxes: [(id: String, rect: CGRect, whole: Bool)] = annotations.map { ann in
            let s = screenRect(for: ann)
            return (ann.id, s.rect, s.whole)
        }
        let nonWholeBoxes = boxes.filter { !$0.whole }

        var usedPins: [CGRect] = []
        var out: [PicturePinPlacement] = []

        for (idx, ann) in annotations.enumerated() {
            let entry = boxes[idx]
            let b = entry.rect
            let midY = b.minY + min(b.height / 2 - pinH / 2, 6)
            let candidates: [CGPoint] = entry.whole
                ? [CGPoint(x: b.maxX - pinW - 6, y: b.minY + 6)]
                : [
                    CGPoint(x: b.maxX + 5, y: midY),
                    CGPoint(x: b.minX - pinW - 5, y: midY),
                    CGPoint(x: b.maxX - pinW, y: b.minY - pinH - 4),
                    CGPoint(x: b.maxX - pinW, y: b.maxY + 5),
                    CGPoint(x: b.minX, y: b.minY - pinH - 4),
                    CGPoint(x: b.minX, y: b.maxY + 5),
                ]

            func fits(_ pt: CGPoint) -> Bool {
                let candidate = CGRect(x: pt.x, y: pt.y, width: pinW, height: pinH)
                guard candidate.minX > 2, candidate.maxX < canvasSize.width - 2,
                      candidate.minY > 2, candidate.maxY < maxVisibleY - 2 else { return false }
                if usedPins.contains(where: { $0.intersects(candidate) }) { return false }
                if nonWholeBoxes.contains(where: { $0.id != ann.id && $0.rect.intersects(candidate) }) { return false }
                return true
            }

            let chosen = candidates.first(where: fits) ?? CGPoint(
                x: min(max(4, candidates[0].x), max(4, canvasSize.width - pinW - 4)),
                y: min(max(4, candidates[0].y), max(4, maxVisibleY - pinH - 4))
            )
            usedPins.append(CGRect(x: chosen.x, y: chosen.y, width: pinW, height: pinH))
            out.append(PicturePinPlacement(
                id: ann.id,
                annotation: ann,
                isHeld: heldIds.contains(ann.id),
                isSelected: selectedId == ann.id,
                origin: chosen
            ))
        }
        return out
    }

    // MARK: Capture-Failed UI

    private var captureFailedBanner: some View {
        HStack(spacing: 8) {
            Image(systemName: "info.circle")
                .font(.footnote.weight(.semibold))
                .foregroundStyle(Palette.warningText)
            Text(app.todo.t("htmlWorkPictureCopy.captureFailed"))
                .font(.footnote)
                .foregroundStyle(Palette.ink)
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 8)
        .background(Palette.canvas, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(Palette.warningBorder))
        .accessibilityIdentifier("workPictureCaptureFailed")
    }

    private var captureFailedPlaceholder: some View {
        VStack(spacing: 10) {
            Image(systemName: "photo.badge.exclamationmark")
                .font(.title)
                .foregroundStyle(Palette.warning)
            Text(app.todo.t("htmlWorkPictureCopy.captureFailed"))
                .font(.subheadline)
                .foregroundStyle(Palette.muted)
                .multilineTextAlignment(.center)
                .padding(.horizontal, 28)
        }
        .accessibilityIdentifier("workPictureCaptureFailed")
    }
}

// MARK: - UIKit Zoomable Canvas + 1-Finger Draw / 2-Finger Zoom Arbitration + Non-Scaling Shape Overlay

private struct PictureAnnotationCanvas: UIViewRepresentable {
    let image: UIImage
    let snapshotWidth: CGFloat
    let snapshotHeight: CGFloat
    let annotations: [WorkAnnotation]
    let heldAnnotationIds: Set<String>
    let selectedAnnotationId: String?
    let draftRegion: WorkPictureRegion?
    let draftIsWhole: Bool
    let activeTool: WorkPictureTool?
    let isPaperOpen: Bool
    let paperOcclusionHeight: CGFloat
    let revealedRegion: WorkPictureRegion?
    let shouldRevealWhole: Bool
    let initialFocusAnnotationId: String?

    var onImageFrameChanged: (CGRect, CGSize) -> Void
    var onPullDismissChanged: (CGFloat) -> Void
    var onPullDismissEnded: (Bool) -> Void
    var onSelectWhole: () -> Void
    var onSelectRegion: (WorkPictureRegion) -> Void
    var onAddBrushStroke: ([[Double]]) -> Void
    var onBeginInteractiveDraw: () -> Void

    func makeCoordinator() -> Coordinator { Coordinator(self) }

    func makeUIView(context: Context) -> CanvasContainerView {
        let container = CanvasContainerView()
        let c = context.coordinator
        c.container = container

        let scroll = container.scrollView
        scroll.delegate = c
        scroll.minimumZoomScale = 1
        scroll.maximumZoomScale = 5
        scroll.showsHorizontalScrollIndicator = false
        scroll.showsVerticalScrollIndicator = false
        scroll.contentInsetAdjustmentBehavior = .never
        scroll.decelerationRate = .fast
        scroll.backgroundColor = .clear
        scroll.imageView.image = image
        scroll.imageView.layer.shadowColor = UIColor.black.cgColor
        scroll.imageView.layer.shadowOpacity = 0.10
        scroll.imageView.layer.shadowRadius = 8
        scroll.imageView.layer.shadowOffset = CGSize(width: 0, height: 1)

        let doubleTap = UITapGestureRecognizer(target: c, action: #selector(Coordinator.handleDoubleTap(_:)))
        doubleTap.numberOfTapsRequired = 2
        scroll.addGestureRecognizer(doubleTap)
        c.doubleTapRecognizer = doubleTap

        let pull = UIPanGestureRecognizer(target: c, action: #selector(Coordinator.handlePull(_:)))
        pull.delegate = c
        scroll.addGestureRecognizer(pull)
        c.pullRecognizer = pull

        let draw = SingleFingerDrawRecognizer(target: c, action: #selector(Coordinator.handleDraw(_:)))
        draw.delegate = c
        draw.cancelsTouchesInView = false
        container.addGestureRecognizer(draw)
        c.drawRecognizer = draw

        container.onLayout = { [weak c] sizeChanged in
            guard let c else { return }
            c.applyInitialFocusIfNeeded()
            if sizeChanged && (c.parent.paperOcclusionHeight > 0 || c.parent.isPaperOpen) {
                c.adjustForPaperOcclusion(animated: false)
            } else {
                c.syncOverlayAndReportFrame()
            }
        }
        c.applyToolState()
        return container
    }

    func updateUIView(_ container: CanvasContainerView, context: Context) {
        let c = context.coordinator
        let prevPaperOpen = c.parent.isPaperOpen
        let prevOcclusion = c.parent.paperOcclusionHeight
        let prevRevealed = c.parent.revealedRegion
        let prevRevealWhole = c.parent.shouldRevealWhole
        c.parent = self

        if container.scrollView.imageView.image !== image {
            container.scrollView.imageView.image = image
            container.scrollView.refit()
        }
        c.applyToolState()

        if prevPaperOpen != isPaperOpen
            || abs(prevOcclusion - paperOcclusionHeight) > 0.5
            || prevRevealed != revealedRegion
            || prevRevealWhole != shouldRevealWhole {
            c.adjustForPaperOcclusion(animated: true)
        } else {
            c.syncOverlayAndReportFrame()
        }
    }

    /// Dedicated scroll view for the Picture Viewer: computes insets against the exposed strip above the Note Paper
    /// and never resets user zoom when the keyboard temporarily shrinks viewport height.
    final class PictureCanvasScrollView: UIScrollView {
        let imageView = UIImageView()
        var paperOcclusion: CGFloat = 0
        var containerSize: CGSize = .zero
        private var fittedWidth: CGFloat = 0
        private var hasFitted = false

        override func layoutSubviews() {
            super.layoutSubviews()
            if !hasFitted || (bounds.width > 1 && abs(bounds.width - fittedWidth) > 1) {
                refit()
            } else {
                centre()
            }
        }

        func refit() {
            guard let image = imageView.image, bounds.width > 0, bounds.height > 0,
                  image.size.width > 0, image.size.height > 0 else { return }
            fittedWidth = bounds.width
            hasFitted = true
            zoomScale = 1
            let scale = min(bounds.width / image.size.width, bounds.height / image.size.height)
            let size = CGSize(width: image.size.width * scale, height: image.size.height * scale)
            imageView.frame = CGRect(origin: .zero, size: size)
            contentSize = size
            centre()
        }

        func centre() {
            let cw = containerSize.width > 1 ? containerSize.width : bounds.width + 20
            let ch = containerSize.height > 1 ? containerSize.height : bounds.height + 20
            let layout = WorkPictureRevealLayout.compute(
                containerWidth: Double(cw),
                containerHeight: Double(ch),
                scrollPadding: 10,
                contentWidth: Double(contentSize.width),
                contentHeight: Double(contentSize.height),
                snapshotWidth: max(1, Double(imageView.bounds.width)),
                snapshotHeight: max(1, Double(imageView.bounds.height)),
                paperOcclusion: Double(paperOcclusion),
                revealedRegion: nil,
                shouldRevealWhole: false
            )
            let target = UIEdgeInsets(
                top: CGFloat(layout.insets.top),
                left: CGFloat(layout.insets.left),
                bottom: CGFloat(layout.insets.bottom),
                right: CGFloat(layout.insets.right)
            )
            if abs(contentInset.top - target.top) > 0.5
                || abs(contentInset.left - target.left) > 0.5
                || abs(contentInset.bottom - target.bottom) > 0.5
                || abs(contentInset.right - target.right) > 0.5 {
                contentInset = target
            }
        }
    }

    final class CanvasContainerView: UIView {
        let scrollView = PictureCanvasScrollView()
        let overlayView = MarksOverlayView()
        var onLayout: ((Bool) -> Void)?

        override init(frame: CGRect) {
            super.init(frame: frame)
            backgroundColor = .clear
            scrollView.addSubview(scrollView.imageView)
            addSubview(scrollView)
            overlayView.isUserInteractionEnabled = false
            overlayView.backgroundColor = .clear
            addSubview(overlayView)
        }

        required init?(coder: NSCoder) { fatalError() }

        override func layoutSubviews() {
            super.layoutSubviews()
            let inset = CGRect(x: 10, y: 10, width: max(1, bounds.width - 20), height: max(1, bounds.height - 20))
            let sizeChanged = abs(scrollView.containerSize.width - bounds.width) > 0.5
                || abs(scrollView.containerSize.height - bounds.height) > 0.5
            scrollView.containerSize = bounds.size
            if scrollView.frame != inset {
                scrollView.frame = inset
            }
            scrollView.layoutIfNeeded()
            overlayView.frame = bounds
            onLayout?(sizeChanged)
        }
    }

    /// Screen-space vector overlay: draws constant-width rings & brushed ink strokes so zooming never thickens lines.
    final class MarksOverlayView: UIView {
        struct RingItem {
            let rect: CGRect
            let isHeld: Bool
            let isMuted: Bool
            let isPoint: Bool
        }

        var rings: [RingItem] = []
        var inkPaths: [(strokes: [[CGPoint]], isMuted: Bool)] = []
        var ghostRect: CGRect?
        var ghostStroke: [CGPoint]?

        override func draw(_ rect: CGRect) {
            guard let ctx = UIGraphicsGetCurrentContext() else { return }
            let accent = UIColor(Palette.primary)

            for item in rings {
                drawRing(ctx: ctx, rect: item.rect, accent: accent, isHeld: item.isHeld, isMuted: item.isMuted, isPoint: item.isPoint)
            }
            for item in inkPaths {
                drawInk(ctx: ctx, strokes: item.strokes, accent: accent, isMuted: item.isMuted)
            }
            if let ghostRect {
                drawRing(ctx: ctx, rect: ghostRect, accent: accent, isHeld: false, isMuted: false, isPoint: false)
            }
            if let ghostStroke, ghostStroke.count >= 2 {
                drawInk(ctx: ctx, strokes: [ghostStroke], accent: accent, isMuted: false)
            }
        }

        private func drawRing(ctx: CGContext, rect: CGRect, accent: UIColor, isHeld: Bool, isMuted: Bool, isPoint: Bool) {
            ctx.saveGState()
            if isMuted { ctx.setAlpha(0.48) }
            let radius: CGFloat = isPoint ? min(rect.width, rect.height) / 2 : 6
            let outerPath = UIBezierPath(roundedRect: rect.insetBy(dx: -1.5, dy: -1.5), cornerRadius: radius + 1.5)
            ctx.addPath(outerPath.cgPath)
            ctx.setStrokeColor(UIColor.white.withAlphaComponent(0.92).cgColor)
            ctx.setLineWidth(3.5)
            ctx.strokePath()

            let mainPath = UIBezierPath(roundedRect: rect, cornerRadius: radius)
            ctx.addPath(mainPath.cgPath)
            ctx.setStrokeColor(accent.cgColor)
            ctx.setLineWidth(2.0)
            if isHeld {
                ctx.setLineDash(phase: 0, lengths: [5, 4])
            }
            ctx.strokePath()
            ctx.restoreGState()
        }

        private func drawInk(ctx: CGContext, strokes: [[CGPoint]], accent: UIColor, isMuted: Bool) {
            ctx.saveGState()
            if isMuted { ctx.setAlpha(0.48) }
            ctx.setLineCap(.round)
            ctx.setLineJoin(.round)

            let cgPath = CGMutablePath()
            for stroke in strokes where stroke.count >= 2 {
                cgPath.move(to: stroke[0])
                for pt in stroke.dropFirst() {
                    cgPath.addLine(to: pt)
                }
            }
            ctx.addPath(cgPath)
            ctx.setStrokeColor(UIColor.white.withAlphaComponent(0.92).cgColor)
            ctx.setLineWidth(6.5)
            ctx.strokePath()

            ctx.addPath(cgPath)
            ctx.setStrokeColor(accent.cgColor)
            ctx.setLineWidth(3.6)
            ctx.strokePath()
            ctx.restoreGState()
        }
    }

    /// Strict 1-finger gesture recognizer: cancels immediately if a 2nd finger touches down so pinch/two-finger pan always wins cleanly.
    final class SingleFingerDrawRecognizer: UIGestureRecognizer {
        private var trackedTouch: UITouch?
        private(set) var startLocation: CGPoint = .zero
        private(set) var currentLocation: CGPoint = .zero
        private(set) var trail: [CGPoint] = []
        private(set) var moved = false

        override func reset() {
            super.reset()
            trackedTouch = nil
            trail = []
            moved = false
        }

        override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent) {
            let activeCount = event.allTouches?.filter { $0.phase != .ended && $0.phase != .cancelled }.count ?? touches.count
            if activeCount >= 2 || trackedTouch != nil {
                trackedTouch = nil
                trail = []
                state = (state == .began || state == .changed) ? .cancelled : .failed
                return
            }
            guard let touch = touches.first, let view else {
                state = .failed
                return
            }
            let pt = touch.location(in: view)
            trackedTouch = touch
            startLocation = pt
            currentLocation = pt
            trail = [pt]
            moved = false
            state = .began
        }

        override func touchesMoved(_ touches: Set<UITouch>, with event: UIEvent) {
            let activeCount = event.allTouches?.filter { $0.phase != .ended && $0.phase != .cancelled }.count ?? touches.count
            if activeCount >= 2 {
                trackedTouch = nil
                trail = []
                state = .cancelled
                return
            }
            guard let trackedTouch, touches.contains(trackedTouch), let view else { return }
            let pt = trackedTouch.location(in: view)
            currentLocation = pt
            if !moved && hypot(pt.x - startLocation.x, pt.y - startLocation.y) >= 6 {
                moved = true
            }
            if moved {
                trail.append(pt)
            }
            state = .changed
        }

        override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent) {
            guard let trackedTouch, touches.contains(trackedTouch), let view else { return }
            currentLocation = trackedTouch.location(in: view)
            self.trackedTouch = nil
            state = .ended
        }

        override func touchesCancelled(_ touches: Set<UITouch>, with event: UIEvent) {
            trackedTouch = nil
            trail = []
            state = .cancelled
        }
    }

    final class Coordinator: NSObject, UIScrollViewDelegate, UIGestureRecognizerDelegate {
        var parent: PictureAnnotationCanvas
        weak var container: CanvasContainerView?
        weak var doubleTapRecognizer: UITapGestureRecognizer?
        weak var pullRecognizer: UIPanGestureRecognizer?
        weak var drawRecognizer: SingleFingerDrawRecognizer?

        private var didApplyInitialFocus = false
        private var didNotifyDrawStart = false
        private var lastReportedImageFrame: CGRect = .zero
        private var lastReportedBounds: CGSize = .zero

        init(_ parent: PictureAnnotationCanvas) {
            self.parent = parent
            super.init()
            NotificationCenter.default.addObserver(
                self,
                selector: #selector(handleKeyboardFrameSettled(_:)),
                name: UIResponder.keyboardDidShowNotification,
                object: nil
            )
            NotificationCenter.default.addObserver(
                self,
                selector: #selector(handleKeyboardFrameSettled(_:)),
                name: UIResponder.keyboardDidChangeFrameNotification,
                object: nil
            )
            NotificationCenter.default.addObserver(
                self,
                selector: #selector(handleKeyboardFrameSettled(_:)),
                name: UIResponder.keyboardDidHideNotification,
                object: nil
            )
        }

        deinit {
            NotificationCenter.default.removeObserver(self)
        }

        @objc private func handleKeyboardFrameSettled(_ notification: Notification) {
            Task { @MainActor [weak self] in
                guard let self, let container = self.container else { return }
                let scroll = container.scrollView
                guard self.parent.paperOcclusionHeight > 0,
                      !scroll.isTracking, !scroll.isDragging, !scroll.isZooming else { return }
                self.adjustForPaperOcclusion(animated: false)
            }
        }

        func applyToolState() {
            guard let container else { return }
            let hasTool = parent.activeTool != nil
            // Critical touch arbitration: 1 finger draws when a tool is active, 2 fingers ALWAYS zoom & pan!
            container.scrollView.panGestureRecognizer.minimumNumberOfTouches = hasTool ? 2 : 1
            drawRecognizer?.isEnabled = hasTool
            doubleTapRecognizer?.isEnabled = !hasTool
            pullRecognizer?.isEnabled = !hasTool && !parent.isPaperOpen
        }

        func viewForZooming(in scrollView: UIScrollView) -> UIView? {
            (scrollView as? PictureCanvasScrollView)?.imageView
        }

        func scrollViewWillBeginZooming(_ scrollView: UIScrollView, with view: UIView?) {
            clearGhost()
        }

        func scrollViewDidZoom(_ scrollView: UIScrollView) {
            (scrollView as? PictureCanvasScrollView)?.centre()
            syncOverlayAndReportFrame()
        }

        func scrollViewDidScroll(_ scrollView: UIScrollView) {
            syncOverlayAndReportFrame()
        }

        func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer) -> Bool {
            if gestureRecognizer === drawRecognizer {
                guard let scroll = container?.scrollView else { return false }
                return other === scroll.pinchGestureRecognizer || other === scroll.panGestureRecognizer
            }
            return false
        }

        func gestureRecognizerShouldBegin(_ gestureRecognizer: UIGestureRecognizer) -> Bool {
            if gestureRecognizer === pullRecognizer, let pan = gestureRecognizer as? UIPanGestureRecognizer,
               let scroll = container?.scrollView {
                guard scroll.zoomScale <= scroll.minimumZoomScale + 0.01, !parent.isPaperOpen else { return false }
                let v = pan.velocity(in: scroll)
                return v.y > 0 && abs(v.y) > abs(v.x)
            }
            return true
        }

        @objc func handleDoubleTap(_ gesture: UITapGestureRecognizer) {
            guard let scroll = container?.scrollView, parent.activeTool == nil else { return }
            if scroll.zoomScale > scroll.minimumZoomScale + 0.01 {
                scroll.setZoomScale(scroll.minimumZoomScale, animated: true)
            } else {
                let pt = gesture.location(in: scroll.imageView)
                let scale: CGFloat = 2.8
                let size = CGSize(width: scroll.bounds.width / scale, height: scroll.bounds.height / scale)
                scroll.zoom(to: CGRect(x: pt.x - size.width / 2, y: pt.y - size.height / 2, width: size.width, height: size.height), animated: true)
            }
        }

        @objc func handlePull(_ pan: UIPanGestureRecognizer) {
            guard let scroll = container?.scrollView else { return }
            let dy = max(0, pan.translation(in: scroll).y)
            switch pan.state {
            case .changed:
                parent.onPullDismissChanged(dy)
            case .ended, .cancelled, .failed:
                let shouldClose = pan.state == .ended && (dy > 90 || pan.velocity(in: scroll).y > 700)
                parent.onPullDismissEnded(shouldClose)
            default:
                break
            }
        }

        private func clearGhost() {
            guard let overlay = container?.overlayView else { return }
            if overlay.ghostRect != nil || overlay.ghostStroke != nil {
                overlay.ghostRect = nil
                overlay.ghostStroke = nil
                overlay.setNeedsDisplay()
            }
        }

        @objc func handleDraw(_ gesture: SingleFingerDrawRecognizer) {
            guard let container, let tool = parent.activeTool else {
                clearGhost()
                return
            }
            let scroll = container.scrollView
            if scroll.isZooming || scroll.pinchGestureRecognizer?.state == .began || scroll.pinchGestureRecognizer?.state == .changed {
                clearGhost()
                return
            }
            let imgFrame = currentImageFrame()
            guard imgFrame.width > 1, imgFrame.height > 1 else {
                clearGhost()
                return
            }

            func toSnapshotPoint(_ pt: CGPoint) -> [Double] {
                let nx = min(1, max(0, (pt.x - imgFrame.minX) / imgFrame.width))
                let ny = min(1, max(0, (pt.y - imgFrame.minY) / imgFrame.height))
                return [Double(nx * parent.snapshotWidth), Double(ny * parent.snapshotHeight)]
            }

            let tapBounds = imgFrame.insetBy(dx: -14, dy: -14)
            let dragBounds = imgFrame.insetBy(dx: -36, dy: -36)

            switch gesture.state {
            case .began:
                didNotifyDrawStart = false
                if !dragBounds.contains(gesture.startLocation) {
                    clearGhost()
                    return
                }
            case .changed:
                guard dragBounds.contains(gesture.startLocation) else { return }
                // Wait until a single finger genuinely drags (never on touch-down or a 2-finger pinch start) before dismissing an open paper.
                if gesture.moved && !didNotifyDrawStart {
                    didNotifyDrawStart = true
                    parent.onBeginInteractiveDraw()
                }
                if tool == .brush {
                    container.overlayView.ghostRect = nil
                    container.overlayView.ghostStroke = gesture.trail
                } else if gesture.moved {
                    let a = gesture.startLocation
                    let b = gesture.currentLocation
                    let r = CGRect(x: min(a.x, b.x), y: min(a.y, b.y), width: abs(b.x - a.x), height: abs(b.y - a.y))
                        .intersection(imgFrame)
                    container.overlayView.ghostStroke = nil
                    container.overlayView.ghostRect = r.isNull ? nil : r
                }
                container.overlayView.setNeedsDisplay()
            case .ended:
                didNotifyDrawStart = false
                clearGhost()
                guard dragBounds.contains(gesture.startLocation) else { return }
                if tool == .select {
                    if !gesture.moved {
                        guard tapBounds.contains(gesture.startLocation) else { return }
                        parent.onSelectWhole()
                        return
                    }
                    let a = gesture.startLocation
                    let b = gesture.currentLocation
                    let screenRect = CGRect(x: min(a.x, b.x), y: min(a.y, b.y), width: abs(b.x - a.x), height: abs(b.y - a.y))
                        .intersection(imgFrame)
                    guard !screenRect.isNull, screenRect.width > 12, screenRect.height > 8 else { return }
                    let tl = toSnapshotPoint(CGPoint(x: screenRect.minX, y: screenRect.minY))
                    let br = toSnapshotPoint(CGPoint(x: screenRect.maxX, y: screenRect.maxY))
                    let region = WorkPictureRegion.imageRegion(
                        x: tl[0].rounded(),
                        y: tl[1].rounded(),
                        width: max(1, (br[0] - tl[0]).rounded()),
                        height: max(1, (br[1] - tl[1]).rounded()),
                        ink: nil
                    )
                    parent.onSelectRegion(region)
                } else {
                    guard gesture.moved, gesture.trail.count >= 2 else { return }
                    let pts = gesture.trail.map(toSnapshotPoint)
                    parent.onAddBrushStroke(pts)
                }
            case .cancelled, .failed:
                didNotifyDrawStart = false
                clearGhost()
            default:
                break
            }
        }

        private func currentImageFrame() -> CGRect {
            guard let container else { return .zero }
            return container.scrollView.convert(container.scrollView.imageView.frame, to: container)
        }

        func syncOverlayAndReportFrame() {
            guard let container else { return }
            let imgFrame = currentImageFrame()
            let overlay = container.overlayView
            let sx = imgFrame.width / max(1, parent.snapshotWidth)
            let sy = imgFrame.height / max(1, parent.snapshotHeight)

            func mapPoint(_ pt: [Double]) -> CGPoint {
                CGPoint(x: imgFrame.minX + CGFloat(pt[0]) * sx, y: imgFrame.minY + CGFloat(pt[1]) * sy)
            }

            func mapRect(_ b: (x: Double, y: Double, width: Double, height: Double)) -> CGRect {
                CGRect(
                    x: imgFrame.minX + CGFloat(b.x) * sx,
                    y: imgFrame.minY + CGFloat(b.y) * sy,
                    width: max(8, CGFloat(b.width) * sx),
                    height: max(8, CGFloat(b.height) * sy)
                )
            }

            var rings: [MarksOverlayView.RingItem] = []
            var inks: [(strokes: [[CGPoint]], isMuted: Bool)] = []

            for ann in parent.annotations {
                guard let pic = ann.picture else { continue }
                let isSelected = ann.id == parent.selectedAnnotationId
                let isHeld = parent.heldAnnotationIds.contains(ann.id)
                if let reg = pic.region {
                    if let strokes = reg.inkStrokes, !strokes.isEmpty {
                        inks.append((strokes.map { $0.map(mapPoint) }, ann.resolved))
                    } else if case .imagePoint(let x, let y) = reg {
                        let p = mapPoint([x, y])
                        rings.append(.init(rect: CGRect(x: p.x - 10, y: p.y - 10, width: 20, height: 20), isHeld: isHeld, isMuted: ann.resolved, isPoint: true))
                    } else {
                        rings.append(.init(rect: mapRect(reg.boundingRect), isHeld: isHeld, isMuted: ann.resolved, isPoint: false))
                    }
                } else if isSelected {
                    rings.append(.init(rect: imgFrame, isHeld: isHeld, isMuted: ann.resolved, isPoint: false))
                }
            }

            if let draft = parent.draftRegion {
                if let strokes = draft.inkStrokes, !strokes.isEmpty {
                    inks.append((strokes.map { $0.map(mapPoint) }, false))
                } else {
                    rings.append(.init(rect: mapRect(draft.boundingRect), isHeld: false, isMuted: false, isPoint: false))
                }
            } else if parent.draftIsWhole, imgFrame.width > 1 {
                rings.append(.init(rect: imgFrame, isHeld: false, isMuted: false, isPoint: false))
            }

            overlay.rings = rings
            overlay.inkPaths = inks
            overlay.setNeedsDisplay()

            let boundsSize = container.bounds.size
            if abs(imgFrame.minX - lastReportedImageFrame.minX) > 0.4
                || abs(imgFrame.minY - lastReportedImageFrame.minY) > 0.4
                || abs(imgFrame.width - lastReportedImageFrame.width) > 0.4
                || abs(imgFrame.height - lastReportedImageFrame.height) > 0.4
                || boundsSize != lastReportedBounds {
                lastReportedImageFrame = imgFrame
                lastReportedBounds = boundsSize
                DispatchQueue.main.async { [weak self] in
                    self?.parent.onImageFrameChanged(imgFrame, boundsSize)
                }
            }
        }

        func applyInitialFocusIfNeeded() {
            guard !didApplyInitialFocus,
                  let focusId = parent.initialFocusAnnotationId,
                  let ann = parent.annotations.first(where: { $0.id == focusId }),
                  let container, container.scrollView.bounds.width > 10 else { return }
            didApplyInitialFocus = true
            guard let reg = ann.picture?.region else { return }
            let scroll = container.scrollView
            let baseSize = scroll.imageView.bounds.size
            guard baseSize.width > 1, baseSize.height > 1 else { return }
            let b = reg.boundingRect
            let rw = CGFloat(b.width) / max(1, parent.snapshotWidth) * baseSize.width
            let rh = CGFloat(b.height) / max(1, parent.snapshotHeight) * baseSize.height
            let exposedHeight = max(80, container.bounds.height - max(0, parent.paperOcclusionHeight))
            let k = max(1, min(3.2, min((scroll.bounds.width * 0.62) / max(1, rw), (exposedHeight * 0.52) / max(1, rh))))
            if k > 1.05 {
                let cx = (CGFloat(b.x) + CGFloat(b.width) / 2) / max(1, parent.snapshotWidth) * baseSize.width
                let cy = (CGFloat(b.y) + CGFloat(b.height) / 2) / max(1, parent.snapshotHeight) * baseSize.height
                let zoomW = scroll.bounds.width / k
                let zoomH = scroll.bounds.height / k
                scroll.zoom(to: CGRect(x: cx - zoomW / 2, y: cy - zoomH / 2, width: zoomW, height: zoomH), animated: false)
            }
            adjustForPaperOcclusion(animated: false)
        }

        /// Deterministically positions the circled/selected spot strictly between the viewer top bar and the open
        /// Note Paper (and keyboard). Computes the final `contentOffset` directly from region/zoom/exposed height
        /// rather than adding incremental deltas, so overlapping keyboard animations cannot push the circle off-screen.
        func adjustForPaperOcclusion(animated: Bool) {
            guard let container else { return }
            let scroll = container.scrollView
            guard container.bounds.width > 1, container.bounds.height > 1 else { return }
            let occlusion = max(0, parent.paperOcclusionHeight)
            scroll.containerSize = container.bounds.size
            scroll.paperOcclusion = occlusion

            let layout = WorkPictureRevealLayout.compute(
                containerWidth: Double(container.bounds.width),
                containerHeight: Double(container.bounds.height),
                scrollPadding: 10,
                contentWidth: Double(scroll.contentSize.width),
                contentHeight: Double(scroll.contentSize.height),
                snapshotWidth: Double(max(1, parent.snapshotWidth)),
                snapshotHeight: Double(max(1, parent.snapshotHeight)),
                paperOcclusion: Double(occlusion),
                revealedRegion: parent.revealedRegion,
                shouldRevealWhole: parent.shouldRevealWhole,
                currentOffsetX: Double(scroll.contentOffset.x)
            )
            let targetInset = UIEdgeInsets(
                top: CGFloat(layout.insets.top),
                left: CGFloat(layout.insets.left),
                bottom: CGFloat(layout.insets.bottom),
                right: CGFloat(layout.insets.right)
            )
            if abs(scroll.contentInset.top - targetInset.top) > 0.5
                || abs(scroll.contentInset.left - targetInset.left) > 0.5
                || abs(scroll.contentInset.bottom - targetInset.bottom) > 0.5
                || abs(scroll.contentInset.right - targetInset.right) > 0.5 {
                scroll.contentInset = targetInset
            }

            let targetPoint: CGPoint?
            if let tx = layout.targetOffsetX, let ty = layout.targetOffsetY {
                targetPoint = CGPoint(x: CGFloat(tx), y: CGFloat(ty))
            } else if !parent.isPaperOpen {
                let clamped = WorkPictureRevealLayout.clampedOffset(
                    x: Double(scroll.contentOffset.x),
                    y: Double(scroll.contentOffset.y),
                    insets: layout.insets,
                    contentWidth: Double(scroll.contentSize.width),
                    contentHeight: Double(scroll.contentSize.height),
                    scrollWidth: Double(scroll.bounds.width),
                    scrollHeight: Double(scroll.bounds.height)
                )
                targetPoint = CGPoint(x: CGFloat(clamped.x), y: CGFloat(clamped.y))
            } else {
                targetPoint = nil
            }

            if let target = targetPoint,
               abs(scroll.contentOffset.x - target.x) > 0.5 || abs(scroll.contentOffset.y - target.y) > 0.5 {
                if !animated {
                    scroll.layer.removeAnimation(forKey: "bounds")
                }
                scroll.setContentOffset(target, animated: animated)
            }
            syncOverlayAndReportFrame()
        }
    }
}

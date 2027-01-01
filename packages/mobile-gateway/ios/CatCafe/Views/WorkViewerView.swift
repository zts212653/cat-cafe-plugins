import AVFoundation
import AVKit
import CatCafeKit
import os
import SwiftUI
import UIKit
import UniformTypeIdentifiers
import WebKit

/// v6 Screen 8: full-screen work viewer for HTML pages, images, and videos.
/// Supports revision switching, inline HTML text & picture annotations via the unified Note Paper,
/// native Picture Viewer with Select/Brush circling, quoting selections into the conversation,
/// on-demand video streaming (cover first, zero auto-download), and a persistent bottom chat strip.
struct WorkViewerScreen: View {
    @Environment(AppModel.self) private var app
    @Environment(\.dismiss) private var dismiss

    let work: PresentedWork

    @State private var detail: WorkDetail?
    @State private var activeRevision: Int
    @State private var textContent: String?
    @State private var imageContent: UIImage?
    @State private var contentLoading = false
    @State private var contentError: String?
    @State private var loadGeneration = 0

    @State private var reviewId: String?
    @State private var annotationsAuthor: WorkAnnotationAuthor?
    @State private var annotations: [WorkAnnotation] = []
    @State private var showAnnotationsList = false
    @State private var scrollToPinId: String?

    @State private var webBridge = HTMLWorkWebBridge()
    @State private var webViewReady = false
    @State private var pagePictures: [WorkPictureCandidate] = []
    @State private var pictureLocalImages: [String: UIImage] = [:]

    @State private var openedPicture: OpenedWorkPicture?
    @State private var activePictureTool: WorkPictureTool?
    @State private var hasShownTouchHint = false
    @State private var longPressMenu: PictureLongPressAnchor?
    @State private var initialFocusPictureAnnotationId: String?

    @State private var draftPictureRegion: WorkPictureRegion?
    @State private var draftPictureIsWhole = false
    @State private var draftBrushStrokes: [[[Double]]] = []

    @State private var paperSubject: WorkNotePaperSubject?
    @State private var paperDraftText = ""
    @State private var paperSelectedCatId: String?
    @State private var paperTargetThreadId: String?
    @State private var unsentDraftByAnnotationId: [String: String] = [:]
    @State private var paperOperationId = UUID().uuidString.lowercased()
    @State private var paperAttemptedBody: String?
    @State private var paperBusy = false
    @State private var paperError: String?
    @State private var paperHeight: CGFloat = 0
    @State private var bottomChatBarHeight: CGFloat = 0
    @State private var paperIsChangedOnCurrentVersion = false

    @State private var pendingFocusAnnotationId: String?
    @State private var showChatSheet = false
    @State private var videoPlaying = false
    @State private var toast: String?

    init(work: PresentedWork) {
        self.work = work
        _activeRevision = State(initialValue: max(1, work.ownerRevision))
        _pendingFocusAnnotationId = State(initialValue: work.focusAnnotationId)
    }

    private var effectiveTitle: String { detail?.title ?? work.title }
    private var effectiveKind: WorkMediaKind { detail?.kind ?? work.kind }
    private func revisionTitle(_ revision: Int) -> String {
        app.todo.t("worksPanelCopy.version", args: [.int(revision)])
    }
    private var effectiveMime: String { detail?.mime ?? work.mime ?? "application/octet-stream" }
    private var effectiveCoverSrc: String? { detail?.coverSrc ?? work.coverSrc }
    private var effectiveThreadId: String? { detail?.threadId ?? work.threadId }
    private var effectiveThreadTitle: String {
        if let t = detail?.threadTitle, !t.isEmpty { return t }
        if let t = work.threadTitle, !t.isEmpty { return t }
        if let tid = effectiveThreadId, let known = app.knownConversation(tid) { return known.title }
        return String(ui: "来源对话")
    }
    private var effectiveCat: CatRef? { detail?.cat ?? work.cat }
    private var routableCatIds: Set<String> { Set(app.mentionCats.map(\.id)) }
    /// Default target thread for new annotations: follows the gateway `author.thread`, then work's thread.
    private var noteTargetThreadId: String? {
        if let tid = annotationsAuthor?.thread?.id, !tid.isEmpty { return tid }
        return effectiveThreadId
    }
    private func threadTitle(for tid: String?) -> String {
        guard let tid, !tid.isEmpty else { return effectiveThreadTitle }
        if annotationsAuthor?.thread?.id == tid, let title = annotationsAuthor?.thread?.title, !title.isEmpty {
            return title
        }
        if let known = app.knownConversation(tid), !known.title.isEmpty { return known.title }
        if tid == effectiveThreadId { return effectiveThreadTitle }
        return tid
    }
    private var noteTargetThreadTitle: String {
        threadTitle(for: noteTargetThreadId)
    }
    private var paperTargetThreadTitle: String {
        threadTitle(for: paperTargetThreadId ?? noteTargetThreadId)
    }
    /// Default cat for annotations: ONLY trusts gateway `author.cat` AND requires it to be routable in `app.mentionCats`.
    /// Never falls back to `effectiveCat` or an unrelated cat.
    private var defaultNoteCat: CatRef? {
        guard let authorCat = annotationsAuthor?.cat, routableCatIds.contains(authorCat.id) else {
            return nil
        }
        return authorCat
    }
    private var targetStore: ConversationStore? {
        noteTargetThreadId.map { app.store(for: $0) }
    }
    private var heldNotes: [DraftNote] {
        var seen = Set<String>()
        var out: [DraftNote] = []
        var threadIds: [String] = []
        if let t = noteTargetThreadId { threadIds.append(t) }
        if let t = effectiveThreadId, !threadIds.contains(t) { threadIds.append(t) }
        if let t = paperTargetThreadId, !threadIds.contains(t) { threadIds.append(t) }
        for ann in annotations {
            if let dt = ann.dispatch?.threadId, !dt.isEmpty, !threadIds.contains(dt) {
                threadIds.append(dt)
            }
        }
        for tid in threadIds {
            for note in app.store(for: tid).draftNotes where seen.insert(note.id).inserted {
                out.append(note)
            }
        }
        return out
    }
    private var heldAnnotationIds: Set<String> {
        Set(heldNotes.map(\.annotationId))
    }
    private var ownerInitial: String {
        let name = app.paired?.ownerName.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        return name.isEmpty ? "M" : String(name.prefix(1))
    }
    private var revisions: [Int] {
        if let list = detail?.revisions, !list.isEmpty { return list }
        return Array(1...max(1, activeRevision))
    }

    private var selectedAnnotationIdInPaper: String? {
        switch paperSubject {
        case .existing(let ann, _): ann.id
        case .held(let draft, _, _): draft.annotationId
        case .newText, .newPicture, nil: nil
        }
    }

    private var paperDraftBinding: Binding<String> {
        Binding(
            get: { paperDraftText },
            set: { next in
                guard !paperBusy else { return }
                paperDraftText = next
                if let annId = selectedAnnotationIdInPaper {
                    if next.isEmpty {
                        unsentDraftByAnnotationId.removeValue(forKey: annId)
                    } else {
                        unsentDraftByAnnotationId[annId] = next
                    }
                }
                if let attempted = paperAttemptedBody,
                   next.trimmingCharacters(in: .whitespacesAndNewlines) != attempted {
                    paperOperationId = UUID().uuidString.lowercased()
                    paperAttemptedBody = nil
                }
            }
        )
    }

    /// Exact vertical overlap of the floating Note Paper over the viewer stage (`WorkPictureViewer` / web stage sits above `bottomChatBar`).
    private var effectivePaperOcclusionHeight: CGFloat {
        guard paperSubject != nil else { return 0 }
        return max(0, paperHeight - bottomChatBarHeight)
    }

    var body: some View {
        ZStack(alignment: .bottom) {
            VStack(spacing: 0) {
                if openedPicture == nil {
                    topBar
                }
                ListenBar()
                OfflineBar()
                ZStack {
                    contentStage
                        .frame(maxWidth: .infinity, maxHeight: .infinity)

                    if let pic = openedPicture {
                        WorkPictureViewer(
                            picture: pic,
                            matchedAnnotations: matchedAnnotations(for: pic),
                            heldAnnotationIds: heldAnnotationIds,
                            selectedAnnotationId: selectedAnnotationIdInPaper,
                            draftRegion: draftPictureRegion,
                            draftIsWhole: draftPictureIsWhole,
                            isPaperOpen: paperSubject != nil,
                            paperOcclusionHeight: effectivePaperOcclusionHeight,
                            initialFocusAnnotationId: initialFocusPictureAnnotationId,
                            activeTool: $activePictureTool,
                            hasShownTouchHint: $hasShownTouchHint,
                            onClose: { closePictureViewer() },
                            onTapAnnotation: { ann in openPaper(for: ann, localImage: pic.image, changedOnCurrent: pic.readOnly && ann.ownerRevision != activeRevision) },
                            onSelectWholePicture: { handleSelectWholePicture(pic) },
                            onSelectRegion: { reg in handleSelectPictureRegion(pic, region: reg) },
                            onAddBrushStroke: { pts in handleAddBrushStroke(pic, stroke: pts) },
                            onDismissPaperForGesture: { handleBeginInteractiveDraw() }
                        )
                        .transition(.opacity)
                    }
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)

                bottomChatBar
                    .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { height in
                        bottomChatBarHeight = height
                        if openedPicture == nil && paperSubject != nil {
                            webBridge.setBottomOcclusion(max(0, paperHeight - height))
                        }
                    }
            }

            if let subject = paperSubject {
                WorkNotePaperView(
                    subject: subject,
                    activeRevision: activeRevision,
                    defaultCat: defaultNoteCat,
                    threadTitle: paperTargetThreadTitle,
                    canUndoStroke: !draftBrushStrokes.isEmpty && isDraftPicturePaper(subject),
                    isChangedOnCurrentVersion: paperIsChangedOnCurrentVersion,
                    draftText: paperDraftBinding,
                    selectedCatId: $paperSelectedCatId,
                    busy: paperBusy,
                    errorMessage: paperError,
                    onUndoStroke: { undoLastBrushStroke() },
                    onAddToMessage: { handlePaperAddToMessage() },
                    onSend: { handlePaperSend() },
                    onToggleResolve: { resolved in handlePaperToggleResolve(resolved) },
                    onSwitchVersion: { rev in switchToRevision(rev, focusingAnnotationId: selectedAnnotationIdInPaper) },
                    onClose: { closePaper() }
                )
                .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { height in
                    paperHeight = height
                    if openedPicture == nil {
                        webBridge.setBottomOcclusion(max(0, height - bottomChatBarHeight))
                    }
                }
                .transition(.move(edge: .bottom).combined(with: .opacity))
                .zIndex(20)
            }
        }
        .animation(.easeOut(duration: 0.2), value: openedPicture != nil)
        .animation(.easeOut(duration: 0.2), value: paperSubject != nil)
        .background(Palette.surface1.ignoresSafeArea())
        .toast($toast)
        .task(id: activeRevision) {
            await loadAll(revision: activeRevision)
        }
        .onChange(of: work.focusToken) { _, _ in
            if let focusId = work.focusAnnotationId {
                showChatSheet = false
                if work.ownerRevision != activeRevision {
                    pendingFocusAnnotationId = focusId
                    activeRevision = max(1, work.ownerRevision)
                } else {
                    pendingFocusAnnotationId = focusId
                    Task { await fulfillPendingFocusIfReady() }
                }
            }
        }
        .onChange(of: paperSubject == nil) { _, closed in
            if closed {
                paperHeight = 0
                webBridge.setBottomOcclusion(0)
            }
        }
        .onChange(of: app.workChatConversationId) { _, next in
            if next == nil && showChatSheet {
                showChatSheet = false
            }
        }
        .sheet(isPresented: $showAnnotationsList) {
            AnnotationsListSheet(
                annotations: annotations,
                heldAnnotationIds: heldAnnotationIds,
                activeRevision: activeRevision,
                ownerInitial: ownerInitial,
                localImages: pictureLocalImages,
                canJumpToPin: effectiveKind == .html
            ) { ann in
                showAnnotationsList = false
                Task { await focusAnnotation(ann) }
            }
            .presentationDetents([.medium, .large])
            .presentationDragIndicator(.visible)
        }
        .sheet(isPresented: $showChatSheet, onDismiss: {
            app.workChatConversationId = nil
        }) {
            if let tid = noteTargetThreadId {
                WorkConversationSheet(conversationId: tid, title: noteTargetThreadTitle) {
                    showChatSheet = false
                }
                .presentationDetents([.medium, .large])
                .presentationDragIndicator(.visible)
                .onAppear {
                    app.workChatConversationId = tid
                }
            }
        }
        .onDisappear {
            // The native player's full screen covers this page, which then counts as gone; stopping here took the
            // player down under the full-screen picture (black, and it no longer turned with the phone).
            if !VideoOrientation.shared.isAnyFullScreen { videoPlaying = false }
            app.workChatConversationId = nil
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("workViewer")
        .sheet(isPresented: Bindable(app).showWorkInbox) { TodoPanelSheet() }
    }

    // MARK: Top Bar

    private var topBar: some View {
        HStack(spacing: 10) {
            Button {
                videoPlaying = false
                app.presentedWork = nil
                dismiss()
            } label: {
                Image(systemName: "xmark")
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(Palette.ink)
                    .frame(width: 36, height: 36)
                    .background(Palette.canvas, in: Circle())
                    .overlay(Circle().strokeBorder(Palette.hairline))
            }
            .buttonStyle(.plain)
            .accessibilityLabel(app.todo.t("worksPanelCopy.close"))
            .accessibilityIdentifier("workViewerClose")

            Spacer(minLength: 4)

            VStack(spacing: 2) {
                Text(effectiveTitle)
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(Palette.ink)
                    .lineLimit(1)
                    .minimumScaleFactor(0.87) // 15 to 13 before a word is cut

                if revisions.count > 1 {
                    Menu {
                        ForEach(revisions.reversed(), id: \.self) { rev in
                            Button {
                                guard rev != activeRevision else { return }
                                switchToRevision(rev, focusingAnnotationId: nil)
                            } label: {
                                if rev == activeRevision {
                                    Label(revisionTitle(rev), systemImage: "checkmark")
                                } else {
                                    Text(revisionTitle(rev))
                                }
                            }
                            .accessibilityAddTraits(rev == activeRevision ? .isSelected : [])
                        }
                    } label: {
                        HStack(spacing: 3) {
                            Text(revisionTitle(activeRevision))
                                .font(.footnote.weight(.medium))
                            Image(systemName: "chevron.down")
                                .font(.footnote.weight(.semibold)).imageScale(.small)
                        }
                        .foregroundStyle(Palette.primaryActive)
                        .padding(.horizontal, 8)
                        .padding(.vertical, 2)
                        .background(Palette.primarySoft.opacity(0.65), in: Capsule())
                    }
                    .accessibilityIdentifier("workRevisionMenu")
                } else {
                    Text(verbatim: "\(app.todo.t(effectiveKind.copyKey)) · \(revisionTitle(activeRevision))")
                        .font(.footnote)
                        .foregroundStyle(Palette.muted)
                        .accessibilityIdentifier("workViewerMetadata")
                }
            }
            .frame(maxWidth: 230)

            Spacer(minLength: 4)
            if (effectiveKind == .html || effectiveKind == .document), let threadId = noteTargetThreadId {
                Button {
                    app.listening.open(thread: threadId, ref: work.contentRef, revision: activeRevision, title: effectiveTitle,
                                       catId: defaultNoteCat?.id, via: app.client)
                } label: {
                    Image(systemName: "headphones").frame(width: 34, height: 34)
                }
                .accessibilityLabel(app.todo.t("worksPanelCopy.listen"))
                .accessibilityIdentifier("listenWork")
            }
            InboxButton(inWorkViewer: true)
            Menu {
                if work.contentRef.hasPrefix("work:") {
                    Button(String(format: app.todo.mobileText("mobile.picture.allComments"), annotations.count), systemImage: "pin") {
                        showAnnotationsList = true
                    }
                }
                if let tid = noteTargetThreadId {
                    Button("在对话中打开", systemImage: "bubble.left.and.bubble.right") {
                        videoPlaying = false
                        let title = noteTargetThreadTitle
                        app.presentedWork = nil
                        dismiss()
                        app.open(conversationId: tid, title: title)
                    }
                }
                Button("刷新", systemImage: "arrow.clockwise") {
                    Task { await loadAll(revision: activeRevision) }
                }
            } label: {
                Image(systemName: "ellipsis")
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(Palette.ink)
                    .frame(width: 36, height: 36)
                    .background(Palette.canvas, in: Circle())
                    .overlay(Circle().strokeBorder(Palette.hairline))
            }
            .accessibilityLabel("更多操作")
            .accessibilityIdentifier("workViewerMore")
        }
        .barTextSize()
        .padding(.horizontal, 14)
        .padding(.vertical, 8)
        .background(Palette.surface1)
        .overlay(alignment: .bottom) { Rectangle().fill(Palette.hairline).frame(height: 1) }
    }

    // MARK: Main Content Stage

    @ViewBuilder
    private var contentStage: some View {
        switch effectiveKind {
        case .document:
            if let text = textContent {
                ScrollView {
                    documentBody(text)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding()
                }.accessibilityIdentifier("workDocument")
            } else if let contentError {
                errorView(contentError)
            } else {
                ProgressView()
            }
        case .source:
            EmptyView() // Routed to the original message by AppModel.
        case .html:
            htmlStage
        case .image:
            imageStage
        case .video:
            videoStage
        }
    }

    /// A text work as the desktop readers show it: Markdown rendered from its first heading
    /// (closed leading frontmatter hidden); a `.txt` file in reading type and any other text
    /// (source, CSV, JSON) monospaced, both as written.
    @ViewBuilder
    private func documentBody(_ text: String) -> some View {
        switch TextDocument.presentation(name: effectiveTitle, mime: effectiveMime) {
        case .markdown:
            MarkdownView(text: TextDocument.maskLeadingFrontmatter(text))
        case .plainText:
            writtenText(text, font: .body, lineSpacing: 8)
        case .source:
            writtenText(text, font: .system(.subheadline, design: .monospaced), lineSpacing: 4)
        }
    }

    private func writtenText(_ text: String, font: Font, lineSpacing: CGFloat) -> some View {
        Text(verbatim: text)
            .font(font)
            .lineSpacing(lineSpacing)
            .foregroundStyle(Palette.ink)
            .textSelection(.enabled)
            .fixedSize(horizontal: false, vertical: true)
            .accessibilityIdentifier("workWrittenText")
    }

    @ViewBuilder
    private var htmlStage: some View {
        if let html = textContent {
            ZStack(alignment: .topTrailing) {
                HTMLWorkWebView(
                    html: html,
                    revisionKey: "\(work.contentRef)#\(activeRevision)",
                    activeRevision: activeRevision,
                    annotations: annotations,
                    heldAnnotationIds: heldAnnotationIds,
                    annotateMenuTitle: app.todo.t("workNotePaperCopy.note"),
                    quoteMenuTitle: app.todo.mobileText("mobile.picture.quoteToChat"),
                    pinLabel: { idx in app.todo.t("workNotePaperCopy.place", args: [.int(idx)]) },
                    bridge: webBridge,
                    scrollToPinId: $scrollToPinId,
                    onReady: {
                        webViewReady = true
                        Task {
                            pagePictures = await webBridge.inspectPictures()
                            await fulfillPendingFocusIfReady()
                        }
                    },
                    onAnnotate: { selection in
                        longPressMenu = nil
                        openPaperForNewText(selection)
                    },
                    onQuoteToChat: { selection in
                        longPressMenu = nil
                        quoteIntoConversation(excerpt: selection.quote)
                    },
                    onPinTap: { annId in
                        longPressMenu = nil
                        if let match = annotations.first(where: { $0.id == annId }) {
                            openPaper(for: match, localImage: nil, changedOnCurrent: false)
                        }
                    },
                    onPictureTap: { picture in
                        longPressMenu = nil
                        openPictureViewer(picture, initialTool: nil, focusAnnotationId: nil)
                    },
                    onPictureLongPress: { anchor in
                        longPressMenu = anchor
                    }
                )
                .background(Color.white)

                if let menu = longPressMenu {
                    GeometryReader { geo in
                        ZStack {
                            Color.black.opacity(0.001)
                                .contentShape(Rectangle())
                                .onTapGesture { longPressMenu = nil }

                            let clampedX = min(max(72, menu.clientX), max(72, geo.size.width - 72))
                            let clampedY = max(44, min(geo.size.height - 44, menu.clientY - 34))
                            Button {
                                let pic = menu.picture
                                longPressMenu = nil
                                openPictureViewer(pic, initialTool: .select, focusAnnotationId: nil)
                            } label: {
                                Text(app.todo.t("workNotePaperCopy.note"))
                                    .font(.subheadline.weight(.medium))
                                    .foregroundStyle(.white)
                                    .padding(.horizontal, 18)
                                    .padding(.vertical, 10)
                                    .background(Color(hex: 0x1E1D1B).opacity(0.95), in: RoundedRectangle(cornerRadius: 11, style: .continuous))
                                    .shadow(color: Color.black.opacity(0.28), radius: 14, y: 6)
                            }
                            .buttonStyle(.plain)
                            .barTextSize()
                            .position(x: clampedX, y: clampedY)
                            .accessibilityIdentifier("pictureLongPressComment")
                            .transition(.opacity)
                        }
                    }
                }

                if !annotations.isEmpty {
                    Button {
                        showAnnotationsList = true
                    } label: {
                        HStack(spacing: 4) {
                            Image(systemName: "pin.fill")
                                .font(.footnote.weight(.semibold)).imageScale(.small)
                            Text("\(annotations.count)")
                                .font(.footnote.weight(.bold).monospacedDigit())
                        }
                        .foregroundStyle(.white)
                        .padding(.horizontal, 10)
                        .padding(.vertical, 6)
                        .background(Palette.primary, in: Capsule())
                        .shadow(color: Color.black.opacity(0.18), radius: 4, y: 2)
                    }
                    .buttonStyle(.plain)
                    .barTextSize()
                    .padding(.top, 12)
                    .padding(.trailing, 12)
                    .accessibilityLabel(String(format: app.todo.mobileText("mobile.picture.allComments"), annotations.count))
                    .accessibilityIdentifier("workPinsBadge")
                }
            }
        } else if contentLoading {
            loadingView(String(ui: "正在打开网页作品…"))
        } else if let contentError {
            errorView(contentError)
        } else {
            loadingView(String(ui: "准备中…"))
        }
    }

    @ViewBuilder
    private var imageStage: some View {
        if let image = imageContent {
            WorkZoomableImage(image: image)
                .accessibilityIdentifier("workImage")
                .background(Palette.surface2)
        } else if contentLoading {
            loadingView(String(ui: "正在加载图片…"))
        } else if let contentError {
            errorView(contentError)
        } else {
            loadingView(String(ui: "准备中…"))
        }
    }

    @ViewBuilder
    private var videoStage: some View {
        if videoPlaying, let client = app.client {
            GatewayVideoPlayerView(
                client: client,
                contentRef: work.contentRef,
                threadId: effectiveThreadId,
                revision: activeRevision,
                mimeType: effectiveMime
            ) { errText in
                videoPlaying = false
                toast = errText
            }
            .id("vid-\(work.contentRef)-\(activeRevision)")
            .background(Color.black)
        } else {
            // Cover poster first: zero automatic video download until the owner taps Play.
            ZStack {
                Color.black
                if let coverSrc = effectiveCoverSrc, case .loaded(let img)? = app.pictures.state(for: coverSrc) {
                    Image(uiImage: img)
                        .resizable()
                        .aspectRatio(contentMode: .fit)
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                } else {
                    VStack(spacing: 10) {
                        Image(systemName: "film")
                            .font(.largeTitle.weight(.light))
                            .foregroundStyle(.white.opacity(0.45))
                        Text(effectiveTitle)
                            .font(.subheadline.weight(.medium))
                            .foregroundStyle(.white.opacity(0.75))
                            .lineLimit(2)
                            .padding(.horizontal, 28)
                    }
                }

                Button {
                    videoPlaying = true
                } label: {
                    VStack(spacing: 10) {
                        Circle()
                            .fill(Color.black.opacity(0.62))
                            .frame(width: 72, height: 72)
                            .overlay(Circle().strokeBorder(Color.white.opacity(0.35), lineWidth: 1.5))
                            .overlay {
                                Image(systemName: "play.fill")
                                    .font(.title.weight(.bold))
                                    .foregroundStyle(.white)
                                    .offset(x: 2.5)
                            }
                        Text("点一下开始播放")
                            .font(.footnote.weight(.medium))
                            .foregroundStyle(.white.opacity(0.92))
                            .padding(.horizontal, 12)
                            .padding(.vertical, 5)
                            .background(Color.black.opacity(0.55), in: Capsule())
                    }
                }
                .buttonStyle(.plain)
                .accessibilityLabel("开始播放视频")
                .accessibilityIdentifier("workVideoPlayButton")
            }
            .task(id: effectiveCoverSrc) {
                if let coverSrc = effectiveCoverSrc, !coverSrc.isEmpty {
                    await app.pictures.load(coverSrc)
                }
            }
        }
    }

    private func loadingView(_ label: String) -> some View {
        VStack(spacing: 10) {
            ProgressView()
            Text(label)
                .font(.subheadline)
                .foregroundStyle(Palette.muted)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    private func errorView(_ message: String) -> some View {
        VStack(spacing: 12) {
            Image(systemName: "exclamationmark.triangle")
                .font(.title)
                .foregroundStyle(Palette.warning)
            Text(message)
                .font(.subheadline)
                .foregroundStyle(Palette.muted)
                .multilineTextAlignment(.center)
                .padding(.horizontal, 24)
            Button("再试一次") {
                Task { await loadAll(revision: activeRevision) }
            }
            .font(.subheadline.weight(.semibold))
            .foregroundStyle(Palette.primary)
            .padding(.horizontal, 16)
            .padding(.vertical, 8)
            .background(Palette.primarySoft, in: Capsule())
            .buttonStyle(.plain)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    // MARK: Persistent Bottom Chat Strip (matches F342 prototype `.strip`)

    private var bottomChatBar: some View {
        let canOpenChat = noteTargetThreadId != nil
        let stripCat = defaultNoteCat ?? effectiveCat
        let hasUnread = noteTargetThreadId.flatMap { app.knownConversation($0)?.unread }.map { $0 > 0 } ?? false
        return HStack(spacing: 10) {
            Button {
                guard canOpenChat else { return }
                showChatSheet = true
            } label: {
                HStack(spacing: 10) {
                    ZStack(alignment: .topTrailing) {
                        if let cat = stripCat {
                            AvatarView(cat: cat, size: 28, ring: false)
                        } else {
                            Image(systemName: "bubble.left.and.bubble.right.fill")
                                .font(.footnote)
                                .foregroundStyle(Palette.primary)
                                .frame(width: 28, height: 28)
                                .background(Palette.primarySoft, in: Circle())
                        }
                        if hasUnread {
                            Circle()
                                .fill(Palette.primary)
                                .frame(width: 8, height: 8)
                                .overlay(Circle().stroke(Palette.canvas, lineWidth: 1.5))
                                .offset(x: 1, y: -1)
                        }
                    }

                    Text(canOpenChat ? noteTargetThreadTitle : "暂无来源对话")
                        .font(.subheadline.weight(.medium))
                        .foregroundStyle(canOpenChat ? Palette.ink : Palette.faint)
                        .lineLimit(1)

                    Spacer(minLength: 4)
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .disabled(!canOpenChat)

            if !heldNotes.isEmpty {
                Button {
                    var sentAny = false
                    var threadIds: [String] = []
                    for note in heldNotes {
                        let tid = note.targetThreadId ?? noteTargetThreadId ?? effectiveThreadId
                        if let tid, !tid.isEmpty, !threadIds.contains(tid) {
                            threadIds.append(tid)
                        }
                    }
                    for tid in threadIds {
                        if app.store(for: tid).sendStagedNotes() {
                            sentAny = true
                        }
                    }
                    if sentAny {
                        Task { await refreshAnnotationsOnly() }
                    }
                } label: {
                    Text(app.todo.t("workNotePaperCopy.sendPlaces", args: [.int(heldNotes.count)]))
                        .font(.footnote.weight(.semibold))
                        .foregroundStyle(.white)
                        .lineLimit(1)
                        .fixedSize(horizontal: true, vertical: false)
                        .padding(.horizontal, 12)
                        .frame(minHeight: 32)
                        .background(Palette.primary, in: Capsule())
                }
                .layoutPriority(1)
                .buttonStyle(.plain)
                .accessibilityIdentifier("workBottomSendComments")
            }

            if canOpenChat {
                Button {
                    showChatSheet = true
                } label: {
                    Image(systemName: "chevron.up")
                        .font(.footnote.weight(.semibold))
                        .foregroundStyle(Palette.muted)
                        .frame(width: 28, height: 28)
                        .background(Palette.surface2, in: Circle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel(noteTargetThreadTitle)
            }
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 10)
        .background(Palette.canvas)
        .overlay(alignment: .top) { Rectangle().fill(Palette.hairline).frame(height: 1) }
        .gesture(
            DragGesture(minimumDistance: 16).onEnded { value in
                if canOpenChat && value.translation.height < -24 {
                    showChatSheet = true
                }
            }
        )
        .barTextSize()
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("workBottomChatBar")
    }

    // MARK: Picture Viewer & Note Paper Coordination

    private func switchToRevision(_ revision: Int, focusingAnnotationId: String?) {
        videoPlaying = false
        longPressMenu = nil
        closePaper()
        closePictureViewer()
        pendingFocusAnnotationId = focusingAnnotationId
        activeRevision = max(1, revision)
    }

    private func openPictureViewer(_ picture: OpenedWorkPicture, initialTool: WorkPictureTool?, focusAnnotationId: String?) {
        closePaper()
        draftPictureRegion = nil
        draftPictureIsWhole = false
        draftBrushStrokes = []
        initialFocusPictureAnnotationId = focusAnnotationId
        openedPicture = picture
        activePictureTool = picture.captureFailed || picture.readOnly ? nil : initialTool
        Task {
            let scanned = await webBridge.inspectPictures()
            if !scanned.isEmpty { pagePictures = scanned }
        }
    }

    private func closePictureViewer() {
        closePaper()
        openedPicture = nil
        activePictureTool = nil
        initialFocusPictureAnnotationId = nil
        draftPictureRegion = nil
        draftPictureIsWhole = false
        draftBrushStrokes = []
    }

    private func matchedAnnotations(for picture: OpenedWorkPicture) -> [WorkAnnotation] {
        if picture.readOnly {
            if let focusId = initialFocusPictureAnnotationId ?? selectedAnnotationIdInPaper,
               let target = annotations.first(where: { $0.id == focusId }) {
                if let snapId = target.picture?.snapshotId {
                    return annotations.filter { $0.picture?.snapshotId == snapId }
                }
                return [target]
            }
            return []
        }
        let candidates: [WorkPictureCandidate] = pagePictures.isEmpty
            ? [WorkPictureCandidate(index: picture.index, name: picture.name, fingerprint: picture.fingerprint)]
            : pagePictures
        return annotations.filter { ann in
            guard let p = ann.picture else { return false }
            guard let matched = WorkPictureMatcher.match(
                pictureIndex: p.index,
                pictureName: p.name,
                fingerprint: p.fingerprint,
                otherVersion: ann.ownerRevision != activeRevision,
                candidates: candidates
            ) else { return false }
            return matched.status == .here && matched.candidate.index == picture.index
        }
    }

    private func isDraftPicturePaper(_ subject: WorkNotePaperSubject) -> Bool {
        if case .newPicture = subject { return true }
        return false
    }

    private func saveCurrentUnsentDraft() {
        guard let annId = selectedAnnotationIdInPaper else { return }
        if paperDraftText.isEmpty {
            unsentDraftByAnnotationId.removeValue(forKey: annId)
        } else {
            unsentDraftByAnnotationId[annId] = paperDraftText
        }
    }

    private func openPaperForNewText(_ selection: WebSelectionPayload) {
        saveCurrentUnsentDraft()
        let dest = WorkNoteRecipientResolver.resolve(
            workAuthor: annotationsAuthor,
            hereThreadId: effectiveThreadId,
            routableCatIds: routableCatIds
        )
        paperDraftText = ""
        paperSelectedCatId = dest.catId
        paperTargetThreadId = dest.threadId
        paperOperationId = UUID().uuidString.lowercased()
        paperAttemptedBody = nil
        paperError = nil
        paperIsChangedOnCurrentVersion = false
        paperSubject = .newText(selection)
    }

    private func handleSelectWholePicture(_ picture: OpenedWorkPicture) {
        saveCurrentUnsentDraft()
        draftBrushStrokes = []
        draftPictureRegion = nil
        draftPictureIsWhole = true
        if !isDraftPicturePaper(paperSubject ?? .newText(WebSelectionPayload(quote: "", prefix: "", suffix: ""))) {
            let dest = WorkNoteRecipientResolver.resolve(
                workAuthor: annotationsAuthor,
                hereThreadId: effectiveThreadId,
                routableCatIds: routableCatIds
            )
            paperDraftText = ""
            paperSelectedCatId = dest.catId
            paperTargetThreadId = dest.threadId
            paperOperationId = UUID().uuidString.lowercased()
            paperAttemptedBody = nil
        }
        paperError = nil
        paperIsChangedOnCurrentVersion = false
        paperSubject = .newPicture(
            name: picture.name,
            index: picture.index,
            tag: picture.tag,
            fingerprint: picture.fingerprint,
            width: picture.width,
            height: picture.height,
            region: nil,
            localImage: picture.image
        )
    }

    private func handleSelectPictureRegion(_ picture: OpenedWorkPicture, region: WorkPictureRegion) {
        saveCurrentUnsentDraft()
        draftBrushStrokes = []
        draftPictureIsWhole = false
        draftPictureRegion = region
        if case .newPicture = paperSubject {
            // Keep existing draft words when adjusting the circle.
        } else {
            let dest = WorkNoteRecipientResolver.resolve(
                workAuthor: annotationsAuthor,
                hereThreadId: effectiveThreadId,
                routableCatIds: routableCatIds
            )
            paperDraftText = ""
            paperSelectedCatId = dest.catId
            paperTargetThreadId = dest.threadId
            paperOperationId = UUID().uuidString.lowercased()
            paperAttemptedBody = nil
        }
        paperError = nil
        paperIsChangedOnCurrentVersion = false
        paperSubject = .newPicture(
            name: picture.name,
            index: picture.index,
            tag: picture.tag,
            fingerprint: picture.fingerprint,
            width: picture.width,
            height: picture.height,
            region: region,
            localImage: picture.image
        )
    }

    private func handleAddBrushStroke(_ picture: OpenedWorkPicture, stroke: [[Double]]) {
        saveCurrentUnsentDraft()
        draftPictureIsWhole = false
        if draftBrushStrokes.count < WorkPictureInk.maxStrokes {
            draftBrushStrokes.append(stroke)
        }
        guard let region = WorkPictureInk.region(
            strokes: draftBrushStrokes,
            width: Double(max(1, picture.width)),
            height: Double(max(1, picture.height))
        ) else { return }
        draftPictureRegion = region
        if case .newPicture = paperSubject {
            // Keep typing/draft words across multi-stroke brushing.
        } else {
            let dest = WorkNoteRecipientResolver.resolve(
                workAuthor: annotationsAuthor,
                hereThreadId: effectiveThreadId,
                routableCatIds: routableCatIds
            )
            paperDraftText = ""
            paperSelectedCatId = dest.catId
            paperTargetThreadId = dest.threadId
            paperOperationId = UUID().uuidString.lowercased()
            paperAttemptedBody = nil
        }
        paperError = nil
        paperIsChangedOnCurrentVersion = false
        paperSubject = .newPicture(
            name: picture.name,
            index: picture.index,
            tag: picture.tag,
            fingerprint: picture.fingerprint,
            width: picture.width,
            height: picture.height,
            region: region,
            localImage: picture.image
        )
    }

    private func handleBeginInteractiveDraw() {
        // When a user genuinely drags a single finger to mark a new spot while viewing an existing/held paper,
        // save any unsent draft words for that annotation first before dismissing the paper.
        if let subject = paperSubject, !isDraftPicturePaper(subject) {
            closePaper(preserveDraft: true)
        }
    }

    private func undoLastBrushStroke() {
        guard !draftBrushStrokes.isEmpty, let picture = openedPicture else { return }
        draftBrushStrokes.removeLast()
        if draftBrushStrokes.isEmpty {
            draftPictureRegion = nil
            closePaper(preserveDraft: false)
            return
        }
        if let region = WorkPictureInk.region(
            strokes: draftBrushStrokes,
            width: Double(max(1, picture.width)),
            height: Double(max(1, picture.height))
        ) {
            draftPictureRegion = region
            paperSubject = .newPicture(
                name: picture.name,
                index: picture.index,
                tag: picture.tag,
                fingerprint: picture.fingerprint,
                width: picture.width,
                height: picture.height,
                region: region,
                localImage: picture.image
            )
        }
    }

    private func openPaper(for annotation: WorkAnnotation, localImage: UIImage?, changedOnCurrent: Bool) {
        saveCurrentUnsentDraft()
        draftPictureRegion = nil
        draftPictureIsWhole = false
        draftBrushStrokes = []
        paperError = nil
        paperOperationId = UUID().uuidString.lowercased()
        paperAttemptedBody = nil
        paperIsChangedOnCurrentVersion = changedOnCurrent
        let resolvedLocal = localImage ?? annotation.picture.flatMap { pictureLocalImages[$0.snapshotId] }
        if let held = heldNotes.first(where: { $0.annotationId == annotation.id }) {
            let dest = WorkNoteRecipientResolver.resolve(
                editingDraft: held,
                activeAnnotation: annotation,
                workAuthor: annotationsAuthor,
                hereThreadId: effectiveThreadId,
                routableCatIds: routableCatIds
            )
            paperDraftText = unsentDraftByAnnotationId[annotation.id] ?? held.body
            paperSelectedCatId = dest.catId
            paperTargetThreadId = dest.threadId
            paperSubject = .held(held, annotation: annotation, localImage: resolvedLocal)
        } else {
            let dest = WorkNoteRecipientResolver.resolve(
                activeAnnotation: annotation,
                workAuthor: annotationsAuthor,
                hereThreadId: effectiveThreadId,
                routableCatIds: routableCatIds
            )
            paperDraftText = unsentDraftByAnnotationId[annotation.id] ?? ""
            paperSelectedCatId = dest.catId
            paperTargetThreadId = dest.threadId
            paperSubject = .existing(annotation, localImage: resolvedLocal)
        }
    }

    private func closePaper(preserveDraft: Bool = true) {
        if preserveDraft {
            saveCurrentUnsentDraft()
        }
        paperSubject = nil
        paperDraftText = ""
        paperTargetThreadId = nil
        paperError = nil
        paperBusy = false
        paperAttemptedBody = nil
        paperOperationId = UUID().uuidString.lowercased()
        paperIsChangedOnCurrentVersion = false
        draftPictureRegion = nil
        draftPictureIsWhole = false
        draftBrushStrokes = []
    }

    /// Resolves the chosen recipient cat strictly from `paperSelectedCatId` within `app.mentionCats`.
    /// Returns `nil` when "Conversation default" is active so the wire payload matches the UI exactly.
    private func resolvedChosenCat() -> CatRef? {
        guard let selected = paperSelectedCatId, !selected.isEmpty else { return nil }
        guard let mc = app.mentionCats.first(where: { $0.id == selected }) else { return nil }
        return CatRef(id: mc.id, name: mc.displayName ?? mc.name, model: mc.model, avatarUrl: mc.avatarUrl)
    }

    private func makeDraftNote(
        reviewId: String,
        annotation: WorkAnnotation,
        replyId: String? = nil,
        body: String,
        chosenCat: CatRef?,
        targetThreadId: String?
    ) -> DraftNote {
        let pic: MessageNotePicture? = annotation.picture.map { p in
            MessageNotePicture(
                name: p.name,
                index: p.index,
                snapshotId: p.snapshotId,
                snapshotSrc: p.snapshotSrc,
                width: p.width,
                height: p.height,
                region: p.region
            )
        }
        return DraftNote(
            reviewId: reviewId,
            annotationId: annotation.id,
            replyId: replyId,
            index: annotation.index,
            contentRef: work.contentRef,
            ownerRevision: annotation.ownerRevision,
            workTitle: effectiveTitle,
            quote: annotation.quote,
            body: body,
            catId: chosenCat?.id,
            catName: chosenCat?.name,
            targetThreadId: targetThreadId,
            picture: pic
        )
    }

    private func ensureStore(for threadId: String?) -> ConversationStore? {
        guard let tid = threadId, !tid.isEmpty else { return nil }
        let store = app.store(for: tid)
        if store.conversation == nil {
            if let known = app.knownConversation(tid) {
                app.seed(known)
            } else {
                app.seed(Conversation(id: tid, title: threadTitle(for: tid), cat: defaultNoteCat, status: ConversationStatus(kind: .idle, text: "")))
            }
        }
        return store
    }

    private func handlePaperAddToMessage() {
        guard !paperBusy, let subject = paperSubject else { return }
        let trimmed = paperDraftText.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        let destThreadId = paperTargetThreadId ?? noteTargetThreadId
        guard let store = ensureStore(for: destThreadId) else {
            paperError = String(ui: "这件作品没有关联的来源对话")
            return
        }
        let chosenCat = resolvedChosenCat()

        if case .held(var draft, _, _) = subject {
            draft.body = trimmed
            draft.catId = chosenCat?.id
            draft.catName = chosenCat?.name
            draft.targetThreadId = destThreadId
            store.stageNote(draft)
            unsentDraftByAnnotationId.removeValue(forKey: draft.annotationId)
            closePaper(preserveDraft: false)
            return
        }

        paperBusy = true
        paperError = nil
        paperAttemptedBody = trimmed
        let opId = paperOperationId
        Task {
            defer { paperBusy = false }
            do {
                let (savedReviewId, createdAnn, localImg) = try await saveNewAnnotationFromPaper(subject: subject, body: trimmed, operationId: opId)
                let draft = makeDraftNote(
                    reviewId: savedReviewId,
                    annotation: createdAnn,
                    body: trimmed,
                    chosenCat: chosenCat,
                    targetThreadId: destThreadId
                )
                if let localImg, let snapId = createdAnn.picture?.snapshotId {
                    pictureLocalImages[snapId] = localImg
                }
                store.stageNote(draft)
                unsentDraftByAnnotationId.removeValue(forKey: createdAnn.id)
                closePaper(preserveDraft: false)
            } catch GatewayError.http(409, "operation_reused", _) {
                paperOperationId = UUID().uuidString.lowercased()
                paperAttemptedBody = nil
                paperError = app.todo.t("htmlWorkAnnotationsCopy.conflict")
            } catch {
                app.handle(error)
                paperError = AppModel.describe(error)
            }
        }
    }

    private func handlePaperSend() {
        guard !paperBusy, let subject = paperSubject else { return }
        let trimmed = paperDraftText.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        let destThreadId = paperTargetThreadId ?? noteTargetThreadId
        guard let store = ensureStore(for: destThreadId) else {
            paperError = String(ui: "这件作品没有关联的来源对话")
            return
        }
        let chosenCat = resolvedChosenCat()

        paperBusy = true
        paperError = nil
        paperAttemptedBody = trimmed
        let opId = paperOperationId

        Task {
            defer { paperBusy = false }
            switch subject {
            case .newText, .newPicture:
                do {
                    let (savedReviewId, createdAnn, localImg) = try await saveNewAnnotationFromPaper(subject: subject, body: trimmed, operationId: opId)
                    let draft = makeDraftNote(
                        reviewId: savedReviewId,
                        annotation: createdAnn,
                        body: trimmed,
                        chosenCat: chosenCat,
                        targetThreadId: destThreadId
                    )
                    if let localImg, let snapId = createdAnn.picture?.snapshotId {
                        pictureLocalImages[snapId] = localImg
                    }
                    let outcome = await store.sendAndAwait(
                        "",
                        notes: [draft.outgoing],
                        noteSnapshots: [draft],
                        mentions: chosenCat.map { [$0.id] },
                        returnToComposerOnRefusal: false
                    )
                    switch outcome {
                    case .admitted:
                        unsentDraftByAnnotationId.removeValue(forKey: createdAnn.id)
                        closePaper(preserveDraft: false)
                        Task { await refreshAnnotationsOnly() }
                    case .unsettled(let reason):
                        // Still in the conversation outbox waiting for retry; NEVER also stage a held chip (avoids double-send).
                        unsentDraftByAnnotationId.removeValue(forKey: createdAnn.id)
                        closePaper(preserveDraft: false)
                        toast = reason.isEmpty ? app.todo.t("workNotePaperCopy.uncertain") : reason
                    case .refused(let reason), .canceled(let reason), .localSaveFailed(let reason):
                        // Definitely not sent, while the annotation is saved on the ledger; hold as a chip so retries do not duplicate.
                        store.stageNote(draft)
                        unsentDraftByAnnotationId[createdAnn.id] = trimmed
                        paperSubject = .held(draft, annotation: createdAnn, localImage: localImg)
                        paperError = reason.isEmpty ? app.todo.t("noteDestinationCopy.notSent") : reason
                    case .removed:
                        unsentDraftByAnnotationId.removeValue(forKey: createdAnn.id)
                        closePaper(preserveDraft: false)
                    }
                } catch GatewayError.http(409, "operation_reused", _) {
                    paperOperationId = UUID().uuidString.lowercased()
                    paperAttemptedBody = nil
                    paperError = app.todo.t("htmlWorkAnnotationsCopy.conflict")
                } catch {
                    app.handle(error)
                    paperError = AppModel.describe(error)
                }

            case .held(var draft, let ann, let localImg):
                draft.body = trimmed
                draft.catId = chosenCat?.id
                draft.catName = chosenCat?.name
                draft.targetThreadId = destThreadId
                let outcome = await store.sendAndAwait(
                    "",
                    notes: [draft.outgoing],
                    noteSnapshots: [draft],
                    mentions: chosenCat.map { [$0.id] },
                    returnToComposerOnRefusal: false
                )
                switch outcome {
                case .admitted:
                    store.removeDraftNote(id: draft.id)
                    unsentDraftByAnnotationId.removeValue(forKey: draft.annotationId)
                    closePaper(preserveDraft: false)
                    Task { await refreshAnnotationsOnly() }
                case .unsettled(let reason):
                    // Moved into the conversation outbox for retry; drop the held chip so the user cannot double-send.
                    store.removeDraftNote(id: draft.id)
                    unsentDraftByAnnotationId.removeValue(forKey: draft.annotationId)
                    closePaper(preserveDraft: false)
                    toast = reason.isEmpty ? app.todo.t("workNotePaperCopy.uncertain") : reason
                case .refused(let reason), .canceled(let reason), .localSaveFailed(let reason):
                    store.stageNote(draft)
                    unsentDraftByAnnotationId[draft.annotationId] = trimmed
                    paperSubject = .held(draft, annotation: ann, localImage: localImg ?? draft.picture.flatMap { pictureLocalImages[$0.snapshotId] })
                    paperError = reason.isEmpty ? app.todo.t("noteDestinationCopy.notSent") : reason
                case .removed:
                    store.removeDraftNote(id: draft.id)
                    unsentDraftByAnnotationId.removeValue(forKey: draft.annotationId)
                    closePaper(preserveDraft: false)
                }

            case .existing(let ann, let localImg):
                guard let client = app.client else {
                    paperError = AppModel.describe(GatewayError.notPaired)
                    return
                }
                do {
                    let resp = try await client.replyWorkAnnotation(
                        work.contentRef,
                        annotationId: ann.id,
                        body: trimmed,
                        reviewId: reviewId,
                        revision: activeRevision,
                        threadId: destThreadId,
                        kind: effectiveKind,
                        operationId: opId
                    )
                    guard app.isCurrent(client) else { return }
                    reviewId = resp.reviewId
                    annotations = resp.annotations
                    let updatedAnn = resp.annotation ?? resp.annotations.first(where: { $0.id == ann.id }) ?? ann
                    let replyDraft = makeDraftNote(
                        reviewId: resp.reviewId,
                        annotation: updatedAnn,
                        replyId: resp.reply?.id,
                        body: trimmed,
                        chosenCat: chosenCat,
                        targetThreadId: destThreadId
                    )

                    let outcome = await store.sendAndAwait(
                        "",
                        notes: [replyDraft.outgoing],
                        noteSnapshots: [replyDraft],
                        mentions: chosenCat.map { [$0.id] },
                        returnToComposerOnRefusal: false
                    )
                    switch outcome {
                    case .admitted:
                        unsentDraftByAnnotationId.removeValue(forKey: ann.id)
                        paperDraftText = ""
                        paperOperationId = UUID().uuidString.lowercased()
                        paperAttemptedBody = nil
                        paperSubject = .existing(updatedAnn, localImage: localImg)
                        Task { await refreshAnnotationsOnly() }
                    case .unsettled(let reason):
                        // Still in outbox waiting for retry; close paper without staging a duplicate chip.
                        unsentDraftByAnnotationId.removeValue(forKey: ann.id)
                        closePaper(preserveDraft: false)
                        toast = reason.isEmpty ? app.todo.t("workNotePaperCopy.uncertain") : reason
                    case .refused(let reason), .canceled(let reason), .localSaveFailed(let reason):
                        // Reply is already saved on the ledger; hold it as a chip carrying `replyId` so the user can retry sending it.
                        store.stageNote(replyDraft)
                        unsentDraftByAnnotationId[ann.id] = trimmed
                        paperDraftText = trimmed
                        paperOperationId = UUID().uuidString.lowercased()
                        paperAttemptedBody = nil
                        paperSubject = .held(replyDraft, annotation: updatedAnn, localImage: localImg)
                        paperError = reason.isEmpty ? app.todo.t("noteDestinationCopy.notSent") : reason
                    case .removed:
                        unsentDraftByAnnotationId.removeValue(forKey: ann.id)
                        closePaper(preserveDraft: false)
                    }
                } catch {
                    app.handle(error)
                    paperError = AppModel.describe(error)
                }
            }
        }
    }

    private func handlePaperToggleResolve(_ resolved: Bool) {
        guard !paperBusy, case .existing(let ann, let localImg) = paperSubject, let client = app.client else { return }
        paperBusy = true
        paperError = nil
        Task {
            defer { paperBusy = false }
            do {
                let resp = try await client.setWorkAnnotationState(
                    work.contentRef,
                    annotationId: ann.id,
                    resolved: resolved,
                    reviewId: reviewId,
                    revision: activeRevision,
                    threadId: noteTargetThreadId,
                    kind: effectiveKind
                )
                guard app.isCurrent(client) else { return }
                reviewId = resp.reviewId
                annotations = resp.annotations
                if let updated = resp.annotation ?? resp.annotations.first(where: { $0.id == ann.id }) {
                    paperSubject = .existing(updated, localImage: localImg)
                }
            } catch {
                app.handle(error)
                paperError = AppModel.describe(error)
            }
        }
    }

    private func saveNewAnnotationFromPaper(
        subject: WorkNotePaperSubject,
        body: String,
        operationId: String
    ) async throws -> (reviewId: String, annotation: WorkAnnotation, localImage: UIImage?) {
        guard let client = app.client else { throw GatewayError.notPaired }
        switch subject {
        case .newText(let sel):
            let resp = try await client.createWorkAnnotation(
                work.contentRef,
                revision: activeRevision,
                threadId: noteTargetThreadId,
                kind: effectiveKind,
                quote: sel.quote,
                prefix: sel.prefix.isEmpty ? nil : sel.prefix,
                suffix: sel.suffix.isEmpty ? nil : sel.suffix,
                body: body,
                operationId: operationId
            )
            guard app.isCurrent(client), let created = resp.annotation ?? resp.annotations.last else {
                throw GatewayError.decoding("Missing created annotation")
            }
            reviewId = resp.reviewId
            annotations = resp.annotations
            return (resp.reviewId, created, nil)

        case .newPicture(let name, let index, let tag, let fp, _, _, let region, let localImg):
            guard let snapBase64 = openedPicture?.snapshotBase64, !snapBase64.isEmpty else {
                throw GatewayError.http(status: 400, code: "bad_picture", message: app.todo.t("htmlWorkPictureCopy.captureFailed"))
            }
            let payload = CreateWorkPicturePayload(
                name: name,
                index: index,
                tag: tag,
                fingerprint: fp,
                snapshotData: snapBase64,
                region: region
            )
            let resp = try await client.createWorkPictureAnnotation(
                work.contentRef,
                revision: activeRevision,
                threadId: noteTargetThreadId,
                kind: effectiveKind,
                picture: payload,
                body: body,
                operationId: operationId
            )
            guard app.isCurrent(client), let created = resp.annotation ?? resp.annotations.last else {
                throw GatewayError.decoding("Missing created picture annotation")
            }
            reviewId = resp.reviewId
            annotations = resp.annotations
            return (resp.reviewId, created, localImg)

        default:
            throw GatewayError.decoding("Unexpected subject for new annotation")
        }
    }

    private func fulfillPendingFocusIfReady() async {
        guard let focusId = pendingFocusAnnotationId else { return }
        guard !annotations.isEmpty else { return }
        if effectiveKind == .html && !webViewReady { return }
        pendingFocusAnnotationId = nil
        if let target = annotations.first(where: { $0.id == focusId }) {
            await focusAnnotation(target)
        }
    }

    private func focusAnnotation(_ ann: WorkAnnotation) async {
        if let pic = ann.picture {
            if effectiveKind == .html, webViewReady {
                let matched = await webBridge.matchPictureNote(
                    pictureIndex: pic.index,
                    pictureName: pic.name,
                    fingerprint: pic.fingerprint,
                    otherVersion: ann.ownerRevision != activeRevision
                )
                if let matched, matched.status == .here,
                   let captured = await webBridge.capturePicture(domIndex: matched.index) {
                    webBridge.scrollToPicture(domIndex: matched.index)
                    openPictureViewer(captured, initialTool: nil, focusAnnotationId: ann.id)
                    openPaper(for: ann, localImage: captured.image, changedOnCurrent: false)
                    return
                }
            }
            // Picture changed or absent on this revision: open its frozen snapshot read-only without stamping rings on the new picture.
            let historical = OpenedWorkPicture(
                index: pic.index,
                name: pic.name,
                tag: pic.tag,
                fingerprint: pic.fingerprint,
                width: pic.width,
                height: pic.height,
                snapshotBase64: nil,
                snapshotSrc: pic.snapshotSrc,
                image: pictureLocalImages[pic.snapshotId],
                captureFailed: false,
                readOnly: true
            )
            openPictureViewer(historical, initialTool: nil, focusAnnotationId: ann.id)
            openPaper(for: ann, localImage: historical.image, changedOnCurrent: ann.ownerRevision != activeRevision)
        } else {
            closePictureViewer()
            if effectiveKind == .html {
                scrollToPinId = ann.id
            }
            openPaper(for: ann, localImage: nil, changedOnCurrent: false)
        }
    }

    // MARK: Data Loading & Actions

    private func refreshAnnotationsOnly() async {
        guard let client = app.client, work.contentRef.hasPrefix("work:") else { return }
        if let annResp = try? await client.workAnnotations(work.contentRef, revision: activeRevision, threadId: effectiveThreadId, kind: effectiveKind),
           app.isCurrent(client) {
            reviewId = annResp.reviewId
            annotationsAuthor = annResp.author
            annotations = annResp.annotations
        }
    }

    private func loadAll(revision: Int) async {
        guard let client = app.client else { return }
        loadGeneration += 1
        let gen = loadGeneration
        contentLoading = true
        contentError = nil
        textContent = nil
        imageContent = nil
        annotations = []
        webViewReady = false
        pagePictures = []

        defer {
            if gen == loadGeneration { contentLoading = false }
        }

        // 1. Ensure routable cats catalog is populated before the user opens any Note Paper,
        //    and load metadata & revisions list (passing threadId & kind so HTML works route via /api/works/command).
        if app.mentionCats.isEmpty {
            Task { await app.refreshCats() }
        }
        var loadedDetail: WorkDetail?
        do {
            let fetched = try await client.workDetail(
                work.contentRef,
                revision: revision,
                threadId: effectiveThreadId,
                kind: effectiveKind
            )
            guard app.isCurrent(client), gen == loadGeneration else { return }
            detail = fetched
            loadedDetail = fetched
        } catch is CancellationError {
            return
        } catch {
            guard app.isCurrent(client), gen == loadGeneration else { return }
            app.handle(error)
            if detail == nil {
                contentError = app.todo.t("workspaceV3Copy.worksUnavailable")
                return
            }
        }

        let kind = loadedDetail?.kind ?? effectiveKind
        let tid = loadedDetail?.threadId ?? effectiveThreadId

        // 2. Load read-only annotations in parallel with HTML/image content (never auto-downloads video!).
        async let annotationsTask: WorkAnnotationsResponse? = {
            guard work.contentRef.hasPrefix("work:") else { return nil }
            return try? await client.workAnnotations(work.contentRef, revision: revision, threadId: tid, kind: kind)
        }()

        switch kind {
        case .source: return
        case .document, .html:
            do {
                let (data, _) = try await client.workContent(work.contentRef, revision: revision, threadId: tid, kind: kind)
                guard app.isCurrent(client), gen == loadGeneration else { return }
                if let text = String(data: data, encoding: .utf8) ?? String(data: data, encoding: .isoLatin1) {
                    textContent = text
                } else {
                    contentError = app.todo.t("workspaceV3Copy.worksUnavailable")
                }
            } catch is CancellationError {
                return
            } catch {
                guard app.isCurrent(client), gen == loadGeneration else { return }
                app.handle(error)
                contentError = app.todo.t("workspaceV3Copy.worksUnavailable")
            }

        case .image:
            do {
                let (data, _) = try await client.workContent(work.contentRef, revision: revision, threadId: tid, kind: .image)
                guard app.isCurrent(client), gen == loadGeneration else { return }
                if let image = UIImage(data: data) {
                    imageContent = image
                } else {
                    contentError = String(ui: "这张图片无法解码")
                }
            } catch is CancellationError {
                return
            } catch {
                guard app.isCurrent(client), gen == loadGeneration else { return }
                app.handle(error)
                contentError = String(ui: "没能打开这张图片：\(AppModel.describe(error))")
            }

        case .video:
            // Video stays on cover poster until user taps Play.
            break
        }

        if let annResp = await annotationsTask, gen == loadGeneration {
            reviewId = annResp.reviewId
            annotationsAuthor = annResp.author
            annotations = annResp.annotations
            await fulfillPendingFocusIfReady()
        }
    }

    private func quoteIntoConversation(excerpt: String) {
        guard let store = ensureStore(for: noteTargetThreadId) else {
            toast = String(ui: "这件作品没有关联的来源对话")
            return
        }
        store.insertWorkQuote(workTitle: effectiveTitle, revision: activeRevision, excerpt: excerpt)
        showChatSheet = true
    }
}

// MARK: - HTML Work WKWebView + Native Selection Menu + Red Pins + Picture Bridge

struct WebSelectionPayload: Identifiable, Equatable {
    let id = UUID()
    let quote: String
    let prefix: String
    let suffix: String
}

struct PictureLongPressAnchor: Identifiable, Equatable {
    let id = UUID()
    let clientX: CGFloat
    let clientY: CGFloat
    let picture: OpenedWorkPicture
}

/// Bridge controller allowing `WorkViewerScreen` to invoke async picture inspection, matching, and capture in WKWebView.
@MainActor
final class HTMLWorkWebBridge {
    weak var webView: WKWebView?

    func inspectPictures() async -> [WorkPictureCandidate] {
        guard let webView else { return [] }
        guard let raw = try? await webView.evaluateJavaScript("window.__catcafeInspectPictures && window.__catcafeInspectPictures()"),
              let list = raw as? [[String: Any]] else { return [] }
        return list.compactMap { item in
            guard let index = item["index"] as? Int, let name = item["name"] as? String else { return nil }
            let fp = item["fingerprint"] as? String
            return WorkPictureCandidate(index: index, name: name, fingerprint: fp)
        }
    }

    func matchPictureNote(
        pictureIndex: Int,
        pictureName: String,
        fingerprint: String?,
        otherVersion: Bool
    ) async -> (index: Int, status: WorkPictureMatchStatus)? {
        guard let webView else { return nil }
        struct Query: Encodable {
            let pictureIndex: Int
            let pictureName: String
            let fingerprint: String?
            let otherVersion: Bool
        }
        guard let data = try? JSONEncoder().encode(Query(
            pictureIndex: pictureIndex,
            pictureName: pictureName,
            fingerprint: fingerprint,
            otherVersion: otherVersion
        )), let json = String(data: data, encoding: .utf8) else { return nil }
        guard let raw = try? await webView.evaluateJavaScript("window.__catcafeMatchPictureNote && window.__catcafeMatchPictureNote(\(json))"),
              let dict = raw as? [String: Any],
              let idx = dict["index"] as? Int,
              let statusStr = dict["status"] as? String else { return nil }
        return (idx, statusStr == "changed" ? .changed : .here)
    }

    func capturePicture(domIndex: Int) async -> OpenedWorkPicture? {
        guard let webView else { return nil }
        guard let raw = try? await webView.callAsyncJavaScript(
            "return window.__catcafeCapturePicture ? await window.__catcafeCapturePicture(idx) : null;",
            arguments: ["idx": domIndex],
            in: nil,
            contentWorld: .page
        ), let dict = raw as? [String: Any] else { return nil }
        return HTMLWorkWebView.parsePicturePayload(dict)
    }

    func scrollToPicture(domIndex: Int) {
        webView?.evaluateJavaScript("window.__catcafeScrollToPicture && window.__catcafeScrollToPicture(\(domIndex))", completionHandler: nil)
    }

    func setBottomOcclusion(_ height: CGFloat) {
        guard let scrollView = webView?.scrollView else { return }
        let target = max(0, height)
        if abs(scrollView.contentInset.bottom - target) > 1 {
            scrollView.contentInset.bottom = target
        }
    }
}

/// Subclass of `WKWebView` that inserts localized 「Comment」 and 「Quote to chat」 beside 「Copy」 in the native iOS edit menu.
final class AnnotatableWKWebView: WKWebView {
    var annotateTitle: String = "Comment"
    var quoteTitle: String = "Quote to chat"
    var onAnnotateSelection: (() -> Void)?
    var onQuoteSelection: (() -> Void)?

    override func buildMenu(with builder: any UIMenuBuilder) {
        super.buildMenu(with: builder)
        // iOS text selection callout bar uses `.context` (WWDC22 10071).
        guard builder.system == .context else { return }
        let annotate = UIAction(title: annotateTitle, image: UIImage(systemName: "pin.fill")) { [weak self] _ in
            self?.onAnnotateSelection?()
        }
        let quote = UIAction(title: quoteTitle, image: UIImage(systemName: "quote.bubble")) { [weak self] _ in
            self?.onQuoteSelection?()
        }
        let menu = UIMenu(title: "", options: .displayInline, children: [annotate, quote])
        if builder.menu(for: .standardEdit) != nil {
            builder.insertSibling(menu, beforeMenu: .standardEdit)
        } else {
            builder.insertChild(menu, atStartOfMenu: .root)
        }
    }
}

private final class WeakScriptMessageHandler: NSObject, WKScriptMessageHandler {
    weak var target: (any WKScriptMessageHandler)?
    init(_ target: any WKScriptMessageHandler) { self.target = target }
    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        target?.userContentController(userContentController, didReceive: message)
    }
}

struct HTMLWorkWebView: UIViewRepresentable {
    let html: String
    let revisionKey: String
    let activeRevision: Int
    let annotations: [WorkAnnotation]
    let heldAnnotationIds: Set<String>
    let annotateMenuTitle: String
    let quoteMenuTitle: String
    let pinLabel: (Int) -> String
    let bridge: HTMLWorkWebBridge
    @Binding var scrollToPinId: String?
    var onReady: () -> Void
    var onAnnotate: (WebSelectionPayload) -> Void
    var onQuoteToChat: (WebSelectionPayload) -> Void
    var onPinTap: (String) -> Void
    var onPictureTap: (OpenedWorkPicture) -> Void
    var onPictureLongPress: (PictureLongPressAnchor) -> Void

    static func parsePicturePayload(_ dict: [String: Any]) -> OpenedWorkPicture? {
        guard let index = dict["index"] as? Int,
              let name = dict["name"] as? String else { return nil }
        let tagStr = (dict["tag"] as? String) ?? "img"
        let tag = WorkPictureTag(rawValue: tagStr) ?? .img
        let fp = dict["fingerprint"] as? String
        let width = (dict["width"] as? Int) ?? Int((dict["width"] as? Double) ?? 1)
        let height = (dict["height"] as? Int) ?? Int((dict["height"] as? Double) ?? 1)
        let captureFailed = (dict["captureFailed"] as? Bool) ?? false
        let rawSrc = dict["rawSrc"] as? String
        var base64: String?
        var image: UIImage?
        if let dataUrl = dict["dataUrl"] as? String,
           let comma = dataUrl.firstIndex(of: ",") {
            let b64 = String(dataUrl[dataUrl.index(after: comma)...])
            if let data = Data(base64Encoded: b64), let decoded = UIImage(data: data) {
                base64 = b64
                image = decoded
            }
        }
        return OpenedWorkPicture(
            index: index,
            name: name,
            tag: tag,
            fingerprint: fp,
            width: max(1, width),
            height: max(1, height),
            snapshotBase64: base64,
            snapshotSrc: captureFailed ? rawSrc : nil,
            image: image,
            captureFailed: captureFailed || (image == nil),
            readOnly: false
        )
    }

    func makeCoordinator() -> Coordinator { Coordinator(self) }

    func makeUIView(context: Context) -> AnnotatableWKWebView {
        let controller = WKUserContentController()
        // Record interactive click/touch listeners BEFORE any page script runs so web clicks stay with the page.
        controller.addUserScript(WKUserScript(
            source: WorkPictureBridge.listenerRecorderScript,
            injectionTime: .atDocumentStart,
            forMainFrameOnly: true
        ))
        controller.addUserScript(WKUserScript(source: Self.bridgeScript, injectionTime: .atDocumentEnd, forMainFrameOnly: true))
        if !WorkPictureBridge.bridgeScript.isEmpty {
            controller.addUserScript(WKUserScript(source: WorkPictureBridge.bridgeScript, injectionTime: .atDocumentEnd, forMainFrameOnly: true))
        }
        let zoom = context.environment.dynamicTypeSize.pageZoom
        controller.addUserScript(PageZoom.over(zoom))
        controller.add(WeakScriptMessageHandler(context.coordinator), name: "catcafe")
        context.coordinator.videoFullScreen = WebVideoFullScreen.watch(controller)

        let config = WKWebViewConfiguration()
        config.userContentController = controller
        config.allowsInlineMediaPlayback = true

        let webView = AnnotatableWKWebView(frame: .zero, configuration: config)
        webView.annotateTitle = annotateMenuTitle
        webView.quoteTitle = quoteMenuTitle
        webView.navigationDelegate = context.coordinator
        webView.isOpaque = false
        webView.backgroundColor = .white
        webView.scrollView.contentInsetAdjustmentBehavior = .automatic
        webView.onAnnotateSelection = { [weak coordinator = context.coordinator, weak webView] in
            guard let coordinator, let webView else { return }
            coordinator.extractSelection(in: webView, action: .annotate)
        }
        webView.onQuoteSelection = { [weak coordinator = context.coordinator, weak webView] in
            guard let coordinator, let webView else { return }
            coordinator.extractSelection(in: webView, action: .quote)
        }
        bridge.webView = webView

        context.coordinator.zoom = zoom
        context.coordinator.loadedKey = revisionKey
        context.coordinator.loadedHTML = html
        let pages = PlainHTTPBlock.pages(on: controller) { [weak webView] page in
            webView?.load(Data(page.utf8), mimeType: "text/html", characterEncodingName: "utf-8", baseURL: URL(string: "about:blank")!)
        }
        context.coordinator.pages = pages
        pages.show(html)
        return webView
    }

    func updateUIView(_ webView: AnnotatableWKWebView, context: Context) {
        let c = context.coordinator
        c.parent = self
        bridge.webView = webView
        webView.annotateTitle = annotateMenuTitle
        webView.quoteTitle = quoteMenuTitle
        let zoom = context.environment.dynamicTypeSize.pageZoom
        if c.zoom != zoom {
            c.zoom = zoom
            PageZoom.set(zoom, on: webView)
        }
        if c.loadedKey != revisionKey || c.loadedHTML != html {
            c.loadedKey = revisionKey
            c.loadedHTML = html
            c.isReady = false
            c.pages?.show(html)
        } else if !(c.pages?.isRuled ?? true) {
            c.pages?.retry()
        } else if c.isReady {
            c.syncAnnotations(in: webView, annotations: annotations, heldIds: heldAnnotationIds, activeRevision: activeRevision)
            if let pinId = scrollToPinId {
                c.scrollToPin(pinId, in: webView)
                DispatchQueue.main.async { self.scrollToPinId = nil }
            }
        }
    }

    static func dismantleUIView(_ webView: AnnotatableWKWebView, coordinator: Coordinator) {
        webView.configuration.userContentController.removeScriptMessageHandler(forName: "catcafe")
        coordinator.videoFullScreen?.stop(webView.configuration.userContentController)
        webView.navigationDelegate = nil
    }

    final class Coordinator: NSObject, WKNavigationDelegate, WKScriptMessageHandler {
        enum SelectionAction { case annotate, quote }

        var parent: HTMLWorkWebView
        var zoom: CGFloat = 1
        var loadedKey: String = ""
        var loadedHTML: String = ""
        /// Loads behind the plain-http rule (`PlainHTTPBlock`): nothing before it is on.
        var pages: RuledPageLoader<WKContentRuleList>?
        var videoFullScreen: WebVideoFullScreen?
        var isReady = false
        private var lastSyncSignature: Int?

        init(_ parent: HTMLWorkWebView) { self.parent = parent }

        func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
            videoFullScreen?.reset()
        }

        func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
            isReady = true
            PageZoom.set(zoom, on: webView) // the size may have changed since the view was made
            lastSyncSignature = nil
            syncAnnotations(in: webView, annotations: parent.annotations, heldIds: parent.heldAnnotationIds, activeRevision: parent.activeRevision)
            Task { @MainActor in self.parent.onReady() }
        }

        func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction, decisionHandler: @escaping @MainActor (WKNavigationActionPolicy) -> Void) {
            if navigationAction.navigationType == .linkActivated, let url = navigationAction.request.url {
                if url.scheme == "http" || url.scheme == "https" {
                    UIApplication.shared.open(url)
                }
                decisionHandler(.cancel)
                return
            }
            decisionHandler(.allow)
        }

        func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
            guard message.name == "catcafe",
                  let dict = message.body as? [String: Any],
                  let type = dict["type"] as? String else { return }
            switch type {
            case "pinTap":
                if let id = dict["id"] as? String {
                    Task { @MainActor in self.parent.onPinTap(id) }
                }
            case "pictureTap":
                if let picDict = dict["picture"] as? [String: Any],
                   let parsed = HTMLWorkWebView.parsePicturePayload(picDict) {
                    Task { @MainActor in self.parent.onPictureTap(parsed) }
                }
            case "pictureLongPress":
                if let picDict = dict["picture"] as? [String: Any],
                   let parsed = HTMLWorkWebView.parsePicturePayload(picDict) {
                    let cx: CGFloat = (dict["clientX"] as? Double).map { CGFloat($0) } ?? 160
                    let cy: CGFloat = (dict["clientY"] as? Double).map { CGFloat($0) } ?? 200
                    let anchor = PictureLongPressAnchor(clientX: cx, clientY: cy, picture: parsed)
                    Task { @MainActor in self.parent.onPictureLongPress(anchor) }
                }
            default:
                break
            }
        }

        func extractSelection(in webView: WKWebView, action: SelectionAction) {
            webView.evaluateJavaScript("window.__catcafeExtractSelection && window.__catcafeExtractSelection()") { [weak self] result, _ in
                guard let self, let dict = result as? [String: Any],
                      let quote = dict["quote"] as? String, !quote.isEmpty else { return }
                let prefix = dict["prefix"] as? String ?? ""
                let suffix = dict["suffix"] as? String ?? ""
                let payload = WebSelectionPayload(quote: quote, prefix: prefix, suffix: suffix)
                Task { @MainActor in
                    switch action {
                    case .annotate: self.parent.onAnnotate(payload)
                    case .quote: self.parent.onQuoteToChat(payload)
                    }
                }
            }
        }

        func syncAnnotations(in webView: WKWebView, annotations: [WorkAnnotation], heldIds: Set<String>, activeRevision: Int) {
            var hasher = Hasher()
            hasher.combine(annotations)
            hasher.combine(heldIds)
            hasher.combine(activeRevision)
            let sig = hasher.finalize()
            guard sig != lastSyncSignature else { return }
            lastSyncSignature = sig

            struct TextPinPayload: Encodable {
                let id: String
                let index: Int
                let quote: String
                let prefix: String
                let suffix: String
                let resolved: Bool
                let label: String
            }
            let textPins = annotations.filter { $0.picture == nil }.map {
                TextPinPayload(
                    id: $0.id,
                    index: $0.index,
                    quote: $0.quote,
                    prefix: $0.prefix ?? "",
                    suffix: $0.suffix ?? "",
                    resolved: $0.resolved,
                    label: parent.pinLabel($0.index)
                )
            }
            if let data = try? JSONEncoder().encode(textPins),
               let json = String(data: data, encoding: .utf8) {
                webView.evaluateJavaScript("window.__catcafeRenderPins && window.__catcafeRenderPins(\(json))", completionHandler: nil)
            }

            struct PictureRingPayload: Encodable {
                let id: String
                let ownerRevision: Int
                let resolved: Bool
                let held: Bool
                let picture: WorkAnnotationPicture
            }
            let pictureRings = annotations.compactMap { ann -> PictureRingPayload? in
                guard let pic = ann.picture else { return nil }
                return PictureRingPayload(
                    id: ann.id,
                    ownerRevision: ann.ownerRevision,
                    resolved: ann.resolved,
                    held: heldIds.contains(ann.id),
                    picture: pic
                )
            }
            if let data = try? JSONEncoder().encode(pictureRings),
               let json = String(data: data, encoding: .utf8) {
                webView.evaluateJavaScript("window.__catcafeRenderPictureRings && window.__catcafeRenderPictureRings(\(json), \(activeRevision))", completionHandler: nil)
            }
        }

        func scrollToPin(_ id: String, in webView: WKWebView) {
            guard let data = try? JSONEncoder().encode(id), let literal = String(data: data, encoding: .utf8) else { return }
            webView.evaluateJavaScript("window.__catcafeScrollToPin && window.__catcafeScrollToPin(\(literal))", completionHandler: nil)
        }
    }

    private static let bridgeScript = """
    (function() {
      if (window.__catcafeBridgeInstalled) return;
      window.__catcafeBridgeInstalled = true;

      var style = document.createElement('style');
      style.setAttribute('data-cat-cafe-work-annotation-bridge', '');
      style.textContent = [
        'body { padding-bottom: 56px !important; -webkit-user-select: text; user-select: text; }',
        '.cc-pin-hl { background: rgba(176, 95, 69, 0.14); border-bottom: 1.5px solid rgba(176, 95, 69, 0.65); border-radius: 2px; }',
        '.cc-pin-hl.cc-pin-flash { background: rgba(176, 95, 69, 0.34); transition: background 0.6s ease; }',
        '.cc-pin-badge { display: inline-flex; align-items: center; justify-content: center; width: 20px; height: 20px; margin-left: 3px; border-radius: 999px; border: 1.5px solid #fff; background: #B05F45; color: #fff; font: 700 11px/1 -apple-system, sans-serif; vertical-align: middle; box-shadow: 0 1px 4px rgba(0,0,0,0.22); padding: 0; cursor: pointer; }',
        '.cc-pin-badge.cc-resolved { background: #8A867E; }'
      ].join('\\n');
      // WebKit can render missing glyphs in a Chinese page using only the
      // system stack. Keep authored typefaces and traditional Chinese intact.
      var stack = document.body && getComputedStyle(document.body).fontFamily;
      if (stack && /^(?:-apple-system|system-ui)(?:, *sans-serif)?$/i.test(stack.replace(/['"]/g, '')) &&
          /^(?:zh|zh-Hans|zh-CN|zh-Hans-CN)$/i.test(document.documentElement.lang)) {
        style.textContent += '\\nbody { font-family: "PingFang SC", -apple-system, sans-serif; }';
      }
      document.head && document.head.appendChild(style);

      function collapse(s) {
        return String(s || '').replace(/\\s+/g, ' ').trim();
      }

      var BLOCK_TAGS = {
        ADDRESS: 1, ARTICLE: 1, ASIDE: 1, BLOCKQUOTE: 1, DD: 1, DETAILS: 1, DIALOG: 1, DIV: 1,
        DL: 1, DT: 1, FIELDSET: 1, FIGCAPTION: 1, FIGURE: 1, FOOTER: 1, FORM: 1, H1: 1, H2: 1,
        H3: 1, H4: 1, H5: 1, H6: 1, HEADER: 1, HGROUP: 1, HR: 1, LI: 1, MAIN: 1, NAV: 1, OL: 1,
        P: 1, PRE: 1, SECTION: 1, TABLE: 1, TBODY: 1, TD: 1, TFOOT: 1, TH: 1, THEAD: 1, TR: 1, UL: 1
      };

      // Single canonical text index shared by BOTH selection extraction and pin anchoring:
      // excludes injected `.cc-pin-badge` elements, bridge overlays, AND `<svg>` subtrees (so painting
      // text-pin highlight spans never mutates an SVG's DOM and never changes its picture fingerprint!).
      function buildCleanIndex() {
        var chars = [];
        var map = [];
        var lastWasSpace = true;

        function pushSeparator() {
          if (chars.length > 0 && !lastWasSpace) {
            chars.push(' ');
            map.push(null);
            lastWasSpace = true;
          }
        }

        function walk(node) {
          if (!node) return;
          if (node.nodeType === 1) {
            var tag = node.tagName ? node.tagName.toUpperCase() : '';
            if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'NOSCRIPT' || tag === 'SVG') return;
            if (node.classList && node.classList.contains('cc-pin-badge')) return;
            if (node.hasAttribute && node.hasAttribute('data-cat-cafe-work-annotation-bridge')) return;
            if (tag === 'BR') {
              pushSeparator();
              return;
            }
            var isBlock = Boolean(BLOCK_TAGS[tag]);
            if (isBlock) pushSeparator();
            for (var child = node.firstChild; child; child = child.nextSibling) {
              walk(child);
            }
            if (isBlock) pushSeparator();
            return;
          }
          if (node.nodeType === 3) {
            var val = node.nodeValue || '';
            for (var j = 0; j < val.length; j++) {
              var ch = val[j];
              if (/\\s/.test(ch)) {
                if (chars.length > 0 && !lastWasSpace) {
                  chars.push(' ');
                  map.push({ node: node, offset: j });
                  lastWasSpace = true;
                }
              } else {
                chars.push(ch);
                map.push({ node: node, offset: j });
                lastWasSpace = false;
              }
            }
          }
        }

        if (document.body) walk(document.body);
        while (chars.length > 0 && chars[chars.length - 1] === ' ') {
          chars.pop();
          map.pop();
        }
        return { text: chars.join(''), map: map };
      }

      window.__catcafeExtractSelection = function() {
        var sel = window.getSelection();
        if (!sel || sel.rangeCount === 0) return null;
        var range = sel.getRangeAt(0);
        if (range.collapsed) return null;

        var indexed = buildCleanIndex();
        var startIdx = -1;
        var endIdx = -1;
        for (var i = 0; i < indexed.map.length; i++) {
          var pos = indexed.map[i];
          if (!pos) continue;
          try {
            if (range.comparePoint(pos.node, pos.offset) >= 0 && range.comparePoint(pos.node, pos.offset + 1) <= 0) {
              if (startIdx < 0) startIdx = i;
              endIdx = i + 1;
            }
          } catch (_) {}
        }
        if (startIdx < 0 || endIdx <= startIdx) return null;

        // Trim leading/trailing synthetic or whitespace characters from selection bounds.
        while (startIdx < endIdx && indexed.text[startIdx] === ' ') startIdx++;
        while (endIdx > startIdx && indexed.text[endIdx - 1] === ' ') endIdx--;
        if (endIdx <= startIdx) return null;

        var quote = indexed.text.slice(startIdx, endIdx);
        if (!quote) return null;
        if (quote.length > 1000) {
          quote = quote.slice(0, 1000);
          endIdx = startIdx + quote.length;
        }
        var prefix = indexed.text.slice(Math.max(0, startIdx - 64), startIdx).trim();
        var suffix = indexed.text.slice(endIdx, Math.min(indexed.text.length, endIdx + 64)).trim();
        return { quote: quote, prefix: prefix, suffix: suffix };
      };

      function clearPins() {
        document.querySelectorAll('.cc-pin-badge').forEach(function(el) { el.remove(); });
        document.querySelectorAll('.cc-pin-hl').forEach(function(el) {
          var parent = el.parentNode;
          if (!parent) return;
          while (el.firstChild) parent.insertBefore(el.firstChild, el);
          parent.removeChild(el);
          parent.normalize();
        });
      }

      function findQuoteIndex(text, quote, prefix, suffix) {
        if (!quote) return -1;
        var matches = [];
        var pos = 0;
        while ((pos = text.indexOf(quote, pos)) !== -1) {
          matches.push(pos);
          pos += Math.max(1, quote.length);
        }
        if (matches.length === 0) return -1;
        if (matches.length === 1) return matches[0];
        var best = -1;
        var bestScore = -1;
        var tieCount = 0;
        for (var i = 0; i < matches.length; i++) {
          var m = matches[i];
          var score = 0;
          if (prefix) {
            var before = text.slice(Math.max(0, m - prefix.length - 4), m).trim();
            if (before.endsWith(prefix)) {
              score += prefix.length;
            } else if (before.length > 0 && prefix.endsWith(before) && m <= prefix.length + 4) {
              score += before.length;
            }
          }
          if (suffix) {
            var after = text.slice(m + quote.length, m + quote.length + suffix.length + 4).trim();
            if (after.startsWith(suffix)) {
              score += suffix.length;
            } else if (after.length > 0 && suffix.startsWith(after) && (m + quote.length + suffix.length + 4) >= text.length) {
              score += after.length;
            }
          }
          if (score > bestScore) {
            bestScore = score;
            best = m;
            tieCount = 1;
          } else if (score === bestScore) {
            tieCount++;
          }
        }
        // Ambiguous repeated quote without disambiguating context: do not silently jump to the first match.
        if (bestScore <= 0 || tieCount > 1) return -1;
        return best;
      }

      window.__catcafeRenderPins = function(annotations) {
        clearPins();
        if (!Array.isArray(annotations) || annotations.length === 0) return;
        for (var k = 0; k < annotations.length; k++) {
          var ann = annotations[k];
          var quote = collapse(ann.quote);
          if (!quote) continue;
          var indexed = buildCleanIndex();
          var start = findQuoteIndex(indexed.text, quote, collapse(ann.prefix), collapse(ann.suffix));
          if (start < 0) continue;
          var end = Math.min(indexed.map.length - 1, start + quote.length - 1);

          // Group real character positions by text node so cross-paragraph selections highlight cleanly.
          var segments = [];
          for (var idx = start; idx <= end; idx++) {
            var p = indexed.map[idx];
            if (!p) continue;
            var prevSeg = segments.length > 0 ? segments[segments.length - 1] : null;
            if (prevSeg && prevSeg.node === p.node) {
              prevSeg.endOffset = p.offset + 1;
            } else {
              segments.push({ node: p.node, startOffset: p.offset, endOffset: p.offset + 1 });
            }
          }
          if (segments.length === 0) continue;

          try {
            var badge = document.createElement('button');
            badge.type = 'button';
            badge.className = 'cc-pin-badge' + (ann.resolved ? ' cc-resolved' : '');
            badge.setAttribute('data-cat-cafe-work-annotation-bridge', '');
            badge.setAttribute('data-pin-id', ann.id);
            badge.setAttribute('aria-label', ann.label || ('Comment ' + String(ann.index || (k + 1))));
            badge.textContent = String(ann.index || (k + 1));
            (function(pinId) {
              badge.addEventListener('click', function(ev) {
                ev.preventDefault();
                ev.stopPropagation();
                window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.catcafe &&
                  window.webkit.messageHandlers.catcafe.postMessage({ type: 'pinTap', id: pinId });
              });
            })(ann.id);

            // Wrap segments in reverse order so splitting text nodes never shifts earlier offsets.
            var lastSpan = null;
            for (var s = segments.length - 1; s >= 0; s--) {
              var seg = segments[s];
              var len = (seg.node.nodeValue || '').length;
              var clampedStart = Math.max(0, Math.min(len, seg.startOffset));
              var clampedEnd = Math.max(clampedStart, Math.min(len, seg.endOffset));
              if (clampedEnd <= clampedStart) continue;
              var segRange = document.createRange();
              segRange.setStart(seg.node, clampedStart);
              segRange.setEnd(seg.node, clampedEnd);
              var span = document.createElement('span');
              span.className = 'cc-pin-hl';
              span.setAttribute('data-hl-id', ann.id);
              segRange.surroundContents(span);
              if (!lastSpan) lastSpan = span;
            }
            if (lastSpan) {
              lastSpan.insertAdjacentElement('afterend', badge);
            }
          } catch (_) {}
        }
      };

      window.__catcafeScrollToPin = function(id) {
        var el = document.querySelector('[data-pin-id="' + CSS.escape(id) + '"]') ||
                 document.querySelector('[data-hl-id="' + CSS.escape(id) + '"]');
        if (!el) return;
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        var hl = document.querySelector('[data-hl-id="' + CSS.escape(id) + '"]');
        if (hl) {
          hl.classList.add('cc-pin-flash');
          setTimeout(function() { hl.classList.remove('cc-pin-flash'); }, 900);
        }
      };
    })();
    """
}

// MARK: - Zoomable Image (no swipe-down dismiss)

private struct WorkZoomableImage: UIViewRepresentable {
    let image: UIImage

    func makeCoordinator() -> Coordinator { Coordinator() }

    func makeUIView(context: Context) -> ZoomablePicture.FittingScrollView {
        let scroll = ZoomablePicture.FittingScrollView()
        scroll.delegate = context.coordinator
        scroll.minimumZoomScale = 1
        scroll.maximumZoomScale = 4
        scroll.showsHorizontalScrollIndicator = false
        scroll.showsVerticalScrollIndicator = false
        scroll.contentInsetAdjustmentBehavior = .never
        scroll.backgroundColor = .clear
        scroll.imageView.image = image
        scroll.addSubview(scroll.imageView)

        let doubleTap = UITapGestureRecognizer(target: context.coordinator, action: #selector(Coordinator.doubleTapped(_:)))
        doubleTap.numberOfTapsRequired = 2
        scroll.addGestureRecognizer(doubleTap)
        return scroll
    }

    func updateUIView(_ scroll: ZoomablePicture.FittingScrollView, context: Context) {
        if scroll.imageView.image !== image {
            scroll.imageView.image = image
            scroll.refit()
        }
    }

    final class Coordinator: NSObject, UIScrollViewDelegate {
        func viewForZooming(in scrollView: UIScrollView) -> UIView? {
            (scrollView as? ZoomablePicture.FittingScrollView)?.imageView
        }

        func scrollViewDidZoom(_ scrollView: UIScrollView) {
            (scrollView as? ZoomablePicture.FittingScrollView)?.centre()
        }

        @objc func doubleTapped(_ gesture: UITapGestureRecognizer) {
            guard let scroll = gesture.view as? ZoomablePicture.FittingScrollView else { return }
            if scroll.zoomScale > scroll.minimumZoomScale + 0.01 {
                scroll.setZoomScale(scroll.minimumZoomScale, animated: true)
            } else {
                let pt = gesture.location(in: scroll.imageView)
                let scale: CGFloat = 2.5
                let size = CGSize(width: scroll.bounds.width / scale, height: scroll.bounds.height / scale)
                scroll.zoom(to: CGRect(x: pt.x - size.width / 2, y: pt.y - size.height / 2, width: size.width, height: size.height), animated: true)
            }
        }
    }
}

// MARK: - Authenticated Range-206 Video Player

/// Streams video bytes on-demand via `GatewayClient.workContent(..., range:)` so both pinned LAN TLS
/// and Bearer authentication work seamlessly with native `AVPlayerViewController` seeking.
private final class GatewayVideoResourceLoader: NSObject, AVAssetResourceLoaderDelegate, @unchecked Sendable {
    private struct State {
        var inFlight: [ObjectIdentifier: Task<Void, Never>] = [:]
        var totalLength: Int64?
        var resolvedContentType: String?
    }

    private let client: GatewayClient
    private let contentRef: String
    private let threadId: String?
    private let revision: Int
    private let mimeType: String
    private let onError: @Sendable (String) -> Void
    private let state = OSAllocatedUnfairLock(initialState: State())

    init(client: GatewayClient, contentRef: String, threadId: String?, revision: Int, mimeType: String, onError: @escaping @Sendable (String) -> Void) {
        self.client = client
        self.contentRef = contentRef
        self.threadId = threadId
        self.revision = revision
        self.mimeType = mimeType
        self.onError = onError
    }

    func cancelAll() {
        let tasks = state.withLock { s -> [Task<Void, Never>] in
            let all = Array(s.inFlight.values)
            s.inFlight.removeAll()
            return all
        }
        for task in tasks { task.cancel() }
    }

    func resourceLoader(_ resourceLoader: AVAssetResourceLoader, shouldWaitForLoadingOfRequestedResource loadingRequest: AVAssetResourceLoadingRequest) -> Bool {
        let key = ObjectIdentifier(loadingRequest)
        let task = Task { [weak self] in
            guard let self else { return }
            defer {
                _ = self.state.withLock { $0.inFlight.removeValue(forKey: key) }
            }
            await self.fulfill(loadingRequest)
        }
        state.withLock { $0.inFlight[key] = task }
        return true
    }

    func resourceLoader(_ resourceLoader: AVAssetResourceLoader, didCancel loadingRequest: AVAssetResourceLoadingRequest) {
        let key = ObjectIdentifier(loadingRequest)
        let task = state.withLock { $0.inFlight.removeValue(forKey: key) }
        task?.cancel()
    }

    private func fulfill(_ loadingRequest: AVAssetResourceLoadingRequest) async {
        do {
            if let info = loadingRequest.contentInformationRequest {
                var (total, contentType) = state.withLock { ($0.totalLength, $0.resolvedContentType) }
                if total == nil {
                    let (data, response) = try await client.workContent(contentRef, revision: revision, threadId: threadId, kind: .video, range: "bytes=0-1")
                    guard !Task.isCancelled else { return }
                    let parsed = Self.parseTotalLength(from: response) ?? Int64(data.count)
                    let uti = Self.uti(for: response.mimeType ?? mimeType)
                    state.withLock {
                        $0.totalLength = parsed
                        $0.resolvedContentType = uti
                    }
                    total = parsed
                    contentType = uti
                }
                info.contentType = contentType ?? UTType.mpeg4Movie.identifier
                info.isByteRangeAccessSupported = true
                if let total { info.contentLength = total }
            }

            if let dataReq = loadingRequest.dataRequest {
                let start = dataReq.currentOffset
                let knownTotal = state.withLock { $0.totalLength }
                let requestedEnd: Int64
                if dataReq.requestsAllDataToEndOfResource, let knownTotal {
                    requestedEnd = max(start, knownTotal - 1)
                } else {
                    requestedEnd = start + Int64(max(1, dataReq.requestedLength)) - 1
                }
                // Stream in bounded chunks (1 MiB) so scrubbing stays responsive and RAM stays low.
                let chunkLimit: Int64 = 1_048_576
                var cursor = start
                while cursor <= requestedEnd {
                    guard !Task.isCancelled else { return }
                    let chunkEnd = min(requestedEnd, cursor + chunkLimit - 1)
                    let (chunk, response) = try await client.workContent(
                        contentRef,
                        revision: revision,
                        threadId: threadId,
                        kind: .video,
                        range: "bytes=\(cursor)-\(chunkEnd)"
                    )
                    guard !Task.isCancelled else { return }
                    if let parsed = Self.parseTotalLength(from: response) {
                        state.withLock { if $0.totalLength == nil { $0.totalLength = parsed } }
                    }
                    if chunk.isEmpty { break }
                    dataReq.respond(with: chunk)
                    cursor += Int64(chunk.count)
                    if response.statusCode == 200 { break }
                    if let total = state.withLock({ $0.totalLength }), cursor >= total { break }
                }
            }

            guard !Task.isCancelled else { return }
            loadingRequest.finishLoading()
        } catch is CancellationError {
            return
        } catch {
            loadingRequest.finishLoading(with: error)
            onError(String(ui: "视频加载中断：\(error.localizedDescription)"))
        }
    }

    private static func parseTotalLength(from response: HTTPURLResponse) -> Int64? {
        if let range = response.value(forHTTPHeaderField: "Content-Range"),
           let slash = range.lastIndex(of: "/") {
            let totalStr = String(range[range.index(after: slash)...]).trimmingCharacters(in: .whitespaces)
            if let total = Int64(totalStr), total > 0 { return total }
        }
        if let lenStr = response.value(forHTTPHeaderField: "Content-Length"),
           let len = Int64(lenStr), len > 0 {
            return len
        }
        return nil
    }

    private static func uti(for mime: String) -> String {
        let base = mime.split(separator: ";").first.map { String($0).trimmingCharacters(in: .whitespaces).lowercased() } ?? ""
        if let ut = UTType(mimeType: base) { return ut.identifier }
        return UTType.mpeg4Movie.identifier
    }
}

private struct GatewayVideoPlayerView: UIViewControllerRepresentable {
    let client: GatewayClient
    let contentRef: String
    let threadId: String?
    let revision: Int
    let mimeType: String
    let onError: (String) -> Void

    func makeCoordinator() -> Coordinator { Coordinator() }

    func makeUIViewController(context: Context) -> AVPlayerViewController {
        let vc = AVPlayerViewController()
        vc.delegate = context.coordinator
        vc.showsPlaybackControls = true
        vc.allowsPictureInPicturePlayback = false

        let loader = GatewayVideoResourceLoader(
            client: client,
            contentRef: contentRef,
            threadId: threadId,
            revision: revision,
            mimeType: mimeType
        ) { message in
            Task { @MainActor in onError(message) }
        }
        let ext = mimeType.lowercased().contains("quicktime") ? "mov" : "mp4"
        let customURL = URL(string: "catcafe-work://video/\(revision).\(ext)")!
        let asset = AVURLAsset(url: customURL)
        asset.resourceLoader.setDelegate(loader, queue: DispatchQueue(label: "catcafe.video.avloader"))
        let item = AVPlayerItem(asset: asset)
        let player = AVPlayer(playerItem: item)
        vc.player = player
        context.coordinator.loader = loader
        context.coordinator.player = player
        player.play()
        return vc
    }

    func updateUIViewController(_ uiViewController: AVPlayerViewController, context: Context) {}

    static func dismantleUIViewController(_ uiViewController: AVPlayerViewController, coordinator: Coordinator) {
        VideoOrientation.shared.player(coordinator, isFullScreen: false)
        coordinator.player?.pause()
        coordinator.player?.replaceCurrentItem(with: nil)
        uiViewController.player = nil
        coordinator.loader?.cancelAll()
        coordinator.loader = nil
        coordinator.player = nil
    }

    final class Coordinator: NSObject, AVPlayerViewControllerDelegate {
        var loader: GatewayVideoResourceLoader?
        var player: AVPlayer?

        /// Full screen may turn with the phone (`VideoOrientation`) from the moment it starts opening; a swipe that
        /// gives up halfway takes that back.
        func playerViewController(_ playerViewController: AVPlayerViewController,
                                  willBeginFullScreenPresentationWithAnimationCoordinator coordinator: any UIViewControllerTransitionCoordinator) {
            MainActor.assumeIsolated { VideoOrientation.shared.player(self, isFullScreen: true) }
            coordinator.animate(alongsideTransition: nil) { context in
                guard context.isCancelled else { return }
                MainActor.assumeIsolated { VideoOrientation.shared.player(self, isFullScreen: false) }
            }
        }

        /// Stands the app back up once full screen has closed, not while the swipe closing it can still give up.
        func playerViewController(_ playerViewController: AVPlayerViewController,
                                  willEndFullScreenPresentationWithAnimationCoordinator coordinator: any UIViewControllerTransitionCoordinator) {
            coordinator.animate(alongsideTransition: nil) { context in
                guard !context.isCancelled else { return }
                MainActor.assumeIsolated { VideoOrientation.shared.player(self, isFullScreen: false) }
            }
        }
    }
}

// MARK: - All Comments Sheet

private struct AnnotationsListSheet: View {
    @Environment(AppModel.self) private var app
    @Environment(\.dismiss) private var dismiss
    let annotations: [WorkAnnotation]
    let heldAnnotationIds: Set<String>
    let activeRevision: Int
    let ownerInitial: String
    let localImages: [String: UIImage]
    let canJumpToPin: Bool
    let onSelect: (WorkAnnotation) -> Void

    var body: some View {
        NavigationStack {
            Group {
                if annotations.isEmpty {
                    VStack(spacing: 8) {
                        Image(systemName: "pin.slash")
                            .font(.title)
                            .foregroundStyle(Palette.faint)
                        Text(app.todo.t("htmlWorkAnnotationsCopy.panel"))
                            .font(.subheadline.weight(.medium))
                            .foregroundStyle(Palette.ink)
                    }
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                } else {
                    ScrollView {
                        VStack(spacing: 10) {
                            ForEach(annotations) { ann in
                                let isHeld = heldAnnotationIds.contains(ann.id)
                                let cat = ann.authorKind == .cat
                                    ? ann.authorCatId.map { id in CatRef(id: id, name: ann.authorName, avatarUrl: "/v1/avatars/\(id)") }
                                    : nil
                                Button {
                                    onSelect(ann)
                                } label: {
                                    HStack(alignment: .top, spacing: 10) {
                                        WorkNotePinBadge(
                                            number: ann.index,
                                            cat: cat,
                                            ownerInitial: ownerInitial,
                                            isHeld: isHeld,
                                            isSelected: false,
                                            isResolved: ann.resolved
                                        )

                                        if let pic = ann.picture {
                                            WorkPictureCropView(
                                                localImage: localImages[pic.snapshotId],
                                                snapshotSrc: pic.snapshotSrc,
                                                snapshotWidth: pic.width,
                                                snapshotHeight: pic.height,
                                                region: pic.region,
                                                size: CGSize(width: 52, height: 40),
                                                cornerRadius: 7
                                            )
                                        }

                                        VStack(alignment: .leading, spacing: 4) {
                                            if let pic = ann.picture {
                                                Text(pic.name)
                                                    .font(.footnote.weight(.medium))
                                                    .foregroundStyle(Palette.muted)
                                                    .lineLimit(1)
                                            } else if !ann.quote.isEmpty {
                                                EmoteWords(text: ann.quote, style: .label)
                                                    .font(.footnote)
                                                    .foregroundStyle(Palette.muted)
                                                    .lineLimit(2)
                                            }
                                            EmoteWords(text: ann.body)
                                                .font(.body)
                                                .foregroundStyle(Palette.ink)
                                                .multilineTextAlignment(.leading)
                                                .lineLimit(3)
                                            HStack(spacing: 6) {
                                                Text(ann.authorKind == .human ? (app.paired?.ownerName ?? ann.authorName) : ann.authorName)
                                                if ann.createdAt > 0 {
                                                    Text("·")
                                                    Text(TimeText.short(ann.createdAt))
                                                }
                                                if !ann.replies.isEmpty {
                                                    Text("·")
                                                    Text("\(ann.replies.count)")
                                                        .monospacedDigit()
                                                }
                                                if ann.ownerRevision != activeRevision {
                                                    Text("·")
                                                    Text(app.todo.t("htmlWorkAnnotationsCopy.later", args: [.int(ann.ownerRevision)]))
                                                }
                                                if isHeld {
                                                    Text("·")
                                                    Text(app.todo.t("workNotePaperCopy.pending"))
                                                        .foregroundStyle(Palette.primaryActive)
                                                } else if ann.resolved {
                                                    Text("·")
                                                    Text(app.todo.t("workNotePaperCopy.resolved"))
                                                        .foregroundStyle(Palette.successText)
                                                }
                                            }
                                            .font(.footnote)
                                            .foregroundStyle(Palette.faint)
                                            .lineLimit(1)
                                        }
                                        Spacer(minLength: 0)
                                        if canJumpToPin {
                                            Image(systemName: "chevron.right")
                                                .font(.footnote.weight(.semibold)).imageScale(.small)
                                                .foregroundStyle(Palette.faint)
                                                .padding(.top, 4)
                                        }
                                    }
                                    .padding(12)
                                    .background(Palette.canvas, in: RoundedRectangle(cornerRadius: 13, style: .continuous))
                                    .overlay(RoundedRectangle(cornerRadius: 13, style: .continuous).strokeBorder(Palette.hairline))
                                }
                                .buttonStyle(.plain)
                                .accessibilityIdentifier("annotationRow-\(ann.index)")
                            }
                        }
                        .padding(16)
                    }
                }
            }
            .background(Palette.surface1.ignoresSafeArea())
            .navigationTitle(String(format: app.todo.mobileText("mobile.picture.allComments"), annotations.count))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("完成") { dismiss() }
                        .accessibilityIdentifier("annotationsDone")
                }
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("annotationsListSheet")
    }
}

private struct WorkConversationSheet: View {
    @Environment(AppModel.self) private var app
    let conversationId: String
    let title: String
    let onClose: () -> Void

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 10) {
                Text(title)
                    .font(.body.weight(.semibold))
                    .foregroundStyle(Palette.ink)
                    .lineLimit(1)
                Spacer()
                Button("收起") { onClose() }
                    .font(.subheadline.weight(.medium))
                    .foregroundStyle(Palette.primary)
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("workChatCollapse")
            }
            .padding(.horizontal, 16)
            .padding(.top, 14)
            .padding(.bottom, 10)
            .background(Palette.surface1)
            .overlay(alignment: .bottom) { Rectangle().fill(Palette.hairline).frame(height: 1) }

            ConversationScreen(
                store: app.store(for: conversationId),
                focusMessageId: nil,
                embeddedInWorkSheet: true
            )
        }
        .background(Palette.surface1.ignoresSafeArea())
    }
}

import CatCafeKit
import SwiftUI
import UIKit

/// What the unified Note Paper is currently editing or inspecting.
enum WorkNotePaperSubject: Equatable {
    /// New text selection annotation.
    case newText(WebSelectionPayload)
    /// New picture annotation (box, brushed ink, or whole picture when `region == nil`).
    case newPicture(
        name: String,
        index: Int,
        tag: WorkPictureTag,
        fingerprint: String?,
        width: Int,
        height: Int,
        region: WorkPictureRegion?,
        localImage: UIImage?
    )
    /// Editing a held (saved-but-not-yet-sent) note staged in the conversation composer.
    case held(DraftNote, annotation: WorkAnnotation?, localImage: UIImage?)
    /// Viewing / replying to / resolving an already-saved or sent annotation.
    case existing(WorkAnnotation, localImage: UIImage?)

    var isExistingSent: Bool {
        if case .existing = self { return true }
        return false
    }

    var isPicture: Bool {
        switch self {
        case .newPicture: true
        case .held(let draft, let ann, _): draft.picture != nil || ann?.picture != nil
        case .existing(let ann, _): ann.picture != nil
        case .newText: false
        }
    }

    var isWholePicture: Bool {
        switch self {
        case .newPicture(_, _, _, _, _, _, let region, _): region == nil
        case .held(let draft, let ann, _): (draft.picture?.region ?? ann?.picture?.region) == nil && isPicture
        case .existing(let ann, _): ann.picture != nil && ann.picture?.region == nil
        case .newText: false
        }
    }

    var ownerRevision: Int? {
        switch self {
        case .existing(let ann, _): ann.ownerRevision
        case .held(let draft, _, _): draft.ownerRevision
        case .newText, .newPicture: nil
        }
    }

    static func == (lhs: WorkNotePaperSubject, rhs: WorkNotePaperSubject) -> Bool {
        switch (lhs, rhs) {
        case (.newText(let a), .newText(let b)): a == b
        case (.newPicture(let n1, let i1, let t1, let f1, let w1, let h1, let r1, _),
              .newPicture(let n2, let i2, let t2, let f2, let w2, let h2, let r2, _)):
            n1 == n2 && i1 == i2 && t1 == t2 && f1 == f2 && w1 == w2 && h1 == h2 && r1 == r2
        case (.held(let d1, let a1, _), .held(let d2, let a2, _)): d1 == d2 && a1 == a2
        case (.existing(let a1, _), .existing(let a2, _)): a1 == a2
        default: false
        }
    }
}

/// Unified bottom paper for both text and picture annotations (F342).
/// No dimming backdrop: the work or enlarged picture above stays interactive and automatically reveals
/// the marked spot above the paper (and above the keyboard when focused).
struct WorkNotePaperView: View {
    @Environment(AppModel.self) private var app
    @Environment(\.scenePhase) private var scenePhase

    let subject: WorkNotePaperSubject
    let activeRevision: Int
    let defaultCat: CatRef?
    let threadTitle: String
    let canUndoStroke: Bool
    let isChangedOnCurrentVersion: Bool

    @Binding var draftText: String
    @Binding var selectedCatId: String?

    var busy: Bool = false
    var errorMessage: String? = nil

    var onUndoStroke: (() -> Void)? = nil
    var onAddToMessage: () -> Void
    var onSend: () -> Void
    var onToggleResolve: ((Bool) -> Void)? = nil
    var onSwitchVersion: ((Int) -> Void)? = nil
    var onClose: () -> Void

    @FocusState private var inputFocused: Bool
    @State private var dragOffset: CGFloat = 0
    @State private var dictation = MacDictation()
    @State private var focusAfterDictation = false
    /// The emote panel shows in the keyboard's place (`EmoteToggle`).
    @State private var emotesOpen = false
    @State private var pickedEmote: HomeEmote?

    /// The field takes words: not while a note goes out, nor while dictation records or finishes (`fieldBinding`).
    /// The emote panel writes into it, so it follows the same rule.
    private var writable: Bool {
        !busy && (dictation.state == .idle || dictation.state == .starting)
    }

    private var trimmedText: String {
        draftText.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private var canSubmit: Bool {
        dictation.state == .idle && !busy && !trimmedText.isEmpty
    }

    private var recipientChoices: [CatRef] {
        var out: [CatRef] = []
        var seen = Set<String>()
        let routableIds = Set(app.mentionCats.map(\.id))
        if let defaultCat, routableIds.contains(defaultCat.id), seen.insert(defaultCat.id).inserted {
            out.append(defaultCat)
        }
        for mc in app.mentionCats where seen.insert(mc.id).inserted {
            out.append(CatRef(id: mc.id, name: mc.displayName ?? mc.name, model: mc.model, avatarUrl: mc.avatarUrl))
        }
        return out
    }

    /// Always reflects the exact routable cat in `selectedCatId` — never invents `recipientChoices.first`
    /// when `selectedCatId` is nil (so "Conversation default" on screen matches an unspecified send on the wire).
    private var effectiveCat: CatRef? {
        guard let selectedCatId, !selectedCatId.isEmpty else { return nil }
        return recipientChoices.first(where: { $0.id == selectedCatId })
    }

    private var placeholderText: String {
        if subject.isExistingSent {
            return app.todo.t("workNotePaperCopy.placeholder")
        }
        if subject.isWholePicture {
            return app.todo.mobileText("mobile.picture.writeWhole")
        }
        if subject.isPicture {
            return app.todo.mobileText("mobile.picture.writeSpot")
        }
        return app.todo.t("workNotePaperCopy.write")
    }

    private var topShape: UnevenRoundedRectangle {
        UnevenRoundedRectangle(
            topLeadingRadius: 22,
            bottomLeadingRadius: 0,
            bottomTrailingRadius: 0,
            topTrailingRadius: 22,
            style: .continuous
        )
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            grabber
            VStack(alignment: .leading, spacing: 8) {
                headerStrip
                if let rev = subject.ownerRevision, rev != activeRevision {
                    versionMismatchBanner(writtenOn: rev)
                }
                if case .existing(let ann, _) = subject {
                    postsList(for: ann)
                } else if case .held(let draft, let ann?, _) = subject, draft.replyId != nil {
                    postsList(for: ann)
                }
                editorCard
            }
            .padding(.horizontal, 14)
            .padding(.top, 2)
            .padding(.bottom, 14)
        }
        .background(Palette.surface1, in: topShape)
        .overlay(alignment: .top) {
            topShape.stroke(Palette.hairline, lineWidth: 1)
        }
        .shadow(color: Palette.ink.opacity(0.16), radius: 18, y: -4)
        .offset(y: max(0, dragOffset))
        .onAppear {
            if !subject.isExistingSent {
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.08) {
                    inputFocused = true
                }
            }
        }
        .onDisappear { dictation.finish(notice: nil) }
        .onChange(of: scenePhase) { _, phase in
            if phase == .background { dictation.end() }
        }
        .onChange(of: focusAfterDictation) { _, pending in
            guard pending else { return }
            focusAfterDictation = false
            DispatchQueue.main.async { inputFocused = true }
        }
        // The panel and the keyboard take the same place: one opening puts the other away.
        .onChange(of: emotesOpen) { _, open in if open { inputFocused = false } }
        .onChange(of: inputFocused) { _, focused in if focused { emotesOpen = false } }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("workNotePaper")
    }

    // MARK: Grabber

    private var grabber: some View {
        HStack {
            Spacer()
            Capsule()
                .fill(Palette.hairlineStrong)
                .frame(width: 40, height: 5)
            Spacer()
        }
        .frame(height: 18)
        .contentShape(Rectangle())
        .gesture(
            DragGesture(minimumDistance: 8)
                .onChanged { value in
                    dragOffset = max(0, value.translation.height)
                }
                .onEnded { value in
                    if value.translation.height > 60 && trimmedText.isEmpty && !busy {
                        dragOffset = 0
                        onClose()
                    } else {
                        withAnimation(.easeOut(duration: 0.18)) { dragOffset = 0 }
                    }
                }
        )
    }

    // MARK: Header

    private var headerStrip: some View {
        HStack(spacing: 10) {
            headerSubject
                .frame(maxWidth: .infinity, alignment: .leading)

            if canUndoStroke, let onUndoStroke {
                Button(app.todo.t("artifactReviewCopy.canvas.undo")) {
                    onUndoStroke()
                }
                .font(.subheadline.weight(.medium))
                .foregroundStyle(Palette.primaryActive)
                .padding(.horizontal, 8)
                .frame(minHeight: 36)
                .buttonStyle(.plain)
                .accessibilityIdentifier("workNotePaperUndo")
            }

            if case .existing(let ann, _) = subject, let onToggleResolve {
                Button {
                    onToggleResolve(!ann.resolved)
                } label: {
                    if ann.resolved {
                        Text(app.todo.t("workNotePaperCopy.reopen"))
                            .font(.footnote.weight(.semibold))
                            .foregroundStyle(Palette.primaryActive)
                            .padding(.horizontal, 8)
                            .frame(minHeight: 36)
                    } else {
                        Image(systemName: "checkmark")
                            .font(.subheadline.weight(.semibold))
                            .foregroundStyle(Palette.muted)
                            .frame(width: 36, height: 36)
                    }
                }
                .buttonStyle(.plain)
                .disabled(busy)
                .accessibilityLabel(app.todo.t(ann.resolved ? "workNotePaperCopy.reopen" : "workNotePaperCopy.resolve"))
                .accessibilityIdentifier("workNotePaperResolve")
            }

            Button {
                onClose()
            } label: {
                Image(systemName: "xmark")
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(Palette.muted)
                    .frame(width: 36, height: 36)
            }
            .buttonStyle(.plain)
            .disabled(busy)
            .accessibilityLabel(app.todo.t("workNotePaperCopy.close"))
            .accessibilityIdentifier("workNotePaperClose")
        }
        .barTextSize()
        .frame(minHeight: 40)
    }

    @ViewBuilder
    private var headerSubject: some View {
        switch subject {
        case .newText(let sel):
            textQuoteHeader(sel.quote)
        case .newPicture(let name, _, _, _, let w, let h, let region, let localImg):
            HStack(spacing: 10) {
                WorkPictureCropView(
                    localImage: localImg,
                    snapshotWidth: w,
                    snapshotHeight: h,
                    region: region,
                    size: CGSize(width: 52, height: 40),
                    cornerRadius: 7
                )
                Text(name)
                    .font(.subheadline)
                    .foregroundStyle(Palette.muted)
                    .lineLimit(2)
            }
        case .held(let draft, let ann, let localImg):
            if let pic = draft.picture {
                HStack(spacing: 10) {
                    WorkPictureCropView(
                        localImage: localImg,
                        snapshotSrc: pic.snapshotSrc,
                        snapshotWidth: pic.width,
                        snapshotHeight: pic.height,
                        region: pic.region,
                        size: CGSize(width: 52, height: 40),
                        cornerRadius: 7
                    )
                    Text(pic.name)
                        .font(.subheadline)
                        .foregroundStyle(Palette.muted)
                        .lineLimit(2)
                }
            } else if let pic = ann?.picture {
                HStack(spacing: 10) {
                    WorkPictureCropView(
                        localImage: localImg,
                        snapshotSrc: pic.snapshotSrc,
                        snapshotWidth: pic.width,
                        snapshotHeight: pic.height,
                        region: pic.region,
                        size: CGSize(width: 52, height: 40),
                        cornerRadius: 7
                    )
                    Text(pic.name)
                        .font(.subheadline)
                        .foregroundStyle(Palette.muted)
                        .lineLimit(2)
                }
            } else {
                textQuoteHeader(draft.quote)
            }
        case .existing(let ann, let localImg):
            if let pic = ann.picture {
                HStack(spacing: 10) {
                    WorkPictureCropView(
                        localImage: localImg,
                        snapshotSrc: pic.snapshotSrc,
                        snapshotWidth: pic.width,
                        snapshotHeight: pic.height,
                        region: pic.region,
                        size: CGSize(width: 52, height: 40),
                        cornerRadius: 7
                    )
                    VStack(alignment: .leading, spacing: 2) {
                        Text(pic.name)
                            .font(.subheadline)
                            .foregroundStyle(Palette.muted)
                            .lineLimit(2)
                        if ann.resolved {
                            Text(app.todo.t("workNotePaperCopy.resolved"))
                                .font(.footnote.weight(.medium))
                                .foregroundStyle(Palette.successText)
                        }
                    }
                }
            } else {
                textQuoteHeader(ann.quote)
            }
        }
    }

    private func textQuoteHeader(_ quote: String) -> some View {
        HStack(alignment: .top, spacing: 9) {
            RoundedRectangle(cornerRadius: 1.5)
                .fill(Palette.primary)
                .frame(width: 3)
            EmoteWords(text: quote, style: .beside)
                .font(.subheadline)
                .foregroundStyle(Palette.muted)
                .lineLimit(2)
        }
        .fixedSize(horizontal: false, vertical: true)
    }

    private func versionMismatchBanner(writtenOn rev: Int) -> some View {
        ViewThatFits(in: .horizontal) {
            HStack(spacing: 6) {
                if isChangedOnCurrentVersion {
                    Text(app.todo.t("htmlWorkPictureCopy.pictureChanged"))
                        .font(.footnote.weight(.semibold))
                        .foregroundStyle(Palette.warningText)
                        .fixedSize(horizontal: true, vertical: false)
                    Text("·")
                        .font(.footnote)
                        .foregroundStyle(Palette.faint)
                }
                Text(app.todo.t("htmlWorkAnnotationsCopy.later", args: [.int(rev)]))
                    .font(.footnote)
                    .foregroundStyle(Palette.muted)
                    .fixedSize(horizontal: true, vertical: false)
                Spacer(minLength: 6)
                if let onSwitchVersion {
                    Button(String(format: app.todo.mobileText("mobile.picture.openVersion"), rev)) {
                        onSwitchVersion(rev)
                    }
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(Palette.primaryActive)
                    .fixedSize(horizontal: true, vertical: false)
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("workNotePaperSwitchVersion")
                }
            }

            VStack(alignment: .leading, spacing: 4) {
                HStack(spacing: 6) {
                    if isChangedOnCurrentVersion {
                        Text(app.todo.t("htmlWorkPictureCopy.pictureChanged"))
                            .font(.footnote.weight(.semibold))
                            .foregroundStyle(Palette.warningText)
                        Text("·")
                            .font(.footnote)
                            .foregroundStyle(Palette.faint)
                    }
                    Text(app.todo.t("htmlWorkAnnotationsCopy.later", args: [.int(rev)]))
                        .font(.footnote)
                        .foregroundStyle(Palette.muted)
                }
                if let onSwitchVersion {
                    Button(String(format: app.todo.mobileText("mobile.picture.openVersion"), rev)) {
                        onSwitchVersion(rev)
                    }
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(Palette.primaryActive)
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("workNotePaperSwitchVersion")
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 7)
        .background(Palette.surface2, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
    }

    // MARK: Replies Thread

    private func postsList(for ann: WorkAnnotation) -> some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                postRow(
                    authorKind: ann.authorKind,
                    authorName: ann.authorName,
                    authorCatId: ann.authorCatId,
                    createdAt: ann.createdAt,
                    body: ann.body,
                    showDivider: false
                )
                ForEach(ann.replies) { reply in
                    postRow(
                        authorKind: reply.authorKind,
                        authorName: reply.authorName,
                        authorCatId: reply.authorCatId,
                        createdAt: reply.createdAt,
                        body: reply.body,
                        showDivider: true
                    )
                }
            }
        }
        .frame(maxHeight: 200)
        .padding(.horizontal, 2)
        .accessibilityIdentifier("workNotePaperReplies")
    }

    private func postRow(
        authorKind: WorkAnnotation.AuthorKind,
        authorName: String,
        authorCatId: String?,
        createdAt: EpochMs,
        body: String,
        showDivider: Bool
    ) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            if showDivider {
                Rectangle().fill(Palette.hairline).frame(height: 1).padding(.bottom, 5)
            }
            HStack(spacing: 7) {
                if authorKind == .cat, let catId = authorCatId {
                    let cat = recipientChoices.first(where: { $0.id == catId })
                        ?? CatRef(id: catId, name: authorName, avatarUrl: "/v1/avatars/\(catId)")
                    AvatarView(cat: cat, size: 20, ring: false)
                } else {
                    Circle()
                        .fill(Palette.primarySoft)
                        .frame(width: 20, height: 20)
                        .overlay {
                            Text(String((app.paired?.ownerName ?? authorName).prefix(1)))
                                .font(.footnote.weight(.semibold))
                                .minimumScaleFactor(0.6)
                                .foregroundStyle(Palette.primaryActive)
                        }
                }
                Text(authorKind == .human ? (app.paired?.ownerName ?? authorName) : authorName)
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(Palette.ink)
                if createdAt > 0 {
                    Text(TimeText.short(createdAt))
                        .font(.footnote)
                        .foregroundStyle(Palette.faint)
                }
            }
            EmoteWords(text: body)
                .font(.body)
                .foregroundStyle(Palette.ink)
                .fixedSize(horizontal: false, vertical: true)
        }
        .padding(.vertical, 6)
    }

    // MARK: Editor Card

    private var editorCard: some View {
        VStack(alignment: .leading, spacing: 6) {
            CaretTextField(title: placeholderText, text: fieldBinding, pick: $pickedEmote)
                .font(.body)
                .foregroundStyle(Palette.ink)
                .tint(Palette.primary)
                .lineLimit(2...5)
                .focused($inputFocused)
                .disabled(!writable)
                .accessibilityIdentifier("workNotePaperInput")

            if emotesOpen {
                ComposerEmotePanel(maxHeight: .infinity, idPrefix: "workNoteEmote") { pickedEmote = $0 }
                    .disabled(!writable)
                    .transition(.move(edge: .bottom).combined(with: .opacity))
            }

            recipientSelector

            if let errorMessage, !errorMessage.isEmpty {
                Text(errorMessage)
                    .font(.footnote)
                    .foregroundStyle(Palette.criticalText)
                    .accessibilityIdentifier("workNotePaperError")
            } else if let notice = dictation.notice {
                Text(notice.hasPrefix("mobile.") ? app.todo.mobileText(notice) : app.todo.t(notice))
                    .font(.footnote)
                    .foregroundStyle(Palette.muted)
            } else if dictation.state != .idle {
                Text(dictationStatus)
                    .font(.footnote)
                    .foregroundStyle(Palette.muted)
            }

            actionRow
        }
        .padding(.horizontal, 12)
        .padding(.top, 10)
        .padding(.bottom, 8)
        .background(Palette.canvas, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 16, style: .continuous)
                .strokeBorder(inputFocused ? Palette.primary : Palette.hairlineStrong, lineWidth: 1)
        )
    }

    private var recipientSelector: some View {
        Menu {
            Button {
                selectedCatId = nil
            } label: {
                if effectiveCat == nil {
                    Label(app.todo.t("noteDestinationCopy.conversationDefault"), systemImage: "checkmark")
                } else {
                    Text(app.todo.t("noteDestinationCopy.conversationDefault"))
                }
            }
            ForEach(recipientChoices, id: \.id) { cat in
                Button {
                    selectedCatId = cat.id
                } label: {
                    let isDefault = cat.id == defaultCat?.id
                    let suffix = isDefault ? " · \(app.todo.t("noteDestinationCopy.madeThis"))" : ""
                    if effectiveCat?.id == cat.id {
                        Label("\(cat.nameWithModel)\(suffix)", systemImage: "checkmark")
                    } else {
                        Text("\(cat.nameWithModel)\(suffix)")
                    }
                }
            }
        } label: {
            HStack(spacing: 9) {
                if let cat = effectiveCat {
                    AvatarView(cat: cat, size: 28, ring: false)
                } else {
                    Circle()
                        .fill(Palette.primarySoft)
                        .frame(width: 28, height: 28)
                        .overlay {
                            Image(systemName: "cat")
                                .font(.footnote)
                                .foregroundStyle(Palette.primary)
                        }
                }
                VStack(alignment: .leading, spacing: 1) {
                    HStack(spacing: 4) {
                        Text(app.todo.t("noteDestinationCopy.to"))
                            .foregroundStyle(Palette.muted)
                        Text(effectiveCat?.nameWithModel ?? app.todo.t("noteDestinationCopy.conversationDefault"))
                            .fontWeight(.medium)
                            .foregroundStyle(Palette.ink)
                            .lineLimit(1)
                    }
                    Text(app.todo.t("noteDestinationCopy.inThread", args: [.string(threadTitle)]))
                        .foregroundStyle(Palette.muted)
                        .lineLimit(1)
                }
                .font(.footnote)
                Spacer(minLength: 4)
                Image(systemName: "chevron.down")
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(Palette.muted)
            }
            .frame(minHeight: 42)
            .contentShape(Rectangle())
        }
        .barTextSize()
        .disabled(busy || recipientChoices.isEmpty)
        .accessibilityLabel(app.todo.t("noteDestinationCopy.recipient"))
        .accessibilityIdentifier("workNotePaperRecipient")
    }

    private var actionRow: some View {
        HStack(spacing: 6) {
            Button {
                if dictation.state == .recording { dictation.end() }
                else if dictation.state == .starting { dictation.cancel() }
                else {
                    emotesOpen = false
                    startDictation()
                }
            } label: {
                Image(systemName: dictation.state == .idle ? "mic" : "stop.fill")
                    .font(.body.weight(.medium))
                    .foregroundStyle(dictation.state == .idle ? Palette.muted : Palette.primary)
                    .frame(width: 38, height: 38)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .disabled(busy || dictation.state == .finishing)
            .accessibilityLabel(app.todo.t(dictation.state == .idle ? "chatComposerCopy.voice" : "chatComposerCopy.stopRecording"))
            .accessibilityIdentifier("workNotePaperMic")

            EmoteToggle(open: $emotesOpen, id: "workNotePaperEmotes")
                .disabled(busy || dictation.state != .idle)

            Spacer(minLength: 4)

            if !subject.isExistingSent {
                Button {
                    inputFocused = false
                    emotesOpen = false
                    onAddToMessage()
                } label: {
                    Text(app.todo.t("workNotePaperCopy.stage"))
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(canSubmit ? Palette.primaryActive : Palette.primaryActive.opacity(0.42))
                        .padding(.horizontal, 12)
                        .frame(minHeight: 36)
                }
                .buttonStyle(.plain)
                .disabled(!canSubmit)
                .accessibilityIdentifier("workNotePaperStage")
            }

            Button {
                inputFocused = false
                emotesOpen = false
                onSend()
            } label: {
                HStack(spacing: 6) {
                    if busy {
                        ProgressView().controlSize(.mini).tint(.white)
                    }
                    Text(busy ? app.todo.t("workNotePaperCopy.sending") : app.todo.t("workNotePaperCopy.send"))
                        .font(.subheadline.weight(.semibold))
                }
                .foregroundStyle(.white)
                .padding(.horizontal, 16)
                .frame(minHeight: 36)
                .background(Palette.primary.opacity(canSubmit ? 1 : 0.42), in: Capsule())
            }
            .buttonStyle(.plain)
            .disabled(!canSubmit)
            .accessibilityIdentifier("workNotePaperSend")
        }
        .barTextSize()
        .padding(.top, 2)
    }

    // MARK: Dictation Helpers

    private var fieldBinding: Binding<String> {
        Binding(
            get: { Self.joining(dictation.preview, onto: draftText) },
            set: { if dictation.state == .idle || dictation.state == .starting { draftText = $0 } }
        )
    }

    private var dictationStatus: String {
        if dictation.enabling { return app.todo.mobileText("mobile.input.starting") }
        switch dictation.state {
        case .starting: return app.todo.t("microphoneCopy.opening")
        case .recording: return app.todo.t("microphoneCopy.recording")
        case .finishing, .idle: return app.todo.t("chatComposerCopy.transcribing")
        }
    }

    private func startDictation() {
        let current = app.client
        dictation.begin(app: app, enable: false) { result in
            guard let current, app.isCurrent(current) else { return }
            draftText = Self.joining(result, onto: draftText)
            focusAfterDictation = true
        }
    }

    private static func joining(_ piece: String, onto draft: String) -> String {
        guard let last = draft.last, let first = piece.first else { return draft + piece }
        let latin = { (c: Character) in c.isASCII && (c.isLetter || c.isNumber) }
        return draft + (latin(last) && latin(first) ? " " : "") + piece
    }
}

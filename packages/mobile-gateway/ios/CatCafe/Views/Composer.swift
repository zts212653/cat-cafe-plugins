import CatCafeKit
import PhotosUI
import SwiftUI
import UIKit
import UniformTypeIdentifiers

/// The floating input at the bottom: paper on the work surface, with `+` attachment sheet
/// (相册 / 拍照 / 文件), floating `@` cat mention picker, grey quote bar, and send button.
struct ComposerBar: View {
    @Environment(AppModel.self) private var app
    @Environment(\.dynamicTypeSize) private var typeSize
    @Binding var text: String
    let placeholder: String
    var offline: Bool
    /// True while a non-offline operation (such as creating a new thread) is in flight; keeps the
    /// text field editable for follow-up words while holding the send button and showing `busyText`.
    var busy: Bool = false
    var busyText: String? = nil
    var focused: FocusState<Bool>.Binding
    /// Whom the text goes to, from the host's routing preview; said under the field.
    var routing: ConversationStore.RoutingLine? = nil
    /// Whom the next plain message goes to, for the line while the field is still empty.
    var restingRecipients: [CatRef] = []
    /// How hard the cats think in this conversation, where there is one to set it in.
    var efforts: ConversationEfforts? = nil
    var onEffort: ((_ catId: String, _ level: String) -> Void)? = nil
    /// Quoted message excerpt waiting to be sent with this message.
    var quote: DraftQuote? = nil
    /// Saved work annotations staged in the composer (`Add to message`).
    var notes: [DraftNote] = []
    /// Pictures picked for this message; shown above the field, each with a way to take it out.
    var pictures: [ComposerPicture] = []
    /// Generic files picked for this message; shown above the field as removable chips.
    var files: [ComposerFile] = []
    /// The 「本对话」 cats of the `@` panel (who wrote in this conversation, newest first).
    var inThreadCatIds: [String] = []
    /// The cats this conversation is set to; the `@` panel stars them.
    var preferredCatIds: [String] = []
    /// Whether `@thread` should appear in the `@` picker (false on New Conversation).
    var includeThreadGroup: Bool = true
    /// The most height this bar may take with its `@` panel open: what the screen has above the keyboard, less what
    /// has to stay in sight above the bar. The panel gets what the composer leaves, up to its own 320; without this a
    /// tall panel pushed the composer under the keyboard.
    var room: CGFloat = .infinity
    /// Callbacks for attachments, held notes, and quote.
    var onPick: ((ComposerPicture) -> Void)? = nil
    var onRemovePicture: ((ComposerPicture.ID) -> Void)? = nil
    var onPickFile: ((OutgoingFile) -> Void)? = nil
    var onRemoveFile: ((ComposerFile.ID) -> Void)? = nil
    var onTapNote: ((DraftNote) -> Void)? = nil
    var onRemoveNote: ((String) -> Void)? = nil
    var onClearQuote: (() -> Void)? = nil
    var onNotice: ((String) -> Void)? = nil
    /// Set while a cat is at work here: with nothing to send, the send button stops it.
    var onStop: (() -> Void)? = nil
    var stopping = false
    /// Reports whether any photo/camera pick is currently preparing asynchronously.
    var onPreparingChanged: ((Bool) -> Void)? = nil
    var onSend: () -> Void

    @State private var picked: [PhotosPickerItem] = []
    @State private var boxHeight: CGFloat = 0
    @State private var photoPickerOpen = false
    @State private var cameraOpen = false
    @State private var fileImporterOpen = false
    /// How many photos the picker lets him pick, fixed when it opened.
    @State private var pickerRoom = 1
    /// Picked pictures still being prepared to send.
    @State private var preparing = 0
    @State private var sentAt = Date.distantPast
    @State private var selection: TextSelection?
    @State private var selectionText = ""
    /// He has been in the field since this screen opened.
    @State private var wasFocused = false
    /// Set when dictated words reach the draft; focus follows once the field shows as editable again.
    @State private var focusAfterDictation = false
    @State private var dictation = MacDictation()
    /// The emote panel is open above the field (`emoteButton`).
    @State private var emotesOpen = false
    /// The cats and their levels are open over the box.
    @State private var pick: RecipientPick?
    /// The draft as the picker last left it: any other change closes it.
    @State private var pickedText = ""
    @Environment(\.scenePhase) private var scenePhase

    private var hasAttachmentsSupport: Bool { onPick != nil || onPickFile != nil }

    private var hasContent: Bool {
        !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
            || !pictures.isEmpty
            || !files.isEmpty
            || quote != nil
            || !notes.isEmpty
    }

    private var pictureSurplus: Int { max(0, pictures.count - ComposerPicture.maxCount) }
    private var fileSurplus: Int { max(0, files.count - ComposerFile.maxCount) }
    private var totalSurplus: Int { max(0, pictures.count + files.count - ComposerFile.maxTotalAttachments) }
    private var bodyTooLarge: Bool {
        SendLimits.exceedsRequestBodyLimit(
            text: text,
            images: pictures.map(\.image),
            files: files.map(\.file),
            quote: quote?.outgoing,
            notes: notes.isEmpty ? nil : notes.map(\.outgoing)
        )
    }

    private var canSend: Bool {
        dictation.state == .idle && !offline && !busy && hasContent && routing != .checking && preparing == 0
            && pictureSurplus == 0 && fileSurplus == 0 && totalSurplus == 0 && !bodyTooLarge
    }

    private var inField: Bool { wasFocused || focused.wrappedValue }

    /// He is putting words in, by hand or by voice.
    private var writing: Bool { focused.wrappedValue || dictation.state != .idle }

    /// Where he is in the field, once he has been in it. Before that the system's own answer for a kept draft is a place
    /// right after its first `@`: the picker would open there, and an emote would land inside the cat's name.
    private var caret: TextSelection? { inField && selectionText == text ? selection : nil }

    private var cursorUTF16: Int {
        if let caret {
            switch caret.indices {
            case .selection(let range):
                if let offset = Self.safeUTF16Offset(of: range.upperBound, in: text) {
                    return offset
                }
            case .multiSelection(let rangeSet):
                if let upper = rangeSet.ranges.last?.upperBound,
                   let offset = Self.safeUTF16Offset(of: upper, in: text) {
                    return offset
                }
            @unknown default:
                break
            }
        }
        return text.utf16.count
    }

    /// Resolves a `String.Index` to a UTF-16 offset without ever subscripting with a potentially stale index.
    private static func safeUTF16Offset(of index: String.Index, in string: String) -> Int? {
        if index == string.endIndex { return string.utf16.count }
        var cur = string.startIndex
        var utf16 = 0
        while cur < string.endIndex {
            if cur == index { return utf16 }
            utf16 += string[cur].utf16.count
            cur = string.index(after: cur)
        }
        return nil
    }

    /// The desktop's `@` picker over the same host data; like the desktop, it stays open with no match and says so.
    private var activeMention: (trigger: MentionTrigger, content: MentionPanelContent)? {
        guard inField, !app.mentionPanelCats.isEmpty,
              let trigger = MentionPicker.detectTrigger(in: text, cursorUTF16: cursorUTF16)
        else { return nil }
        let content = MentionPanel.build(MentionPanelInput(
            cats: app.mentionPanelCats, plugins: app.mentionPlugins, query: trigger.query,
            inThreadCatIds: inThreadCatIds, preferredCatIds: preferredCatIds))
        return (trigger, includeThreadGroup ? content : content.withoutThreadGroup())
    }

    /// Whichever panel was asked for last shows: the emote panel, once the cat button opens it, stands in the `@`
    /// panel's place, and closing it gives that back; a new `@` (`mentionStart`) closes it.
    private var emotesShown: Bool { emotesOpen && panelRoom >= Self.panelMinHeight }

    /// Where the `@` being typed starts, when the `@` panel has cats to offer.
    private var mentionStart: Int? {
        app.mentionPanelCats.isEmpty ? nil : MentionPicker.detectTrigger(in: text, cursorUTF16: cursorUTF16)?.startUTF16
    }

    /// Below one tap target the panel has nothing to tap, and would still cost the composer its height and the gap.
    private static let panelMinHeight: CGFloat = 44

    /// What the `@` panel may take: the room above the keyboard less the composer box and 18 (the spacing below the
    /// panel and the bar's own top and bottom padding). No floor: a floor taller than what is left pushes the composer
    /// under the keyboard, the bug this sizing exists to stop.
    private var panelRoom: CGFloat {
        let left = max(0, room - boxHeight - 18)
        #if DEBUG
        // UI tests squeeze the panel on a simulator that has room to spare.
        if let cap = ProcessInfo.processInfo.environment["CATCAFE_TEST_PANEL_ROOM"].flatMap(Double.init) {
            return min(left, CGFloat(cap))
        }
        #endif
        return left
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            if emotesShown {
                ComposerEmotePanel(maxHeight: panelRoom, onPick: insert)
                    .padding(.horizontal, 12)
                    .transition(.move(edge: .bottom).combined(with: .opacity))
            } else if panelRoom >= Self.panelMinHeight, let mention = activeMention {
                MentionPanelCard(content: mention.content, maxHeight: panelRoom,
                                 onOpen: { Task { await app.refreshMentionPlugins() } }) { item in
                    let applied = MentionPicker.apply(insert: item.insert, to: text, trigger: mention.trigger)
                    text = applied.text
                    selectionText = applied.text
                    if let idx = applied.text.utf16.index(applied.text.utf16.startIndex, offsetBy: applied.cursorUTF16, limitedBy: applied.text.utf16.endIndex) {
                        selection = TextSelection(insertionPoint: idx)
                    }
                    focused.wrappedValue = true
                }
                .padding(.horizontal, 12)
                .transition(.move(edge: .bottom).combined(with: .opacity))
            }

            composerBox
                .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { boxHeight = $0 }
                .padding(.horizontal, 12)
        }
        .padding(.top, 6)
        .padding(.bottom, 6)
        .onDisappear {
            dictation.finish(notice: nil)
            wasFocused = false
            pick = nil
        }
        .onChange(of: scenePhase) { _, phase in
            guard phase == .background else { return }
            dictation.end()
            pick = nil
        }
        .onChange(of: focused.wrappedValue, initial: true) { _, now in
            if now { wasFocused = true }
        }
        .onChange(of: selection) { _, _ in
            selectionText = text
        }
        .onChange(of: text) { _, newValue in
            if selectionText != newValue { selection = nil }
        }
        .onChange(of: mentionStart) { _, start in
            // A new `@` asks for the `@` panel: the emote panel steps aside for it.
            if start != nil { emotesOpen = false }
        }
        .onChange(of: focusAfterDictation) { _, pending in
            guard pending else { return }
            focusAfterDictation = false
            // This update already shows the field enabled; focus it once that is on screen.
            DispatchQueue.main.async { focused.wrappedValue = true }
        }
        .animation(.easeOut(duration: 0.16), value: activeMention?.content.flatItems.map(\.id))
        .animation(.easeOut(duration: 0.16), value: quote)
        .animation(.easeOut(duration: 0.16), value: emotesOpen)
        .animation(.easeOut(duration: 0.16), value: writing || hasContent)
        .onChange(of: preparing > 0) { _, isPreparing in
            onPreparingChanged?(isPreparing)
        }
        .photosPicker(isPresented: $photoPickerOpen, selection: $picked, maxSelectionCount: max(1, pickerRoom),
                      selectionBehavior: .ordered, matching: .images)
        .onChange(of: picked) { _, items in
            guard !items.isEmpty else { return }
            picked = []
            // Freeze the pick callback (and its originating draft/session ownership) BEFORE async prepare starts.
            let pickCallback = onPick
            preparing += items.count
            Task {
                for item in items {
                    if let data = try? await item.loadTransferable(type: Data.self),
                       let picture = await ComposerPicture.prepare(data) {
                        #if DEBUG
                        if let ms = ProcessInfo.processInfo.environment["CATCAFE_PREPARE_DELAY_MS"].flatMap(Int.init) {
                            try? await Task.sleep(for: .milliseconds(ms))
                        }
                        #endif
                        pickCallback?(picture)
                    }
                    preparing -= 1
                }
            }
        }
        .fullScreenCover(isPresented: $cameraOpen) {
            CameraPicker { image in
                cameraOpen = false
                guard let data = image.jpegData(compressionQuality: 0.9) else { return }
                let pickCallback = onPick
                preparing += 1
                Task {
                    if let picture = await ComposerPicture.prepare(data) {
                        pickCallback?(picture)
                    }
                    preparing -= 1
                }
            } onCancel: {
                cameraOpen = false
            }
            .ignoresSafeArea()
        }
        .fileImporter(isPresented: $fileImporterOpen, allowedContentTypes: [.item], allowsMultipleSelection: true) { result in
            handleImportedFiles(result)
        }
    }

    private var composerBox: some View {
        VStack(alignment: .leading, spacing: 6) {
            if let quote {
                QuoteComposerBar(quote: quote) {
                    onClearQuote?()
                }
                .transition(.move(edge: .bottom).combined(with: .opacity))
            }
            if !notes.isEmpty { noteStrip }
            if !pictures.isEmpty || preparing > 0 { pictureStrip }
            if !files.isEmpty { fileStrip }
            if pictureSurplus > 0 {
                Text("一条最多 \(ComposerPicture.maxCount) 张图，先去掉 \(pictureSurplus) 张再发")
                    .font(Fonts.meta)
                    .foregroundStyle(Palette.warningText)
                    .padding(.leading, 8)
                    .accessibilityIdentifier("composerTooManyPictures")
            } else if fileSurplus > 0 {
                Text("一条最多附 \(ComposerFile.maxCount) 个文件，先去掉 \(fileSurplus) 个再发")
                    .font(Fonts.meta)
                    .foregroundStyle(Palette.warningText)
                    .padding(.leading, 8)
                    .accessibilityIdentifier("composerTooManyFiles")
            } else if totalSurplus > 0 {
                Text("一条最多附 \(ComposerFile.maxTotalAttachments) 个图片或文件，先去掉 \(totalSurplus) 个再发")
                    .font(Fonts.meta)
                    .foregroundStyle(Palette.warningText)
                    .padding(.leading, 8)
                    .accessibilityIdentifier("composerTooManyAttachments")
            } else if bodyTooLarge {
                Text("这条附件总大小超过单次发送上限（60 MB），先去掉部分附件再发")
                    .font(Fonts.meta)
                    .foregroundStyle(Palette.warningText)
                    .padding(.leading, 8)
                    .accessibilityIdentifier("composerBodyTooLarge")
            }
            ComposerLayout(writing: writing || hasContent, recipientAlone: typeSize.isAccessibilitySize, lift: buttonLift) {
                TextField(placeholder, text: fieldText, selection: $selection, axis: .vertical)
                    .disabled(dictation.state == .recording || dictation.state == .finishing)
                    .font(.body)
                    .foregroundStyle(Palette.ink)
                    .tint(Palette.primary)
                    .lineLimit(1...6)
                    .focused(focused)
                    .padding(.vertical, Self.fieldInset)
                    .padding(.horizontal, writing || hasContent || !hasAttachmentsSupport ? 8 : 2)
                    .accessibilityLabel(placeholder)
                    .accessibilityIdentifier("composerField")
                    .composerPart(.field)
                if hasAttachmentsSupport { plusButton.barTextSize().composerPart(.plus) }
                if let recipientWords {
                    RecipientLine(words: recipientWords, efforts: efforts, onTap: openPicker, onHold: hold)
                        .composerPart(.recipient)
                }
                HStack(spacing: 4) {
                    emoteButton
                    dictationButton
                    if let onStop, !hasContent, preparing == 0, !offline, dictation.state == .idle {
                        stopButton(onStop)
                    } else {
                        sendButton
                    }
                }
                .barTextSize()
                .composerPart(.buttons)
            }
            // A line of its own: what dictation last said stays until the microphone is used again, and must not cover it.
            if !busy, case .warning(let warning, _) = recipientWords {
                Text(warning)
                    .font(Fonts.meta)
                    .foregroundStyle(Palette.warningText)
                    .padding(.leading, 8)
                    .padding(.bottom, 2)
                    .accessibilityIdentifier("composerWarning")
            }
            if busy {
                HStack(spacing: 6) {
                    ProgressView().controlSize(.mini)
                    Text(busyText ?? app.todo.mobileText("mobile.outbox.sending"))
                }
                .font(Fonts.meta)
                .foregroundStyle(Palette.muted)
                .padding(.leading, 8)
                .padding(.bottom, 2)
                .accessibilityIdentifier("composerBusy")
            } else if let notice = dictation.notice {
                // Inside the box like the other status lines, so it never floats over the conversation.
                HStack(spacing: 10) {
                    Text(notice.hasPrefix("mobile.") ? app.todo.mobileText(notice) : app.todo.t(notice))
                        .foregroundStyle(Palette.muted)
                    if dictation.canEnable {
                        Button(app.todo.t("connectionCopy.open")) { dictate(enable: true) }
                            .buttonStyle(.plain)
                            .fontWeight(.semibold)
                            .foregroundStyle(Palette.primary)
                            .accessibilityIdentifier("enableSpeechService")
                    }
                }
                .font(Fonts.meta)
                .padding(.leading, 8)
                .padding(.bottom, 2)
            } else if dictation.state != .idle {
                Text(dictationStatus)
                    .font(Fonts.meta)
                    .foregroundStyle(Palette.muted)
                    .padding(.leading, 8)
                    .padding(.bottom, 2)
                    .accessibilityIdentifier("dictationStatus")
            } else if offline {
                Text(app.todo.mobileText(hasContent ? "mobile.offline.localDraft" : "mobile.offline.connectToSend"))
                    .font(Fonts.meta)
                    .foregroundStyle(Palette.muted)
                    .padding(.leading, 8)
                    .padding(.bottom, 2)
                    .accessibilityIdentifier("composerOfflineNotice")
            }
        }
        .padding(.horizontal, 6)
        .padding(.vertical, 6)
        .background(Palette.canvas, in: RoundedRectangle(cornerRadius: 24, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 24, style: .continuous).strokeBorder(Palette.hairlineStrong))
        .shadow(color: Palette.ink.opacity(0.08), radius: 14, y: 6)
        .overlay(alignment: .bottom) { if let pick { picker(pick) } }
        .onChange(of: text) { _, now in if now != pickedText { pick = nil } }
        .onChange(of: recipientWords == nil) { _, gone in if gone { pick = nil } }
    }

    private var sendButton: some View {
        Button(action: send) {
            Image(systemName: "arrow.up")
                .font(.body.weight(.semibold))
                .foregroundStyle(canSend ? Palette.canvas : Palette.muted)
                .frame(width: 36, height: 36)
                .background(canSend ? Palette.primary : Palette.surface3, in: Circle())
        }
        .buttonStyle(.plain)
        .disabled(!canSend)
        .accessibilityLabel(app.todo.t("chatComposerCopy.send"))
        .accessibilityIdentifier("composerSend")
    }

    private func stopButton(_ stop: @escaping () -> Void) -> some View {
        Button {
            // It stands where send was: the second tap of a double one is no stop.
            if Date.now.timeIntervalSince(sentAt) > 1 { stop() }
        } label: {
            ZStack {
                if stopping {
                    ProgressView().controlSize(.small).tint(Palette.canvas)
                } else {
                    Image(systemName: "stop.fill").font(.subheadline).foregroundStyle(Palette.canvas)
                }
            }
            .frame(width: 36, height: 36)
            .background(Palette.ink, in: Circle())
        }
        .buttonStyle(.plain)
        .disabled(stopping)
        .accessibilityLabel(app.todo.t("chatComposerCopy.stop"))
        .accessibilityIdentifier("stopButton")
    }

    private var dictationStatus: String {
        if dictation.enabling { return app.todo.mobileText("mobile.input.starting") }
        switch dictation.state {
        case .starting: return app.todo.t("microphoneCopy.opening")
        case .recording: return app.todo.t("microphoneCopy.recording")
        case .finishing, .idle: return app.todo.t("chatComposerCopy.transcribing")
        }
    }

    /// Dictated words follow the draft; two Latin words get a space between them.
    private static func appending(_ piece: String, to draft: String) -> String {
        guard let last = draft.last, let first = piece.first else { return draft + piece }
        let latin = { (c: Character) in c.isASCII && (c.isLetter || c.isNumber) }
        return draft + (latin(last) && latin(first) ? " " : "") + piece
    }

    private var dictationButton: some View {
        Button {
            if dictation.state == .recording { dictation.end() }
            else if dictation.state == .starting { dictation.cancel() }
            else { dictate(enable: false) }
        } label: {
            Image(systemName: dictation.state == .idle ? "mic" : "stop.fill")
                .font(.body.weight(.medium))
                .foregroundStyle(dictation.state == .idle ? Palette.ink : Palette.primary)
                .frame(width: 36, height: 36).contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(dictation.state == .finishing || busy)
        .accessibilityLabel(app.todo.t(dictation.state == .idle ? "chatComposerCopy.voice" : "chatComposerCopy.stopRecording"))
        .accessibilityIdentifier("macDictation")
    }

    /// Opens and closes the emote panel, as the desktop's cat button beside its send button does; on while the panel
    /// shows, over an `@` being typed as well (`emotesShown`).
    private var emoteButton: some View {
        Button { emotesOpen.toggle() } label: {
            DrawnIcon(side: 26, relativeTo: .body) { CatEmoteFaceIcon(side: $0) }
                .foregroundStyle(emotesShown ? Palette.primary : Palette.ink)
                .frame(width: 36, height: 36).contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(dictation.state != .idle)
        .accessibilityLabel("Emotes")
        .accessibilityAddTraits(emotesShown ? .isSelected : [])
        .accessibilityIdentifier("composerEmotes")
    }

    /// Writes a picked emote's code where the caret is, over what is selected, and puts the caret after it.
    private func insert(_ emote: HomeEmote) {
        let picked = HomeEmotes.inserting(emote, into: text, over: selectedUTF16)
        text = picked.text
        selectionText = picked.text
        if let idx = picked.text.utf16.index(picked.text.utf16.startIndex, offsetBy: picked.caret, limitedBy: picked.text.utf16.endIndex) {
            selection = TextSelection(insertionPoint: idx)
        }
    }

    /// The field's selection in UTF-16 units; when none is known, a place past the end (the code goes last).
    private var selectedUTF16: NSRange {
        if let caret, case .selection(let range) = caret.indices,
           let lower = Self.safeUTF16Offset(of: range.lowerBound, in: text),
           let upper = Self.safeUTF16Offset(of: range.upperBound, in: text) {
            return NSRange(location: lower, length: upper - lower)
        }
        return NSRange(location: NSNotFound, length: 0)
    }

    private var fieldText: Binding<String> {
        Binding(
            get: { Self.appending(dictation.preview, to: text) },
            set: { if dictation.state == .idle || dictation.state == .starting { text = $0 } }
        )
    }

    private func dictate(enable: Bool) {
        let current = app.client
        dictation.begin(app: app, enable: enable) { result in
            guard let current, app.isCurrent(current) else { return }
            // The draft keeps going after the dictated words: the caret waits at the end, keyboard up.
            let joined = Self.appending(result, to: text)
            text = joined
            selectionText = joined
            selection = TextSelection(insertionPoint: joined.endIndex)
            focusAfterDictation = true
        }
    }

    private func send() {
        guard dictation.state == .idle else { return }
        guard canSend else { return }
        sentAt = .now
        onSend()
        // Picking stays open for the next one; once it is sent the panel steps aside for the reply, the keyboard stays.
        emotesOpen = false
    }

    /// The buttons keep their size as the text grows: on one line with it, this sets them level with its last line.
    private var buttonLift: CGFloat { max(0, Self.fieldInset + ReadingText.main.line(typeSize) / 2 - 18) }
    private static let fieldInset: CGFloat = 9

    private var plusButton: some View {
        Menu {
            if onPick != nil {
                Button {
                    focused.wrappedValue = false
                    openPhotos()
                } label: {
                    Label("相册", systemImage: "photo.on.rectangle")
                }
                Button {
                    focused.wrappedValue = false
                    openCamera()
                } label: {
                    Label("拍照", systemImage: "camera")
                }
            }
            if onPickFile != nil {
                Button {
                    focused.wrappedValue = false
                    openFiles()
                } label: {
                    Label("文件", systemImage: "doc")
                }
            }
        } label: {
            Image(systemName: "plus")
                .font(.body.weight(.medium))
                .foregroundStyle(Palette.ink)
                .frame(width: 36, height: 36)
                .background(Palette.surface2, in: Circle())
                .contentShape(Circle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(app.todo.t("chatComposerCopy.upload"))
        .accessibilityIdentifier("composerPlus")
    }

    private func openPhotos() {
        let totalRoom = max(0, ComposerFile.maxTotalAttachments - pictures.count - files.count - preparing)
        let photoRoom = min(totalRoom, max(0, ComposerPicture.maxCount - pictures.count - preparing))
        guard photoRoom > 0 else {
            onNotice?(String(ui: "一条最多附 \(ComposerPicture.maxCount) 张图（图片和文件合计最多 \(ComposerFile.maxTotalAttachments) 个）"))
            return
        }
        pickerRoom = photoRoom
        photoPickerOpen = true
    }

    private func openCamera() {
        let totalRoom = max(0, ComposerFile.maxTotalAttachments - pictures.count - files.count - preparing)
        let photoRoom = min(totalRoom, max(0, ComposerPicture.maxCount - pictures.count - preparing))
        guard photoRoom > 0 else {
            onNotice?(String(ui: "一条最多附 \(ComposerPicture.maxCount) 张图（图片和文件合计最多 \(ComposerFile.maxTotalAttachments) 个）"))
            return
        }
        guard UIImagePickerController.isSourceTypeAvailable(.camera) else {
            onNotice?(String(ui: "这台设备现在用不了相机"))
            return
        }
        cameraOpen = true
    }

    private func openFiles() {
        let fileRoom = max(0, ComposerFile.maxCount - files.count)
        let totalRoom = max(0, ComposerFile.maxTotalAttachments - pictures.count - files.count - preparing)
        guard fileRoom > 0 else {
            onNotice?(String(ui: "一条最多附 \(ComposerFile.maxCount) 个文件"))
            return
        }
        guard totalRoom > 0 else {
            onNotice?(String(ui: "一条最多附 \(ComposerFile.maxTotalAttachments) 个图片或文件"))
            return
        }
        fileImporterOpen = true
    }

    private func handleImportedFiles(_ result: Result<[URL], Error>) {
        guard case .success(let urls) = result else { return }
        for url in urls {
            let scoped = url.startAccessingSecurityScopedResource()
            defer { if scoped { url.stopAccessingSecurityScopedResource() } }
            guard let data = try? Data(contentsOf: url), !data.isEmpty else {
                onNotice?(String(ui: "没能读取「\(url.lastPathComponent)」"))
                continue
            }
            let mime = UTType(filenameExtension: url.pathExtension)?.preferredMIMEType ?? "application/octet-stream"
            onPickFile?(OutgoingFile(name: url.lastPathComponent, type: mime, data: data))
        }
    }

    /// Beside `+`: whom what is in the composer goes to, and while the field is still empty what he is about to say.
    private var recipientWords: RecipientLine.Words? {
        guard !offline else { return nil }
        guard hasContent else { return writing && !restingRecipients.isEmpty ? .to(restingRecipients) : nil }
        if !noteRecipients.isEmpty && !text.contains("@") { return .to(noteRecipients) }
        switch routing {
        // The first words are in and nobody has asked yet: the resting cats stay, so neither the line nor the picker blinks.
        case nil: return restingRecipients.isEmpty ? nil : .checking
        case .checking: return .checking
        case .unknown: return .unknown
        case .ready(let preview):
            let cats = preview.targets.map { target in
                let known = HomeWords.cafeCat(target.catId, app: app)
                return CatRef(id: target.catId, name: target.name, model: known.model, avatarUrl: known.avatarUrl)
            }
            let names = cats.map(\.name).listed
            guard preview.unavailable.isEmpty else {
                let blocked = preview.unavailable.map(\.name).listed
                return .warning(!preview.requiresConfirmation && !names.isEmpty
                    ? app.todo.t("composerRoutingCopy.unavailableRedirect", args: [.string(blocked), .string(names)])
                    : app.todo.t("composerRoutingCopy.unavailablePluginOnly", args: [.string(blocked)]), cats)
            }
            return cats.isEmpty ? nil : .to(cats, why: preview.reasonCopyKey.map { app.todo.t($0, args: [.string(names)]) })
        }
    }

    /// The cats the notes in the box are for.
    private var noteRecipients: [CatRef] {
        var cats: [CatRef] = []
        for note in notes {
            guard let catId = note.catId, !catId.isEmpty, !cats.contains(where: { $0.id == catId }) else { continue }
            let known = HomeWords.cafeCat(catId, app: app)
            cats.append(CatRef(id: catId, name: note.catName.flatMap { $0.isEmpty ? nil : $0 } ?? known.name, model: known.model, avatarUrl: known.avatarUrl))
        }
        return cats
    }

    // MARK: The cat and its level (`RecipientPicker`)

    private func picker(_ pick: RecipientPick) -> some View {
        RecipientPicker(pick: pick, rowHeight: RecipientPicker.rowHeight(typeSize),
                        disabled: { efforts?.isDisabled($0) == true },
                        onRow: { index in
                            // The picked cat again is his "this one": it closes, as a menu does.
                            if index == pick.at, !pick.onAll { closePicker() } else { choose(index) }
                        },
                        onBar: { share, done in
                            self.pick?.setLevel(at: share)
                            if done { settleLevel() }
                        },
                        onStep: { up in
                            self.pick?.step(up: up)
                            settleLevel()
                        })
            .background {
                // Anything he touches beside it closes it, as with a menu.
                if !pick.held {
                    Color.clear
                        .contentShape(Rectangle())
                        .padding(-2000)
                        .onTapGesture { self.pick = nil }
                        .accessibilityHidden(true)
                }
            }
            .transition(.scale(scale: 0.92, anchor: .bottomLeading).combined(with: .opacity))
    }

    private func openPicker(_ cats: [CatRef]) {
        guard pick == nil, dictation.state == .idle, !busy else { return }
        guard !cats.isEmpty else { return askForCat() }
        let content = MentionPanel.build(MentionPanelInput(
            cats: app.mentionPanelCats, query: "", inThreadCatIds: inThreadCatIds, preferredCatIds: preferredCatIds, includePlugins: false))
        let fits = Int((min(room, 340) - 2 * RecipientPicker.inset) / RecipientPicker.rowHeight(typeSize)) - 1
        emotesOpen = false
        pickedText = text
        withAnimation(.easeOut(duration: 0.14)) {
            pick = RecipientPick(recipients: cats.map(\.id), content: content, also: (efforts?.changed ?? []) + preferredCatIds,
                                 limit: min(5, fits)) { efforts?[$0] }
        }
    }

    private func hold(_ phase: HoldAndSlide.Phase, _ cats: [CatRef]) {
        let height = RecipientPicker.rowHeight(typeSize)
        switch phase {
        case .held:
            guard pick == nil else { return }
            openPicker(cats)
            pick?.held = true
        case .moved(let by):
            guard var next = pick, next.held else { return }
            next.slide(by, rowHeight: height, step: 24)
            // A level on its way to the host cannot be set again yet: it does not seem to follow the finger.
            if let row = next.row, efforts?.isDisabled(row.id) == true { next.go(to: next.at) }
            pick = next
        case .ended(let by):
            guard pick?.held == true else { return }
            pick?.held = false
            // Let go where it went down, nothing is picked yet: it stays for him to tap.
            guard let picked = pick, abs(by.width) > 12 || abs(by.height) > height / 2 else { return }
            settleLevel()
            choose(picked.at)
            closePicker()
        case .cancelled:
            if pick?.held == true { closePicker() }
        }
    }

    private func closePicker() {
        withAnimation(.easeOut(duration: 0.14)) { pick = nil }
    }

    /// A cat's row: the draft goes to it, and its levels open beside it.
    private func choose(_ index: Int) {
        guard var next = pick else { return }
        guard next.rows.indices.contains(index) else {
            pick = nil
            return askForCat()
        }
        if index != next.at { next.go(to: index) }
        let addressed = next.address(text, caret: cursorUTF16)
        pick = next
        guard let addressed else { return }
        pickedText = addressed.text
        text = addressed.text
        guard inField else { return }
        selectionText = addressed.text
        selection = TextSelection(insertionPoint: addressed.text.utf16.index(addressed.text.utf16.startIndex, offsetBy: addressed.caret))
    }

    private func settleLevel() {
        guard let pick, let row = pick.row, let level = pick.level, level != row.level else { return }
        onEffort?(row.id, level)
        self.pick?.keep()
    }

    /// The name was tapped: an `@` where the caret is opens the cats to choose from, as typing one does.
    private func askForCat() {
        guard dictation.state == .idle else { return }
        emotesOpen = false
        // Read before he counts as in the field (see `caret`): in a kept draft he has not touched, the new `@` goes last.
        let asking = inField && mentionStart != nil
        var words = text, place = cursorUTF16
        if !asking {
            let at = words.utf16.index(words.utf16.startIndex, offsetBy: place)
            let mark = words[..<at].last.map { $0.isWhitespace } ?? true ? "@" : " @"
            words.insert(contentsOf: mark, at: at)
            place += mark.utf16.count
        }
        wasFocused = true
        text = words
        selectionText = words
        selection = TextSelection(insertionPoint: words.utf16.index(words.utf16.startIndex, offsetBy: place))
        focused.wrappedValue = true
    }

    private var noteStrip: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                ForEach(notes) { note in
                    HStack(spacing: 7) {
                        Button {
                            onTapNote?(note)
                        } label: {
                            HStack(spacing: 7) {
                                if let pic = note.picture {
                                    WorkPictureCropView(
                                        snapshotSrc: pic.snapshotSrc,
                                        snapshotWidth: pic.width,
                                        snapshotHeight: pic.height,
                                        region: pic.region,
                                        size: CGSize(width: 36, height: 28),
                                        cornerRadius: 5
                                    )
                                } else {
                                    Text("#\(note.index)")
                                        .font(.footnote.weight(.semibold).monospacedDigit())
                                        .foregroundStyle(Palette.primaryActive)
                                        .padding(.horizontal, 6)
                                        .padding(.vertical, 3)
                                        .background(Palette.primarySoft, in: RoundedRectangle(cornerRadius: 5, style: .continuous))
                                }
                                VStack(alignment: .leading, spacing: 1) {
                                    Text(note.body.isEmpty ? note.quote : note.body)
                                        .font(.footnote.weight(.medium))
                                        .foregroundStyle(Palette.ink)
                                        .lineLimit(1)
                                        .frame(maxWidth: 164, alignment: .leading)
                                    let detailLine = [note.picture?.name ?? note.workTitle, note.catName]
                                        .compactMap { $0?.trimmingCharacters(in: .whitespacesAndNewlines) }
                                        .filter { !$0.isEmpty }
                                        .joined(separator: " · ")
                                    if !detailLine.isEmpty {
                                        Text(detailLine)
                                            .font(.footnote)
                                            .foregroundStyle(Palette.muted)
                                            .lineLimit(1)
                                            .frame(maxWidth: 164, alignment: .leading)
                                    }
                                }
                            }
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)

                        Button {
                            onRemoveNote?(note.id)
                        } label: {
                            Image(systemName: "xmark")
                                .font(.footnote.weight(.bold)).imageScale(.small)
                                .foregroundStyle(Palette.muted)
                                .frame(width: 24, height: 24)
                                .barTextSize()
                                .contentShape(Circle())
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel(app.todo.t("replyBodyCopy.remove", args: [.string(app.todo.t("workNotePaperCopy.note"))]))
                        .accessibilityIdentifier("composerRemoveNote-\(note.index)")
                    }
                    .padding(.leading, 7)
                    .padding(.trailing, 5)
                    .padding(.vertical, 5)
                    .background(Palette.surface2, in: RoundedRectangle(cornerRadius: 11, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: 11, style: .continuous).strokeBorder(Palette.hairlineStrong))
                    .accessibilityElement(children: .contain)
                    .accessibilityIdentifier("composerNoteChip-\(note.index)")
                }
            }
            .padding(.top, 4)
            .padding(.horizontal, 8)
        }
        .accessibilityIdentifier("composerNoteStrip")
    }

    private var pictureStrip: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                ForEach(pictures) { picture in
                    Image(uiImage: picture.thumb)
                        .resizable()
                        .scaledToFill()
                        .frame(width: 60, height: 60)
                        .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                        .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).strokeBorder(Palette.hairline))
                        .accessibilityIdentifier("composerPicture")
                        .overlay(alignment: .topTrailing) {
                            Button {
                                onRemovePicture?(picture.id)
                            } label: {
                                Image(systemName: "xmark.circle.fill")
                                    .font(.title3)
                                    .symbolRenderingMode(.palette)
                                    .foregroundStyle(.white, Palette.ink.opacity(0.7))
                            }
                            .buttonStyle(.plain)
                            .offset(x: 5, y: -5)
                            .accessibilityLabel("不发这张")
                            .accessibilityIdentifier("composerRemovePicture")
                        }
                }
                ForEach(0..<preparing, id: \.self) { _ in
                    RoundedRectangle(cornerRadius: 10, style: .continuous)
                        .fill(Palette.surface2)
                        .frame(width: 60, height: 60)
                        .overlay(ProgressView().controlSize(.small))
                        .accessibilityElement()
                        .accessibilityLabel("正在准备图片")
                        .accessibilityIdentifier("composerPreparing")
                }
            }
            .padding(.top, 8)
            .padding(.horizontal, 8)
        }
    }

    private var fileStrip: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                ForEach(files) { item in
                    HStack(spacing: 6) {
                        Image(systemName: "doc")
                            .font(.footnote.weight(.medium))
                            .foregroundStyle(Palette.primary)
                        VStack(alignment: .leading, spacing: 1) {
                            Text(item.name)
                                .font(.footnote.weight(.medium))
                                .foregroundStyle(Palette.ink)
                                .lineLimit(1)
                                .frame(maxWidth: 150, alignment: .leading)
                            Text(item.sizeText)
                                .font(.footnote)
                                .foregroundStyle(Palette.faint)
                        }
                        Button {
                            onRemoveFile?(item.id)
                        } label: {
                            Image(systemName: "xmark")
                                .font(.footnote.weight(.bold)).imageScale(.small)
                                .foregroundStyle(Palette.muted)
                                .frame(width: 20, height: 20)
                                .barTextSize()
                                .contentShape(Circle())
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel("移除文件 \(item.name)")
                    }
                    .padding(.leading, 9)
                    .padding(.trailing, 5)
                    .padding(.vertical, 6)
                    .background(Palette.surface2, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).strokeBorder(Palette.hairline))
                    .accessibilityIdentifier("composerFile")
                }
            }
            .padding(.top, 4)
            .padding(.horizontal, 8)
        }
    }
}

/// Grey warm quote strip sitting directly above the composer while quoting a message excerpt.
struct QuoteComposerBar: View {
    @Environment(AppModel.self) private var app
    let quote: DraftQuote
    var onClear: () -> Void

    var body: some View {
        HStack(alignment: .center, spacing: 8) {
            VStack(alignment: .leading, spacing: 2) {
                if let author = quote.authorName, !author.isEmpty {
                    Text(app.todo.t("replyBodyCopy.replyBy", args: [.string(author)]))
                        .font(.footnote.weight(.semibold))
                        .foregroundStyle(Palette.primaryActive)
                }
                EmoteWords(text: quote.text, style: .label)
                    .font(.footnote)
                    .foregroundStyle(Palette.body)
                    .lineLimit(2)
                    .multilineTextAlignment(.leading)
            }
            .padding(.leading, 9)
            .overlay(alignment: .leading) {
                Capsule()
                    .fill(Palette.primary)
                    .frame(width: 2.5)
                    .padding(.vertical, 1)
            }
            Spacer(minLength: 4)
            Button(action: onClear) {
                Image(systemName: "xmark")
                    .font(.footnote.weight(.semibold)).imageScale(.small)
                    .foregroundStyle(Palette.muted)
                    .frame(width: 24, height: 24)
                    .barTextSize()
                    .contentShape(Circle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel(app.todo.t("replyBodyCopy.remove", args: [.string(app.todo.t("replyBodyCopy.quote"))]))
            .accessibilityIdentifier("clearQuoteButton")
        }
        .fixedSize(horizontal: false, vertical: true)
        .padding(.horizontal, 10)
        .padding(.vertical, 8)
        .background(Palette.surface2, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).strokeBorder(Palette.hairline))
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("composerQuoteBar")
    }
}

/// System camera wrapper for the composer `+` menu.
private struct CameraPicker: UIViewControllerRepresentable {
    var onCapture: (UIImage) -> Void
    var onCancel: () -> Void

    func makeCoordinator() -> Coordinator { Coordinator(onCapture: onCapture, onCancel: onCancel) }

    func makeUIViewController(context: Context) -> UIImagePickerController {
        let picker = UIImagePickerController()
        picker.sourceType = .camera
        picker.delegate = context.coordinator
        return picker
    }

    func updateUIViewController(_ uiViewController: UIImagePickerController, context: Context) {}

    final class Coordinator: NSObject, UINavigationControllerDelegate, UIImagePickerControllerDelegate {
        let onCapture: (UIImage) -> Void
        let onCancel: () -> Void

        init(onCapture: @escaping (UIImage) -> Void, onCancel: @escaping () -> Void) {
            self.onCapture = onCapture
            self.onCancel = onCancel
        }

        func imagePickerControllerDidCancel(_ picker: UIImagePickerController) {
            onCancel()
        }

        func imagePickerController(_ picker: UIImagePickerController, didFinishPickingMediaWithInfo info: [UIImagePickerController.InfoKey: Any]) {
            if let image = info[.originalImage] as? UIImage {
                onCapture(image)
            } else {
                onCancel()
            }
        }
    }
}

/// Fades the work surface out under the floating composer so text does not collide with it.
struct ComposerBackdrop: View {
    var body: some View {
        LinearGradient(
            stops: [
                .init(color: Palette.surface1.opacity(0), location: 0),
                .init(color: Palette.surface1.opacity(0.92), location: 0.35),
                .init(color: Palette.surface1, location: 1),
            ],
            startPoint: .top, endPoint: .bottom
        )
        .ignoresSafeArea(edges: .bottom)
    }
}

import CatCafeKit
import SwiftUI
import UIKit

/// One conversation. Its presentation comes from `conversation.presentation`: a lead conversation reads as bubbles,
/// unless he turns its group chat view on.
struct ConversationView: View {
    @Environment(AppModel.self) private var app
    let conversationId: String
    let focusMessageId: String?

    var body: some View {
        ConversationScreen(store: app.store(for: conversationId), focusMessageId: focusMessageId)
    }
}

struct ConversationScreen: View {
    @Environment(AppModel.self) private var app
    @Bindable var store: ConversationStore
    let focusMessageId: String?
    /// True when embedded inside the bottom 「总」 tab (Screen 3): uses the v6 Screen-3 top bar
    /// (`[☰] [🐱 总 · <cat>] [✎]`), keeps the bottom tab bar visible, and relies on `AppModel.embeddedGeneralId`
    /// for foreground focus rather than pushing into `openScreens`.
    var embeddedAsGeneral: Bool = false
    /// True when embedded inside Screen 8's bottom "聊这件作品" sheet: suppresses the navigation bar
    /// and relies on `AppModel.workChatConversationId` for focus/read tracking.
    var embeddedInWorkSheet: Bool = false

    /// What is open over the conversation: the page about it, or one of the things that page leads to. One takes
    /// another's place, so they never pile up.
    private enum Panel: String, Identifiable {
        case page, family, works, tasks, look
        var id: String { rawValue }
    }
    @State private var panel: Panel?
    @State private var works = ConversationWorks()
    @State private var efforts = ConversationEfforts()
    @State private var openSubagents: SubagentsTarget?
    /// A cat whose avatar or name was tapped in this conversation: opens the bottom Cat Profile Card.
    @State private var presentedCat: PresentedCat?
    /// Local-only single-cat message filter (cleared when leaving this conversation).
    @State private var onlyCatId: String?
    /// Execution detail opened from「看它在干什么 ›」inside the Cat Profile Card.
    @State private var inspectedExecution: HomeLiveExecution?
    @State private var pendingInspection: HomeLiveExecution?
    @State private var focusComposerAfterCatCard = false
    /// A file link he tapped in a reply: the phone says it opens on the desktop.
    @State private var openedPath: WorkspacePath?
    /// A file path in a cat reply he tapped (Task 640 ⑨): its read-only preview.
    @State private var openedFile: FileChip.Open?

    private struct PresentedCat: Identifiable {
        let cat: CatRef
        var id: String { cat.id }
    }
    /// These layouts present the same group conversation. Neither applies a single-cat filter.
    @State private var showOriginal = false
    /// The one earlier reply whose icons a tap brought up (`MessageActionRow`).
    @State private var actionsShown: String?
    /// What opens once the panel has gone.
    @State private var afterPanel: (() -> Void)?
    /// Scroll observations feed read receipts, paging and auto-follow. None of
    /// them draws a row. Publishing them back into the layout that produced them
    /// can keep the lazy stack resizing while scrolling to an older message.
    private final class Viewport {
        var visibleRows: Set<String> = []
        var follow = FollowNewest()
        var settling: Task<Void, Never>?
        /// Opened at an older message: until the list is there, what comes in must not take it to the bottom.
        var atFocus = false
        /// The list's own scroll view, asked whether a finger has it. SwiftUI's phases cannot tell: a finger that lands
        /// during a scroll of ours goes unreported until it moves, and a scroll begun under it reports the list at rest
        /// when it ends, though the finger still drags.
        weak var list: UIScrollView?
        var touched: Bool { list.map { $0.isTracking || $0.isDragging || $0.isDecelerating } ?? false }
        /// Whether the end of the newest message is in reach, asked of the list. What SwiftUI reports as the list moves can
        /// miss that it left the bottom while messages keep coming, and then says "in reach" from any distance.
        var nearBottom: Bool { list.map { $0.below < ScrollEdges.bottomReach } ?? follow.nearBottom }
        var pagingReady = false
        var nearTop = false
        /// An older page is laid out and the list not yet back where it was: what is reported then is not the reader's place.
        var placing = false
        /// Which long body is being held in place (`holdInPlace`): a hold cancelled by a newer one leaves `placing` to it.
        var hold = 0
    }
    @State private var viewport = Viewport()
    @Environment(\.scenePhase) private var scenePhase
    @State private var highlightId: String?
    @FocusState private var composerFocused: Bool
    @State private var headerHeight: CGFloat = 0
    @State private var barsAboveComposer: CGFloat = 0

    private var isLead: Bool { store.conversation?.presentation == .lead }

    /// What this screen shows now.
    private var presentation: Presentation { isLead && !showOriginal ? .lead : .plain }

    var body: some View {
        // What the screen gives this conversation above the keyboard, read here because the content's own size grows
        // past it when the composer asks for too much.
        GeometryReader { screen in
            VStack(spacing: 0) {
                VStack(spacing: 0) {
                    if !embeddedInWorkSheet {
                        OfflineBar()
                    }
                    if embeddedAsGeneral { generalTopBar }
                    if let onlyCatId {
                        catFilterBanner(catId: onlyCatId)
                    }
                }
                .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { headerHeight = $0 }
                messages
            }
            .pageBackground()
            .safeAreaInset(edge: .bottom, spacing: 0) {
                VStack(spacing: 0) {
                    VStack(spacing: 0) {
                        if store.replacedDraft != nil {
                            UndoDraftChip { store.undoReplacedDraft() }
                                .padding(.top, 8)
                                .transition(.move(edge: .bottom).combined(with: .opacity))
                        }
                    }
                    .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { barsAboveComposer = $0 }
                    // What he types here stays on this phone; the desktop composer keeps its own.
                    ComposerBar(
                        text: Binding(get: { store.draft }, set: { store.editDraft($0) }),
                        placeholder: composerPlaceholder,
                        offline: app.connection.isOffline,
                        focused: $composerFocused,
                        routing: store.routing,
                        restingRecipients: store.defaultRecipients,
                        efforts: efforts,
                        onEffort: { catId, level in Task { await efforts.choose(level, for: catId, in: store, app: app) } },
                        quote: store.draftQuote,
                        notes: store.draftNotes,
                        pictures: store.pictures,
                        files: store.files,
                        inThreadCatIds: store.inThreadCatIds,
                        preferredCatIds: store.preferredCatIds,
                        includeThreadGroup: true,
                        // The header stays; the messages may shrink to nothing while the `@` panel is open.
                        room: screen.size.height - headerHeight - barsAboveComposer,
                        onPick: store.attach,
                        onRemovePicture: store.detach,
                        onPickFile: store.attachFile,
                        onRemoveFile: store.detachFile,
                        onTapNote: { draftNote in
                            openWorkFromNote(
                                contentRef: draftNote.contentRef,
                                ownerRevision: draftNote.ownerRevision,
                                title: draftNote.workTitle,
                                annotationId: draftNote.annotationId
                            )
                        },
                        onRemoveNote: { store.removeDraftNote(id: $0) },
                        onClearQuote: { store.setQuote(nil) },
                        onNotice: { store.toast = $0 },
                        onStop: store.conversation?.status.stoppableRun == nil ? nil : { Task { await store.stop() } },
                        stopping: store.stopping
                    ) {
                        store.sendComposer()
                    }
                }
                .animation(.easeOut(duration: 0.2), value: store.replacedDraft)
                // Whom the text goes to follows the text, however it changed.
                .onChange(of: store.draft) { _, _ in store.refreshRouting() }
                .onChange(of: store.draftNotes) { _, _ in store.refreshRouting(after: .zero) }
                .onChange(of: app.connection.isOffline) { _, offline in if !offline { store.refreshRouting(after: .zero) } }
                .task { store.refreshRouting(after: .zero) }
                // As he opens the conversation, and again as he goes to write: another screen may have set a level since.
                .task(id: composerFocused) { await efforts.load(store.id, app: app) }
                .background(ComposerBackdrop())
            }
        }
        .task(id: store.replacedDraft) {
            // The 撤销 offer stays for a moment only.
            guard store.replacedDraft != nil else { return }
            try? await Task.sleep(for: .seconds(5))
            guard !Task.isCancelled else { return }
            store.replacedDraft = nil
        }
        .navigationBarTitleDisplayMode(.inline)
        .toolbarRole(.editor)
        .toolbar((embeddedAsGeneral || embeddedInWorkSheet) ? .hidden : .visible, for: .navigationBar)
        .toolbarBackground(Palette.surface1, for: .navigationBar)
        .toolbarBackground(.visible, for: .navigationBar)
        .toolbar {
            if !embeddedAsGeneral && !embeddedInWorkSheet {
                ToolbarItem(placement: .principal) {
                    ConversationTitleButton(title: title, cat: store.headerCat, status: store.conversation?.status) { show(.page) }
                }
                // One item: the gaps the system puts between several leave the title half its words.
                ToolbarItem(placement: .topBarTrailing) {
                    HStack(spacing: 2) {
                        if hasFamily {
                            familyButton
                        } else if worksCount > 0 {
                            WorksButton(count: worksCount) { show(.works) }
                        }
                        InboxButton(inToolbar: true)
                        moreButton
                    }
                }
            }
        }
        .overlay(alignment: .top) {
            if !embeddedInWorkSheet { ConversationInboxBanner(conversationId: store.id) }
        }
        .toast($store.toast)
        // A cat reply's sticker button and strip stick and peel through the conversation's store.
        .environment(store)
        // Links in Markdown: in-app ones push a conversation or group, the rest open Safari.
        .environment(\.openURL, OpenURLAction { url in
            if let link = InAppLink(url) {
                composerFocused = false
                if embeddedInWorkSheet {
                    app.presentedWork = nil
                }
                app.open(link)
                return .handled
            }
            if let open = FileChip.open(url) {
                composerFocused = false
                leavePanel { openedFile = open }
                return .handled
            }
            if let path = WorkspacePath(url) {
                composerFocused = false
                leavePanel { openedPath = path }
                return .handled
            }
            return url.scheme == "http" || url.scheme == "https" ? .systemAction : .discarded
        })
        .sheet(item: $panel, onDismiss: panelGone) { shown in panelView(shown) }
        // The low panel leaves the conversation in reach: what he opens there takes the panel's place.
        .environment(\.leavePanel, LeavePanel { open in leavePanel(then: open) })
        .onChange(of: app.sheetShown) { _, shown in if shown, panel == .look { panel = nil } }
        .onChange(of: app.path.count) { _, _ in if panel == .look { panel = nil } }
        .sheet(item: $openSubagents) { SubagentsSheet(target: $0, store: store) }
        .sheet(item: $openedPath) { WorkspacePathSheet(path: $0) }
        .sheet(item: $openedFile) { FilePreviewSheet(open: $0, references: store.fileReferences) }
        .sheet(item: $presentedCat, onDismiss: handleCatCardDismiss) { presented in
            CatProfileCardSheet(
                cat: presented.cat,
                store: store,
                efforts: efforts,
                onMention: { handle in
                    store.appendMention(handle)
                    focusComposerAfterCatCard = true
                    presentedCat = nil
                },
                onOnlyCat: { catId in
                    onlyCatId = catId
                    presentedCat = nil
                },
                onInspect: { execution in
                    pendingInspection = execution
                    presentedCat = nil
                }
            )
        }
        .sheet(item: $inspectedExecution) { HomeExecutionInspection(execution: $0) }
        .onAppear {
            // Before focus is sent and live messages merge: what the latest page must reach.
            store.willAppear()
            if !embeddedAsGeneral && !embeddedInWorkSheet {
                app.didOpen(store.id)
            }
            if app.mentionCats.isEmpty || app.mentionPanelCats.isEmpty || app.catsMetadata.isEmpty { Task { await app.refreshCats() } }
        }
        .onDisappear {
            onlyCatId = nil
            viewport.settling?.cancel()
            viewport.follow.rest(version: store.version, nearBottom: viewport.nearBottom)
            store.leftEnd()
            if !embeddedAsGeneral && !embeddedInWorkSheet {
                app.didClose(store.id)
            }
        }
        // Read is what he has open in the foreground: this conversation on top with no sheet or dialog
        // over it and the app active. Scrolling up through older history still counts incoming messages
        // as read (unread watermark only; an unanswered @ still waits when he leaves). Coming back into
        // view starts a new visit, which says what is shown again.
        .onChange(of: readWhileViewing, initial: true) { _, shown in
            if let shown { store.showed(shown) } else { store.leftEnd() }
        }
        .animation(.easeOut(duration: 0.2), value: app.connection)
        .task(id: [store.id, store.messages.last?.id ?? ""]) {
            if !embeddedInWorkSheet { await works.load(store.id, app: app) }
        }
    }

    /// The delivered messages to mark read while the owner is viewing this conversation in the foreground;
    /// nil when another screen, sheet, dialog or the background is in the way.
    private var readWhileViewing: [String]? {
        guard panel == nil || panel == .look, openSubagents == nil, presentedCat == nil, inspectedExecution == nil,
              scenePhase == .active, app.isForegroundVisible(store.id)
        else { return nil }
        var ids = store.messageIds(inRows: viewport.visibleRows)
        if let latest = store.messages.last?.id, !ids.contains(latest) {
            ids.append(latest)
        }
        return ids
    }

    private func show(_ next: Panel) {
        composerFocused = false
        panel = next
    }

    @ViewBuilder private func panelView(_ shown: Panel) -> some View {
        switch shown {
        case .page:
            ConversationPage(
                store: store, efforts: efforts, worksCount: worksCount,
                groupChat: isLead ? Binding(get: { showOriginal }, set: { on in withAnimation(.easeOut(duration: 0.2)) { showOriginal = on } }) : nil,
                onFamily: { show(.family) }, onWorks: { show(.works) }, onTasks: { show(.tasks) }, onLook: { show(.look) }
            )
        case .family:
            if let conversation = store.conversation {
                FamilySheet(conversation: conversation, parent: store.parent, summary: store.children,
                            worksCount: worksCount, onWorks: { show(.works) }) { picked in
                    app.seed(picked)
                    leavePanel { app.path.append(.conversation(id: picked.id, focusMessageId: nil)) }
                } onParent: { parent in
                    // Up the family may lead back to a screen under this one.
                    leavePanel { app.open(parent: parent) }
                }
            }
        case .works:
            ConversationWorksSheet(works: works.works(in: store.id)) { picked in
                leavePanel { app.openWork(picked) }
            }
        case .tasks:
            ConversationTasksSheet(conversationId: store.id, conversationTitle: title) { task in
                leavePanel { app.path.append(.task(id: task.id, title: task.title)) }
            }
        case .look:
            LookPanel { show(.page) }
        }
    }

    /// Opens something once what is open here has gone: two cannot stand over the conversation at once.
    private func leavePanel(then open: @escaping () -> Void) {
        // A second tap while the panel is still leaving takes the first one's place.
        guard panel != nil || afterPanel != nil else { return open() }
        afterPanel = open
        panel = nil
    }

    private func panelGone() {
        let open = afterPanel
        afterPanel = nil
        open?()
    }

    private func openCatCard(_ cat: CatRef) {
        composerFocused = false
        leavePanel { presentedCat = PresentedCat(cat: cat) }
    }

    private func openWorkFromNote(contentRef: String, ownerRevision: Int, title: String, annotationId: String) {
        composerFocused = false
        app.openWork(
            contentRef: contentRef,
            ownerRevision: ownerRevision,
            title: title,
            focusAnnotationId: annotationId,
            threadId: store.id,
            threadTitle: self.title,
            cat: store.headerCat ?? store.conversation?.cat
        )
    }

    private func handleCatCardDismiss() {
        if let execution = pendingInspection {
            pendingInspection = nil
            inspectedExecution = execution
            return
        }
        if focusComposerAfterCatCard {
            focusComposerAfterCatCard = false
            Task { @MainActor in
                composerFocused = true
            }
        }
    }

    private func catFilterBanner(catId: String) -> some View {
        let name = knownCat(catId).name
        return HStack(spacing: 8) {
            Text(String(ui: "只看\(name)的回话"))
                .font(.footnote.weight(.medium))
                .foregroundStyle(Palette.body)
                .lineLimit(1)
            Text("·")
                .font(.footnote)
                .foregroundStyle(Palette.faint)
            Button {
                withAnimation(.easeOut(duration: 0.18)) { onlyCatId = nil }
            } label: {
                Text(String(ui: "全部显示"))
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(Palette.primaryActive)
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("catFilterShowAll")
            Spacer(minLength: 0)
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 8)
        .background(Palette.surface2)
        .overlay(alignment: .bottom) { Rectangle().fill(Palette.hairline).frame(height: 1) }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("catFilterBanner")
    }

    private var composerPlaceholder: String {
        // In the field, the line over it says to whom.
        if composerFocused { return String(ui: "输入消息…") }
        let separator = app.todo.language == .en ? ", " : "、"
        if let names = ConversationPlaceholder.joinedNames(from: store.defaultRecipients, separator: separator) {
            return app.todo.t("composerRoutingCopy.sendTo") + " " + names + "…"
        }
        return String(ui: "输入消息…")
    }

    // MARK: The line above it

    private var generalTopBar: some View {
        HStack(spacing: 12) {
            HeaderCircleButton(systemName: "line.3.horizontal", accessibilityLabel: app.todo.t("newConversationCopy.expandSidebar"), identifier: "drawerButton") {
                composerFocused = false
                withAnimation(.easeOut(duration: 0.22)) { app.drawerOpen = true }
            }

            Spacer(minLength: 4)
            familyButton
            InboxButton()
            Button { show(.page) } label: {
                HStack(spacing: 8) {
                    if let cat = store.headerCat {
                        AvatarView(cat: cat, size: 26, ring: false, spinning: store.conversation?.status.kind.isActive ?? false)
                    }
                    Text(generalHeaderTitle)
                        .font(.body.weight(.semibold))
                        .foregroundStyle(Palette.ink)
                        .lineLimit(1)
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("generalHeaderTitle")

            Spacer(minLength: 4)

            HeaderCircleButton(systemName: "square.and.pencil", accessibilityLabel: app.todo.t("newConversationCopy.pageTitle"), identifier: "newConversationButton") {
                composerFocused = false
                app.openNewConversation()
            }
        }
        .padding(.horizontal, 18)
        .padding(.top, 6)
        .padding(.bottom, 10)
        .background(Palette.surface1)
        .overlay(alignment: .bottom) { Rectangle().fill(Palette.hairline).frame(height: 1) }
    }

    private var generalHeaderTitle: String {
        if let name = store.headerCat?.name, !name.isEmpty {
            return String(ui: "总 · \(name)")
        }
        return String(ui: "总")
    }

    private var moreButton: some View {
        Button { show(.page) } label: {
            Image(systemName: "ellipsis")
                .font(.body.weight(.semibold))
                .foregroundStyle(Palette.ink)
                .frame(minWidth: 30, minHeight: 34)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(app.todo.t("threadActionsCopy.menu"))
        .accessibilityIdentifier("conversationMore")
    }

    private var title: String {
        if let title = store.conversation?.title, !title.isEmpty { return title }
        return app.todo.t("conversationViewCopy.untitledConversation")
    }

    private var hasFamily: Bool { (store.children?.total ?? 0) > 0 || store.parent != nil }
    private var worksCount: Int { works.count(in: store.id) }

    private var familyButton: some View {
        FamilyButton(children: store.children, parent: store.parent, inToolbar: !embeddedAsGeneral) { show(.family) }
    }

    // MARK: Messages

    private var filteredLayoutAndRows: (layout: MemoryReceipts.Layout, rows: [ConversationRow]) {
        guard let onlyCatId else {
            let layout = store.memoryLayout
            return (layout, store.rows(layout))
        }
        let handles = CatProfileCardModel.handlesByCatId(panelCats: app.mentionPanelCats, mentionCats: app.mentionCats)
        let filtered = CatProfileCardModel.filterMessages(
            store.messages,
            forCatId: onlyCatId,
            leadCatId: store.leadCatId,
            handlesByCatId: handles
        )
        let layout = MemoryReceipts.fold(filtered)
        return (layout, store.rows(layout, onlyCatId: onlyCatId))
    }

    /// Until there is something to show, a spinner (or the error); the list is created only
    /// once it has content, so its bottom anchor lands on the newest message.
    @ViewBuilder private var messages: some View {
        let current = filteredLayoutAndRows
        if current.rows.isEmpty {
            emptyState
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .contentShape(Rectangle())
                .onTapGesture { composerFocused = false }
                .task { await store.loadIfNeeded() }
        } else {
            messageList(layout: current.layout, rows: current.rows)
        }
    }

    private func messageList(layout: MemoryReceipts.Layout, rows: [ConversationRow]) -> some View {
        ScrollViewReader { proxy in
            ScrollView {
                // LazyVStack keeps 200-300 message threads smooth with read-only UITextView cells;
                // older paging is gated by ScrollEdges geometry (nearTop + pagingReady).
                LazyVStack(alignment: .leading, spacing: 16) {
                    if store.hasMore { olderRow(proxy) }
                    ForEach(Array(rows.enumerated()), id: \.element.id) { index, row in
                        rowView(row, previous: index > 0 ? rows[index - 1] : nil, folds: layout.folds,
                                goesOn: index + 1 < rows.count && Self.goesOn(row, in: rows[index + 1], folds: layout.folds)).id(row.id)
                    }
                    Color.clear
                        .frame(height: 1)
                        .id("bottom")
                }
                .scrollTargetLayout()
                .environment(\.foldToggle, FoldToggle { anchor, opening, toggle in holdInPlace(anchor, opening: opening, toggle: toggle) })
                .background(ListFinder { viewport.list = $0 })
                .padding(.horizontal, 16)
                .padding(.top, 14)
                .padding(.bottom, 10)
            }
            // Any part on screen counts: a reply taller than the screen never shows half of itself at once.
            .onScrollTargetVisibilityChange(idType: String.self, threshold: 0.01) { ids in
                let next = Set(ids)
                guard next != viewport.visibleRows else { return }
                viewport.visibleRows = next
                if let shown = readWhileViewing { store.showed(shown) }
            }
            .modifier(ScrollEdges { top, bottom in
                guard !viewport.placing else { return }
                viewport.nearTop = top
                viewport.follow.reached(bottom: bottom, version: store.version)
                maybeLoadOlder(proxy)
            } onHeld: { held in
                if held {
                    viewport.settling?.cancel()
                    viewport.follow.grabbed(version: store.version)
                } else {
                    letGo(proxy)
                }
            })
            .defaultScrollAnchor(.bottom)
            .scrollDismissesKeyboard(.interactively)
            // A first tap must not move the bubble under the second tap while
            // UIKit is selecting a word. Only a completed single tap dismisses.
            .simultaneousGesture(
                TapGesture(count: 2).exclusively(before: TapGesture()).onEnded { taps in
                    if case .second = taps { composerFocused = false }
                }
            )
            .onChange(of: store.version) {
                guard !headedToAnOlderMessage, viewport.follow.arrived(version: store.version) else { return }
                bringToNewest(proxy)
            }
            .onChange(of: store.pending.count) { old, new in
                // The owner just sent: always follow to the bottom.
                if new > old {
                    viewport.follow.wrote()
                    bringToNewest(proxy)
                }
            }
            .task {
                if let target = focusMessageId {
                    viewport.atFocus = false
                    await store.loadIfNeeded()
                    guard !Task.isCancelled else { return }
                    await scroll(to: target, proxy: proxy)
                    viewport.atFocus = true
                } else {
                    // The first layout passes of a long list settle over a few frames; a single
                    // scroll before them is lost, so land on the newest message across them.
                    for delay in [0, 80, 250] {
                        try? await Task.sleep(for: .milliseconds(delay))
                        guard !Task.isCancelled else { return }
                        proxy.scrollTo("bottom", anchor: .bottom)
                    }
                    viewport.follow.landed(version: store.version)
                    // Content shown from the cache is refreshed in the background.
                    let hadMessages = !store.messages.isEmpty
                    await store.loadIfNeeded()
                    if !hadMessages {
                        // The first page arrived after the list appeared (a running conversation
                        // shows its thinking row before any message): land on the newest message.
                        for delay in [0, 80, 250] {
                            try? await Task.sleep(for: .milliseconds(delay))
                            guard !Task.isCancelled else { return }
                            proxy.scrollTo("bottom", anchor: .bottom)
                        }
                        viewport.follow.landed(version: store.version)
                    }
                }
                try? await Task.sleep(for: .milliseconds(700))
                guard !Task.isCancelled else { return }
                viewport.pagingReady = true
                // Only a short conversation that fits on screen pages right away. The list itself is asked: the last
                // report can be from before it was at the newest message.
                if let list = viewport.list { viewport.nearTop = list.above < ScrollEdges.topReach }
                if viewport.follow.following { maybeLoadOlder(proxy) }
            }
        }
    }

    /// The list is on its way to an older message, or shows the one it was sent to: nothing takes it to the bottom but
    /// the owner writing.
    private var headedToAnOlderMessage: Bool {
        highlightId != nil || (focusMessageId != nil && !viewport.atFocus)
    }

    /// A long message is measured over several frames, more of them on a busy phone, and until then a scroll stops
    /// short of its end: scroll until the bottom stays in reach. Never under a finger: it waits for a tap to be over, and
    /// a drag cancels it.
    /// A long body opens or closes under his finger: its top stays where it was on screen (`FoldPlace`). The list keeps
    /// to its bottom and measures the text over a few frames, so the top is put back after each; the newest-message
    /// follow and a scroll to it still under way are held off, or they take him down past the text (01-01).
    private func holdInPlace(_ anchor: UIView?, opening: Bool, toggle: @escaping () -> Void) {
        guard let list = viewport.list, let anchor, anchor.window != nil else { toggle(); return }
        func contentY() -> Double { anchor.convert(CGPoint.zero, to: list).y }
        let want = FoldPlace.top(was: contentY() - list.contentOffset.y, opening: opening, visibleTop: list.adjustedContentInset.top)
        viewport.settling?.cancel()
        viewport.placing = true
        viewport.hold += 1
        let hold = viewport.hold
        viewport.follow.rest(version: store.version, nearBottom: false)
        toggle()
        viewport.settling = Task {
            defer { if viewport.hold == hold { viewport.placing = false } }
            for pause in [0, 16, 16, 33, 50, 80, 120, 200, 300] {
                try? await Task.sleep(for: .milliseconds(pause))
                guard !Task.isCancelled else { return }
                guard anchor.window != nil, !viewport.touched else { break }
                let y = FoldPlace.offset(contentY: contentY(), at: want, insetTop: list.adjustedContentInset.top,
                                         insetBottom: list.adjustedContentInset.bottom,
                                         contentHeight: list.contentSize.height, frameHeight: list.bounds.height)
                if abs(list.contentOffset.y - y) > 0.5 { list.setContentOffset(CGPoint(x: list.contentOffset.x, y: y), animated: false) }
            }
            viewport.follow.rest(version: store.version, nearBottom: viewport.nearBottom)
        }
    }

    private func bringToNewest(_ proxy: ScrollViewProxy, animated: Bool = true) {
        func scroll(animated: Bool = true) {
            if viewport.touched { return }
            withAnimation(animated ? .easeOut(duration: 0.2) : nil) { proxy.scrollTo("bottom", anchor: .bottom) }
        }
        scroll(animated: animated)
        viewport.settling?.cancel()
        viewport.settling = Task {
            var inReach = 0, tries = 0
            while inReach < 3, tries < 20 {
                try? await Task.sleep(for: .milliseconds(150))
                guard !Task.isCancelled else { return }
                if viewport.touched { continue }
                tries += 1
                let there = viewport.nearBottom
                if there { viewport.follow.reached(bottom: true, version: store.version) }
                inReach = there ? inReach + 1 : 0
                if inReach < 3 { scroll() }
            }
            viewport.follow.settled(version: store.version)
        }
    }

    /// The list is reported at rest after a drag: once no finger has it, it goes on from where it is.
    private func letGo(_ proxy: ScrollViewProxy) {
        viewport.settling?.cancel()
        viewport.settling = Task {
            while viewport.touched {
                try? await Task.sleep(for: .milliseconds(50))
                guard !Task.isCancelled else { return }
            }
            guard viewport.follow.released(version: store.version, nearBottom: viewport.nearBottom) else { return }
            if headedToAnOlderMessage {
                viewport.follow.rest(version: store.version, nearBottom: viewport.nearBottom)
            } else {
                bringToNewest(proxy)
            }
        }
    }

    /// The row above the oldest loaded message: a spinner while paging; on iOS 17, where
    /// the scroll position is not observable, a button to load the page before.
    @ViewBuilder private func olderRow(_ proxy: ScrollViewProxy) -> some View {
        HStack {
            Spacer()
            if store.loadingOlder {
                ProgressView().controlSize(.small)
            } else if !ScrollEdges.observable {
                Button("更早的消息") { Task { await loadOlder(proxy) } }
                    .font(.footnote.weight(.medium))
                    .foregroundStyle(Palette.primaryActive)
            }
            Spacer()
        }
        .frame(minHeight: 22)
    }

    /// Scrolling up near the oldest loaded message fetches the page before it.
    private func maybeLoadOlder(_ proxy: ScrollViewProxy) {
        guard viewport.pagingReady, store.hasMore, !store.loadingOlder, viewport.nearTop else { return }
        Task { await loadOlder(proxy) }
    }

    /// Loads one older page and leaves the reader where they were: at the newest message, when the conversation was short
    /// enough to show both ends, or at the message on top.
    private func loadOlder(_ proxy: ScrollViewProxy) async {
        let first = store.rows.first { if case .message = $0 { true } else { false } }?.id
        let page = await store.loadOlder {
            // Under a finger the list does not stay where it is put: the finger's next move takes it back to where it was,
            // which is now the top of what came in, a page too far up.
            while viewport.touched { try? await Task.sleep(for: .milliseconds(50)) }
        }
        if page == .outdated {
            // Nothing moved, so nothing is reported: a reader at the top of the new list would never get what is before it.
            if let list = viewport.list { viewport.nearTop = list.above < ScrollEdges.topReach }
            maybeLoadOlder(proxy)
        }
        guard page == .wentIn else { return }
        let following = viewport.follow.olderPageGoesIn(version: store.version, nearBottom: viewport.nearBottom)
            && !headedToAnOlderMessage
        let top = store.rows.first { row in
            if case .message = row { viewport.visibleRows.contains(row.id) } else { false }
        }?.id ?? first
        // A scroll goes by the last layout. Without the new rows in it, it ends at the first of them, a page too far up;
        // so they are laid out now, and the list is back in place before anything is drawn.
        viewport.placing = true
        viewport.list?.layOutPage()
        viewport.placing = false
        if following { bringToNewest(proxy, animated: false) } else if let top { proxy.scrollTo(top, anchor: .top) }
        viewport.list?.layOutPage()
    }

    @ViewBuilder private var emptyState: some View {
        switch store.loadState {
        case .loading, .idle:
            ProgressView()
        case .failed(let reason):
            VStack(spacing: 10) {
                Text(reason).font(.subheadline).foregroundStyle(Palette.muted)
                Button(app.todo.t("messageReadingCopy.retry")) { Task { await store.refresh() } }
                    .buttonStyle(.bordered)
                    .tint(Palette.primary)
            }
        case .loaded:
            let key = onlyCatId != nil ? "conversationViewCopy.noRecordedActivity" : "conversationViewCopy.emptyMessages"
            Text(app.todo.t(key)).font(.subheadline).foregroundStyle(Palette.muted)
        }
    }

    private func scroll(to messageId: String, proxy: ScrollViewProxy) async {
        guard await store.ensureLoaded(messageId: messageId),
              let message = store.messages.first(where: { $0.id == messageId })
        else {
            store.toast = String(ui: "那条消息太早了，手机上翻不到")
            return
        }
        // A folded memory receipt is drawn under the row that carries it.
        let carrier = store.carrierId(of: messageId)
        let target = store.messages.first { $0.id == carrier } ?? message
        viewport.settling?.cancel()
        highlightId = target.id
        try? await Task.sleep(for: .milliseconds(150))
        withAnimation { proxy.scrollTo(ConversationRow.message(target).id, anchor: .center) }
        try? await Task.sleep(for: .seconds(4))
        viewport.follow.rest(version: store.version, nearBottom: viewport.nearBottom)
        withAnimation(.easeOut(duration: 0.6)) { highlightId = nil }
    }

    // MARK: Rows

    /// `goesOn`: the next row carries on with what this cat says.
    @ViewBuilder private func rowView(_ row: ConversationRow, previous: ConversationRow?, folds: [String: MemoryReceipts.Fold],
                                      goesOn: Bool) -> some View {
        switch row {
        case .divider(_, let text):
            TimeDivider(text: text)
        case .message(let message):
            memoryAwareMessage(message, previous: previous, fold: folds[message.id], goesOn: goesOn)
        case .pending(let pending):
            let pendingQuote = pending.quote.map { Quote(text: $0.text, sourceMessageId: $0.messageId) }
            let pendingBlocks: [MessageBlock] = pending.files.map { items in
                items.isEmpty ? [] : [.files(.init(items: items.map { .init(name: $0.name, mimeType: $0.type, size: $0.data.count) }))]
            } ?? []
            let pendingNotes: [MessageNote] = (pending.noteSnapshots ?? []).map { draft in
                MessageNote(
                    reviewId: draft.reviewId,
                    annotationId: draft.annotationId,
                    annotationNumber: draft.index,
                    replyId: draft.replyId,
                    contentRef: draft.contentRef,
                    ownerRevision: draft.ownerRevision,
                    title: draft.workTitle,
                    quote: draft.quote,
                    comment: draft.body,
                    picture: draft.picture
                )
            }
            OwnerBubble(text: pending.text, foldKey: row.id, quote: pendingQuote, meta: pendingMeta(pending), fill: ownerFill,
                        blocks: pendingBlocks, localPictures: pending.images?.map(\.data) ?? [],
                        notes: pendingNotes, notesOnly: !pendingNotes.isEmpty && pending.text.isEmpty,
                        onRetry: { store.retry(pending.clientId) })
        case .stream(let stream):
            let helpers = store.liveSubagents(beside: stream)
            StreamingText(text: stream.text, foldKey: row.id, author: streamAuthor(stream.catId, previous: previous),
                          live: store.conversation?.status.kind.isActive ?? false, lead: presentation == .lead,
                          helpers: helpers, onCatTap: openCatCard) { if let helpers { showSubagents(helpers) } }
        case .helpers(let helpers):
            StreamingText(text: "", author: streamAuthor(helpers.catId, previous: previous), live: false,
                          lead: presentation == .lead, helpers: helpers, onCatTap: openCatCard) { showSubagents(helpers) }
        case .thinking(let text):
            ThinkingRow(text: text)
        }
    }

    /// A message with the memory receipts folded into it (web `MemoryReceiptFoldView`): under a reply, the turn's line;
    /// in place, the line alone with the cat's name. A receipt that waits for a person stays its own card.
    @ViewBuilder private func memoryAwareMessage(_ message: Message, previous: ConversationRow?, fold: MemoryReceipts.Fold?,
                                                goesOn: Bool) -> some View {
        if let fold, fold.inPlace {
            MemoryReceiptFoldView(receipts: fold.receipts, reads: store.memoryReads, catLabel: Self.catRef(message.author)?.name)
        } else if fold == nil, let card = MemoryReceipts.card(of: message) {
            VStack(alignment: .leading, spacing: 6) {
                if let name = Self.catRef(message.author)?.name {
                    Text(name).font(.footnote.weight(.medium)).foregroundStyle(Palette.muted)
                }
                MemoryGroupCardView(card: card, reads: store.memoryReads)
            }
        } else if let fold {
            VStack(alignment: .leading, spacing: 4) {
                messageView(message, previous: previous, goesOn: goesOn)
                MemoryReceiptFoldView(receipts: fold.receipts, reads: store.memoryReads)
            }
        } else {
            messageView(message, previous: previous, goesOn: goesOn)
        }
    }

    /// A whisper carries the desktop's mark above it, on the message's side: whom it went to, or that it was made public.
    /// A lead reply draws its own, under its name plate.
    @ViewBuilder private func marked<Content: View>(_ message: Message, @ViewBuilder _ content: () -> Content) -> some View {
        if message.whisperTo != nil {
            VStack(alignment: message.author.kind == .user ? .trailing : .leading, spacing: 4) {
                WhisperMark(message: message)
                content()
            }
        } else {
            content()
        }
    }

    /// A cat's replies in a row read as one answer: its name above the first, the icons under the last. An earlier one
    /// gets its own icons by a tap.
    @ViewBuilder private func messageView(_ message: Message, previous: ConversationRow?, goesOn: Bool) -> some View {
        let showIcons: (() -> Void)? = goesOn ? { withAnimation(.easeOut(duration: 0.18)) { actionsShown = actionsShown == message.id ? nil : message.id } } : nil
        let showsActions = !goesOn || actionsShown == message.id
        let highlighted = highlightId == message.id
        let quoteHandler: (QuoteSelection) -> Void = { excerpt in
            store.quoteMessage(message, excerpt: excerpt)
            composerFocused = true
        }
        let subagentsHandler = {
            if let cat = Self.catRef(message.author) { showSubagents(of: message.id, by: cat) }
        }
        switch message.author.kind {
        case .user:
            marked(message) {
                OwnerBubble(text: message.text, foldKey: ConversationRow.message(message).id, quote: message.quote, meta: ownerMeta(message), highlighted: highlighted, fill: ownerFill,
                            blocks: message.blocks, notes: message.notes, notesOnly: message.notesOnly,
                            onOpenNote: { note in
                                openWorkFromNote(
                                    contentRef: note.contentRef,
                                    ownerRevision: note.ownerRevision ?? 1,
                                    title: note.title,
                                    annotationId: note.annotationId
                                )
                            },
                            onQuote: quoteHandler)
            }
        case .cat:
            if presentation == .lead, let cat = Self.catRef(message.author) {
                // Every cat's replies as bubbles, its name plate at the start of each run.
                LeadReplyView(message: message, cat: cat, startsRun: !Self.sameCat(previous, as: cat.id), store: store,
                              highlighted: highlighted, showsActions: showsActions, onTap: showIcons, onLink: app.open, onQuote: quoteHandler,
                              onCatTap: openCatCard, onSubagents: subagentsHandler) { card, action in
                    store.choose(action, on: card)
                    composerFocused = true
                }
                .fileChips(message, in: store.fileReferences)
            } else {
                let cat = Self.catRef(message.author)
                marked(message) {
                    CatMessageView(message: message, author: Self.sameCat(previous, as: cat?.id) ? nil : cat, store: store,
                                   highlighted: highlighted, showsActions: showsActions, onTap: showIcons,
                                   onLink: app.open, onQuote: quoteHandler, onSubagents: subagentsHandler, onCatTap: openCatCard)
                }
                .fileChips(message, in: store.fileReferences)
            }
        case .guest:
            marked(message) {
                GuestMessageView(message: message, highlighted: highlighted, onLink: app.open, onQuote: quoteHandler)
            }
        case .other, .unknown:
            SystemNotice(text: message.text)
        }
    }

    /// The owner's bubble: cocoa in the lead presentation.
    private var ownerFill: Color { presentation == .lead ? Palette.cocoa : Palette.surface3 }

    private func showSubagents(of messageId: String, by cat: CatRef) {
        composerFocused = false
        leavePanel { openSubagents = SubagentsTarget(messageId: messageId, cat: cat) }
    }

    private func showSubagents(_ helpers: SubagentsEvent) {
        showSubagents(of: helpers.messageId, by: knownCat(helpers.catId))
    }

    /// Who to name above a reply arriving word by word: the cat starting a run.
    private func streamAuthor(_ catId: String?, previous: ConversationRow?) -> CatRef? {
        guard let catId, !Self.sameCat(previous, as: catId) else { return nil }
        return knownCat(catId)
    }

    private func knownCat(_ catId: String) -> CatRef {
        if let known = store.messages.last(where: { $0.author.catId == catId }).flatMap({ Self.catRef($0.author) }) {
            return known
        }
        if let header = store.headerCat, header.id == catId {
            return header
        }
        if let lead = store.conversation?.cat, lead.id == catId {
            return lead
        }
        if let listed = app.mentionCats.first(where: { $0.id == catId }) {
            return CatRef(id: listed.id, name: listed.name, model: listed.model, avatarUrl: listed.avatarUrl)
        }
        return CatRef(id: catId, name: catId, avatarUrl: "/v1/avatars/\(catId)")
    }

    private static func catRef(_ author: Author) -> CatRef? {
        guard let catId = author.catId else { return nil }
        return CatRef(id: catId, name: author.name ?? catId, model: author.model, avatarUrl: "/v1/avatars/\(catId)")
    }

    /// Whether `next` carries on with what the cat of `row` says: words or a reply being written, not a card or a memory
    /// receipt, which have no icons of their own.
    private static func goesOn(_ row: ConversationRow, in next: ConversationRow, folds: [String: MemoryReceipts.Fold]) -> Bool {
        guard case .message(let message) = row, message.author.kind == .cat, sameCat(next, as: message.author.catId) else { return false }
        guard case .message(let following) = next else { return true }
        return following.hasLastWord && folds[following.id]?.inPlace != true && MemoryReceipts.card(of: following) == nil
    }

    private static func sameCat(_ row: ConversationRow?, as catId: String?) -> Bool {
        guard let catId else { return false }
        switch row {
        case .message(let m): return m.author.kind == .cat && m.author.catId == catId
        case .stream(let s): return s.catId == catId
        case .helpers(let h): return h.catId == catId
        default: return false
        }
    }

    private func ownerMeta(_ message: Message) -> OwnerBubble.Meta {
        let confirmedHere = message.clientId.map { store.confirmedClientIds.contains(Timeline.normalizedClientId($0)) } ?? false
        if confirmedHere || message.id == store.lastOwnerMessageId && store.pending.isEmpty {
            return .time(message.at, delivered: true)
        }
        return .none
    }

    private func pendingMeta(_ pending: PendingMessage) -> OwnerBubble.Meta {
        switch pending.state {
        case .sending: .sending
        // The host has it (it may wait in the cat's queue); words are confirmed at once by their echo, pictures
        // once the host's copy of the message, pictures and all, is read back.
        case .accepted: .time(pending.createdAt, delivered: false)
        case .failed(let reason): .failed(reason, notSent: pending.transmitted == false)
        }
    }
}

private extension UIScrollView {
    /// What there is to scroll above what is on screen, and below it.
    var above: CGFloat { bounds.minY + adjustedContentInset.top }
    var below: CGFloat { contentSize.height + adjustedContentInset.bottom - bounds.maxY }

    /// Lays out now the page the list is in, and nothing behind it or over it.
    func layOutPage() {
        var page: UIResponder? = self
        while let responder = page, !(responder is UIViewController) { page = responder.next }
        (page as? UIViewController)?.view.layoutIfNeeded()
    }
}

/// Behind a scroll view's content: finds the scroll view it is in.
private struct ListFinder: UIViewRepresentable {
    let found: (UIScrollView) -> Void

    final class Finder: UIView {
        var found: ((UIScrollView) -> Void)?

        override func didMoveToWindow() {
            super.didMoveToWindow()
            var above = window == nil ? nil : superview
            while let view = above, !(view is UIScrollView) { above = view.superview }
            if let list = above as? UIScrollView { found?(list) }
        }
    }

    func makeUIView(context: Context) -> Finder {
        let view = Finder()
        view.isUserInteractionEnabled = false
        view.found = found
        return view
    }

    func updateUIView(_ view: Finder, context: Context) {}
}

/// A lazy stack revises its estimated height as native text cells are measured.
/// Feed only edge crossings back into the conversation, never every intermediate height.
/// iOS 18 can observe the scroll position; on iOS 17 nothing is reported (paging is a button).
private struct ScrollEdges: ViewModifier {
    var onChange: (_ nearTop: Bool, _ nearBottom: Bool) -> Void
    /// A finger takes the list (true); it is off and the list has stopped gliding (false).
    var onHeld: (Bool) -> Void

    static var observable: Bool {
        if #available(iOS 18.0, *) { return true }
        return false
    }

    /// How close to the oldest loaded message, and to the end of the newest, counts as there.
    static let topReach: CGFloat = 240
    static let bottomReach: CGFloat = 120

    private struct Edges: Equatable {
        let top: Bool
        let bottom: Bool
    }

    @available(iOS 18.0, *)
    private static func held(_ phase: ScrollPhase) -> Bool { phase == .interacting || phase == .decelerating }

    func body(content: Content) -> some View {
        if #available(iOS 18.0, *) {
            content.onScrollGeometryChange(for: Edges.self) { geometry in
                Edges(top: geometry.visibleRect.minY < Self.topReach,
                      bottom: geometry.contentSize.height - geometry.visibleRect.maxY < Self.bottomReach)
            } action: { _, edges in
                onChange(edges.top, edges.bottom)
            }
            .onScrollPhaseChange { old, new in
                let held = Self.held(new)
                if held != Self.held(old) { onHeld(held) }
            }
        } else {
            content
        }
    }
}

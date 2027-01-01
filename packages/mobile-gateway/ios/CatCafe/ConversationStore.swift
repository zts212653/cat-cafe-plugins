import CatCafeKit
import Foundation
import Observation

/// A generic file picked into the composer (aligned with gateway `SendLimits`: max 4 files, max 5 combined, 10 MB each).
struct ComposerFile: Identifiable, Hashable, Sendable {
    static let maxBytes = SendLimits.maxAttachmentBytes
    static let maxCount = SendLimits.maxFiles
    static let maxTotalAttachments = SendLimits.maxTotalAttachments

    let id = UUID()
    var file: OutgoingFile

    var name: String { file.name }
    var sizeText: String {
        ByteCountFormatter.string(fromByteCount: Int64(file.data.count), countStyle: .file)
    }
}

/// A message the owner wrote on this phone that the gateway has not confirmed yet.
struct PendingMessage: Codable, Hashable, Identifiable {
    enum State: Codable, Hashable {
        case sending
        /// `202` came back; waiting for the `message` event with this clientId.
        case accepted
        case failed(String)
    }

    var clientId: String
    var text: String
    var createdAt: EpochMs
    var state: State
    /// The cats the composer showed when sent; the gateway sends to exactly them or refuses.
    var expectTo: [String]? = nil
    /// Source message id when replying to a specific message (e.g. To-do `@you` inline reply).
    var replyTo: String? = nil
    /// Explicit target cats when overriding ordinary thread routing (mutually exclusive with `expectTo`).
    var mentions: [String]? = nil
    /// A whisper to these cats (an answer to a choice asked in a whisper); nil for ordinary sends and older outboxes.
    var whisperTo: [String]? = nil
    /// Whether it has gone out to the gateway at least once; nil in outboxes from older builds (taken as yes).
    /// After that, every send of it is a retry: the gateway finishes that send and says "not sent" only when certain.
    var transmitted: Bool? = nil
    /// Pictures sent with it (JPEG), kept until the host confirms it so a retry sends them again.
    var images: [OutgoingImage]? = nil
    /// Generic files sent with it, kept until the host confirms it so a retry sends them again.
    var files: [OutgoingFile]? = nil
    /// Quoted message excerpt sent with it (host v1 `contextAttachments` quote).
    var quote: OutgoingQuote? = nil
    /// Saved work annotations/replies attached to this message (`POST …/messages` `notes`).
    var notes: [OutgoingNote]? = nil
    /// Display snapshot of attached notes while pending or if returned to the composer on refusal.
    var noteSnapshots: [DraftNote]? = nil

    var id: String { clientId }
}

/// A cat reply arriving word by word from `delta` events.
struct LiveStream: Hashable, Identifiable {
    var streamId: String
    var catId: String?
    var text: String
    var startedAt: EpochMs

    var id: String { streamId }
}

/// One row on the conversation screen.
enum ConversationRow: Identifiable, Hashable {
    case divider(id: String, text: String)
    case message(Message)
    case pending(PendingMessage)
    case stream(LiveStream)
    /// Helpers at work for a reply that has no words yet.
    case helpers(SubagentsEvent)
    case thinking(String)

    static func streamKey(_ streamId: String) -> String { "stream:\(streamId)" }

    var id: String {
        switch self {
        case .divider(let id, _): "divider:\(id)"
        // Client ids compare without case, so a pending bubble and its confirmed message share a row.
        case .message(let m): m.clientId.map { "client:\(Timeline.normalizedClientId($0))" } ?? "message:\(m.id)"
        case .pending(let p): "client:\(Timeline.normalizedClientId(p.clientId))"
        case .stream(let s): Self.streamKey(s.streamId)
        case .helpers(let h): "helpers:\(h.messageId)"
        case .thinking: "thinking"
        }
    }
}

@MainActor
@Observable
final class ConversationStore: TodoMentionReplySender {
    /// Outcome of awaiting a single message send through the outbox and gateway.
    enum SendDeliveryOutcome: Equatable {
        /// Gateway returned 202 (`accepted` or `delivered`) or the message is already confirmed in the timeline.
        case admitted
        /// Host receipt says the message was withdrawn/deleted elsewhere after admission.
        case removed
        /// Host receipt says the queue withdrew the message before any cat received it (not sent).
        case canceled(String)
        /// Gateway definitively refused admission before sending (e.g. 409 `target_unavailable` / `recipients_changed`).
        case refused(String)
        /// Outcome is unknown (network drop, 5xx, 409 `send_unsettled`); kept in outbox with same `clientId`.
        case unsettled(String)
        /// Local outbox persistence failed before touching the wire; nothing was sent.
        case localSaveFailed(String)
    }

    enum LoadState: Equatable {
        case idle, loading, loaded
        case failed(String)
    }

    /// One reply's process detail, fetched the first time its card shows detail.
    enum ProcessDetailState: Equatable {
        case loading
        case loaded(ProcessDetail)
        case failed(String)
    }

    let id: String
    var conversation: Conversation?
    /// The conversation this one was opened from.
    private(set) var parent: ConversationParent?
    private(set) var children: ChildrenSummary?
    private(set) var messages: [Message] = []
    private(set) var hasMore = false
    private(set) var pending: [PendingMessage] = []
    private(set) var streams: [LiveStream] = []
    /// How the helpers of replies still being written are doing, by reply; a finished reply carries them itself.
    private(set) var liveSubagents: [String: SubagentsEvent] = [:]
    private(set) var loadState: LoadState = .idle
    private(set) var loadingOlder = false
    private(set) var stopping = false
    /// Owner messages confirmed during this session (normalized client ids): shown with ✓.
    private(set) var confirmedClientIds: Set<String> = []
    /// Bumped whenever rows change, so the view can follow the bottom.
    private(set) var version = 0
    var toast: String?
    /// The process card view of every card here, remembered on the host (`processView`).
    private(set) var processView: ProcessView = .brief
    private(set) var processDetails: [String: ProcessDetailState] = [:]
    /// The composer's words and quote, on this phone only (kept in the pending buffer on disk). The host's
    /// thread draft is the desktop's: the phone neither reads it nor writes it.
    private(set) var composerDraft = ComposerDraft()
    /// What the composer held before a choice replaced it, offered back by 「撤销」 for a moment.
    var replacedDraft: String?
    /// Whom the composer's text goes to, said above it; nil for an empty draft. The text alone decides
    /// it (the host's routing preview), and a send carries the cats it shows, so what the owner saw is
    /// what is sent (or nothing is, and he is told).
    private(set) var routing: RoutingLine?
    /// The text `routing` was answered for (`ready` / `unknown`).
    @ObservationIgnored private var routedText: String?
    @ObservationIgnored private var routingTask: Task<Void, Never>?
    @ObservationIgnored private var inFlightDeliveries: [String: Task<SendDeliveryOutcome, Never>] = [:]

    enum RoutingLine: Equatable {
        /// The text changed and the host has not answered for it yet: nothing to show, nothing to send.
        case checking
        case ready(RoutingPreview)
        /// The host could not say; a send then goes as the host routes it.
        case unknown
    }

    /// The composer may send: the line speaks for the current text.
    var routingSettled: Bool {
        switch routing {
        case .checking?: false
        default: true
        }
    }

    /// The composer's text.
    var draft: String { composerDraft.text }
    /// Optional quoted message excerpt waiting above the composer.
    var draftQuote: DraftQuote? { composerDraft.quote }
    /// Held work annotations staged in the composer (`Add to message`), persisted across restarts.
    var draftNotes: [DraftNote] { composerDraft.notes }
    /// The 「本对话」 cats of the `@` panel, as the desktop reads them: who is writing now, then who wrote in the loaded
    /// messages, newest first, each once.
    var inThreadCatIds: [String] {
        let writing = streams.sorted { $0.startedAt > $1.startedAt }.compactMap(\.catId)
        let wrote = MentionPanelCatalog.inThreadCatIds(messages)
        var seen = Set<String>()
        return (writing + wrote).filter { !$0.isEmpty && seen.insert($0).inserted }
    }
    /// The cats the host thread is set to; the `@` panel stars them.
    private(set) var preferredCatIds: [String] = []
    /// Whom the host's routing preview (`content: ""`) says the next plain message defaults to.
    private(set) var defaultRecipients: [CatRef] = []
    /// Optimistic top-bar cat for a brand-new conversation whose first message explicitly `@`-mentioned
    /// a cat, preventing a flash of the default cat before the first live status or reply arrives.
    private(set) var optimisticHeaderCat: CatRef?
    @ObservationIgnored private var defaultRoutingTask: Task<Void, Never>?
    /// Pictures picked for the next message: only on this phone, as the composer's words are, kept on disk until sent so
    /// they outlive the app being closed. More than a message takes is possible (some came back while others were
    /// picked); sending then waits until he takes some out.
    private(set) var pictures: [ComposerPicture] = []
    /// Generic files picked into the composer.
    private(set) var files: [ComposerFile] = []
    /// Whether the composer holds anything to send.
    var composerHasContent: Bool {
        !composerDraft.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
            || !pictures.isEmpty
            || !files.isEmpty
            || composerDraft.quote != nil
            || !composerDraft.notes.isEmpty
    }

    @ObservationIgnored private weak var app: AppModel?
    /// The app, still known once this store is let go for one thing only: a picture he picked before, ready only
    /// now, goes back to this conversation in `folder` (`attach`).
    @ObservationIgnored private weak var owner: AppModel?
    /// The pairing folder this conversation's copies are in.
    @ObservationIgnored private let folder: URL
    /// His read position (PROTOCOL `…/read`): what was shown while viewing and is still to be said.
    @ObservationIgnored private var reads = ReadReports()
    @ObservationIgnored private var readSending = false
    /// Whether this conversation is currently visible in the foreground (no sheet/dialog over it).
    @ObservationIgnored private var isViewing = false
    /// Process view switches on their way: a fetch landing meanwhile does not undo them.
    @ObservationIgnored private var processViewWrites = 0
    /// His unsent draft, composer pictures and sends on disk (`UnsentCopies`: saved only once written, no copy given
    /// up before the next is written). Nil once let go (`letGo`).
    @ObservationIgnored private var copies: UnsentCopies<PendingMessage>?
    /// The newest message held when the screen last reappeared, taken before focus is sent;
    /// the next latest-page fetch decides "does it reach the cache" from this, not from what
    /// live events merged since. `nil` when no reappearance is waiting for its fetch.
    @ObservationIgnored private var reappearSnapshot: Timeline.Anchor??

    /// `kept`: this conversation's copies, let go before they were all on disk (the pairing ended while the phone had
    /// no room) and opened again in the same folder: the screen is as he left it.
    init(id: String, app: AppModel, kept: UnsentCopies<PendingMessage>? = nil) {
        self.id = id
        self.app = app
        let copies: UnsentCopies<PendingMessage>
        if let kept {
            copies = kept
        } else {
            // Builds before the host draft kept a local draft under draft-<id>: its words move into the
            // pending buffer, beside any newer ones, and the old file goes only once they are written.
            PendingDraft.moveLegacy(of: id, in: app.disk)
            copies = UnsentCopies<PendingMessage>(disk: app.disk, conversationId: id)
        }
        self.copies = copies
        owner = app
        folder = copies.folder
        pending = Self.unconfirmed(copies.screenOutbox)
        pictures = copies.screenPictures.compactMap(ComposerPicture.init(sending:))
        files = copies.screenFiles.map { ComposerFile(file: $0) }
        if let data = app.disk.read(key: "conversation-\(id)"),
           let cached = try? JSONDecoder().decode(ConversationDetail.self, from: data) {
            apply(detail: cached, replacing: true)
        }
        // The composer opens with what this phone kept (a buffer an older build wrote too), never the host draft.
        composerDraft = ComposerDraft(restoring: copies.screenDraft)
        if !copies.unreadable.isEmpty {
            toast = String(ui: "这段对话里有一份存在手机上的内容现在读不出来，没动它；这次新写的先只在屏幕上")
        } else if !copies.setAside.isEmpty {
            toast = String(ui: "这段对话里有一份存在手机上的内容读不出来，已原样挪到一边留着；新写的照常保存")
        }
    }

    /// Sends from an earlier launch, or read again from disk, or kept from before the pairing ended: whether they
    /// reached the Mac is unknown; 重试 sends them again as they were (same clientId, no duplicate).
    private static func unconfirmed(_ messages: [PendingMessage]) -> [PendingMessage] {
        messages.map { message in
            var message = message
            // Older builds saved uppercase ids; the gateway uses lowercase.
            message.clientId = Timeline.normalizedClientId(message.clientId)
            if case .failed = message.state { return message }
            message.state = .failed(String(ui: "上次没送完"))
            return message
        }
    }

    /// Asks the host whom the composer's text would go to, `after` a pause (typing), replacing any ask
    /// on its way. An empty draft clears it at once. The conversation screen calls it whenever the text
    /// changes, however it changed (typing, a choice, a refused send coming back).
    /// The line for an older text is dropped at once (`checking`) and the send waits for the new one.
    func refreshRouting(after delay: Duration = .milliseconds(300)) {
        routingTask?.cancel()
        let text = composerDraft.text
        // Pictures alone go somewhere too: the line says where, as for words.
        guard composerHasContent, let client else {
            routing = nil
            routedText = nil
            return
        }
        if routedText != text {
            routing = .checking
            routedText = nil
        }
        routingTask = Task { [weak self, id] in
            try? await Task.sleep(for: delay)
            guard !Task.isCancelled else { return }
            let preview = try? await client.routingPreview(id, text: text)
            guard !Task.isCancelled, let self, self.composerDraft.text == text else { return }
            self.routing = preview.map { .ready($0) } ?? .unknown
            self.routedText = text
        }
    }

    private var client: GatewayClient? { app?.client }

    /// Unpaired, or paired to another Mac (`AppModel` lets this store go). What the screen holds is saved first, and
    /// its copies go to the app (`HeldCopies.letGo`), which keeps those not all on disk and writes them once it can.
    /// From now on the store reaches neither the gateway, the disk nor the app: a send still on its way
    /// from before ends here, and cannot change the new pairing's drafts, outbox or conversations (the same ids can
    /// exist there). A picture still being prepared is his: once ready it goes back to this conversation in this
    /// folder (`AppModel.pictureReadyAfterLetGo`), never into another pairing's.
    func letGo() -> UnsentCopies<PendingMessage>? {
        leftEnd()
        saveAll()
        let last = copies
        app = nil
        copies = nil
        routingTask?.cancel()
        defaultRoutingTask?.cancel()
        return last
    }

    /// Saves what the screen holds and what could not be written before. Returns whether it is all on disk.
    @discardableResult
    func saveAll() -> Bool {
        persistPendingDraft()
        persistPictures()
        persistFiles()
        persistOutbox()
        return save { $0.retry() }
    }

    // MARK: Rows

    /// Memory receipts folded as the web chat folds them (the owner's 11-27 choice, option A): under the reply of their turn, or in
    /// place as one line. Reads of the receipts' matter writes are shared by the line and its opened cards.
    var memoryLayout: MemoryReceipts.Layout { MemoryReceipts.fold(messages) }
    let memoryReads = MatterWriteReads()
    /// Choices answered from this phone, until the host's own block state arrives (see ChoiceViews).
    let choiceAnswers = ChoiceAnswers()
    /// HTML widget pages read in this conversation, and their heights (see HtmlWidgetView).
    let widgetPages = WidgetPageCache()

    var rows: [ConversationRow] { rows(memoryLayout) }

    func rows(_ layout: MemoryReceipts.Layout, onlyCatId: String? = nil) -> [ConversationRow] {
        var rows: [ConversationRow] = []
        var previousAt: EpochMs?
        for message in layout.rows {
            if let previousAt, message.at - previousAt > 30 * 60 * 1000 {
                rows.append(.divider(id: message.id, text: TimeText.short(message.at)))
            }
            previousAt = message.at
            // Opened halfway through a reply: its words so far are a message, those since then a stream. The
            // helpers' line closes the reply, so it moves down with them.
            var message = message
            if let live = liveSubagents[message.id], streams.contains(where: { $0.catId == live.catId }) { message.subagents = nil }
            rows.append(.message(message))
        }
        let matchingPending: [PendingMessage] = onlyCatId.map { catId in
            pending.filter { p in
                if let whisperTo = p.whisperTo { return whisperTo.contains(catId) }
                if let mentions = p.mentions { return mentions.contains(catId) }
                if let expectTo = p.expectTo { return expectTo.contains(catId) }
                return catId == leadCatId
            }
        } ?? pending
        let matchingStreams: [LiveStream] = onlyCatId.map { catId in
            streams.filter { $0.catId == catId }
        } ?? streams
        let local: [(EpochMs, ConversationRow)] =
            matchingPending.map { ($0.createdAt, .pending($0)) } + matchingStreams.map { ($0.startedAt, .stream($0)) }
        rows += local.sorted { $0.0 < $1.0 }.map(\.1)
        rows += liveSubagents.values
            .filter { live in
                (onlyCatId == nil || live.catId == onlyCatId)
                    && !messages.contains { $0.id == live.messageId }
                    && !matchingStreams.contains { $0.catId == live.catId }
            }
            .sorted { $0.messageId < $1.messageId }.map(ConversationRow.helpers)
        if matchingStreams.isEmpty, let status = conversation?.status, status.kind.isActive {
            let activeCatId = status.cat?.id ?? conversation?.cat?.id
            if onlyCatId == nil || activeCatId == onlyCatId {
                rows.append(.thinking(status.displayText))
            }
        }
        return rows
    }

    /// Epoch ms when `catId` started replying in this conversation, if actively streaming or marked active now.
    func activeReplyStart(forCatId catId: String) -> EpochMs? {
        if let stream = streams.first(where: { $0.catId == catId }) {
            return stream.startedAt
        }
        if let status = conversation?.status, status.kind.isActive {
            let activeId = status.cat?.id ?? conversation?.cat?.id
            if activeId == catId {
                return status.at
            }
        }
        return nil
    }

    /// The helpers of the reply arriving in this stream.
    func liveSubagents(beside stream: LiveStream) -> SubagentsEvent? {
        liveSubagents.values.first { $0.catId == stream.catId }
    }

    /// The helpers of one reply, finished or still being written.
    func subagents(of messageId: String) -> ReplySubagents? {
        liveSubagents[messageId]?.subagents ?? messages.first { $0.id == messageId }?.subagents
    }

    /// The cats whose replies are still arriving.
    var liveCatIds: Set<String> { Set(streams.compactMap(\.catId)).union(liveSubagents.values.map(\.catId)) }

    var leadCatId: String? { conversation?.cat?.id }

    /// The cat displayed in the top bar: follows the cat actually running, else optimistic first-message
    /// `@cat` before any reply arrives, else the conversation's lead cat.
    var headerCat: CatRef? {
        ConversationHeaderCat.resolve(
            conversation: conversation,
            optimisticCat: optimisticHeaderCat,
            hasCatReplies: messages.contains { $0.author.kind == .cat }
        )
    }

    /// Seeds a brand-new conversation with the host routing preview's first-message target(s) before
    /// navigating into it, so the top bar and composer placeholder never flash the default cat.
    func seedNewConversation(cat: CatRef?, defaultRecipients recipients: [CatRef]) {
        if let cat {
            optimisticHeaderCat = cat
        }
        if !recipients.isEmpty {
            defaultRecipients = recipients
        }
    }

    /// Queries the host's routing preview with empty text (`content: ""`) for who the next plain
    /// message defaults to, without inventing any client-side routing rule.
    func refreshDefaultRecipients() {
        defaultRoutingTask?.cancel()
        guard let client else { return }
        defaultRoutingTask = Task { [weak self, id] in
            guard let preview = try? await client.routingPreview(id, text: "") else { return }
            guard !Task.isCancelled, let self else { return }
            let catalog = Dictionary(uniqueKeysWithValues: (self.app?.mentionCats ?? []).map { ($0.id, $0) })
            self.defaultRecipients = preview.targets.map { target in
                if let cat = catalog[target.catId] {
                    return CatRef(id: cat.id, name: cat.name, model: cat.model, avatarUrl: cat.avatarUrl)
                }
                return CatRef(id: target.catId, name: target.name, avatarUrl: "/v1/avatars/\(target.catId)")
            }
        }
    }

    /// The last owner message on screen, which carries the time and ✓ line.
    var lastOwnerMessageId: String? {
        messages.last(where: { $0.author.kind == .user })?.id
    }

    // MARK: Loading

    /// Called whenever the screen appears. A conversation loaded earlier keeps showing what it
    /// has while the latest page is fetched and merged: replies that arrived while it was not
    /// focused are not pushed (the gateway only streams the focused and lead conversations).
    func loadIfNeeded() async {
        if loadState == .loading { return }
        await refresh()
    }

    /// The owner sees these delivered messages on screen at the end of this conversation, with the app in
    /// front and this conversation on top (a visit to the end): the Mac moves his read position to the latest
    /// of them in its own order, so home on every device knows he has seen them. Each is said at least once
    /// per visit; one request at a time, what is shown meanwhile going next. A request that does not reach
    /// the Mac goes back in front of the queue and is said again after 2, 5 and 10 s, then with the next
    /// thing shown.
    func showed(_ ids: [String]) {
        isViewing = true
        reads.showed(ids)
        sendReads()
    }

    /// He no longer views this conversation (the app in the background, another screen, sheet or dialog on top):
    /// the visit ends. The next one says what it shows again, so a read the Mac could not take then is taken now.
    func leftEnd() {
        isViewing = false
        reads.leftEnd()
    }

    private static let readRetry: [Duration] = [.seconds(2), .seconds(5), .seconds(10)]

    private func sendReads() {
        guard !readSending, !reads.waiting.isEmpty, let client else { return }
        readSending = true
        Task {
            var failures = 0
            while let batch = reads.next() {
                do {
                    try await client.markRead(id, seen: batch)
                    failures = 0
                } catch {
                    reads.failed(batch)
                    guard failures < Self.readRetry.count else { break }
                    try? await Task.sleep(for: Self.readRetry[failures])
                    failures += 1
                }
            }
            readSending = false
        }
    }

    /// The delivered messages among these rows (ids as in `rows`), in timeline order.
    /// The messages on screen: the visible rows, and the memory receipts folded into them (their line is on screen).
    func messageIds(inRows rowIds: Set<String>) -> [String] {
        let folds = memoryLayout.folds
        return messages.filter { rowIds.contains(ConversationRow.message($0).id) }.flatMap { message in
            [message.id] + (folds[message.id]?.receipts.map(\.id).filter { $0 != message.id } ?? [])
        }
    }

    /// The row a message is drawn in: its own, or the one its folded memory receipt sits under.
    func carrierId(of messageId: String) -> String {
        memoryLayout.folds.first { $0.value.receipts.contains { $0.id == messageId } }?.key ?? messageId
    }

    /// The screen is (re)appearing: remember the newest message held before focus is sent and
    /// live messages start to merge.
    func willAppear() {
        reappearSnapshot = .some(Timeline.newest(messages))
        recover()
    }

    /// What could not be read or written before (a file that could not be read, a full phone) is tried again: what a
    /// file holds joins what the screen has, both kept (older first; the draft's words after the composer's), and
    /// only then is anything written.
    private func recover() {
        guard app != nil, var copies else { return }
        let found = copies.reread()
        self.copies = copies
        if let outbox = found.outbox {
            let shown = Set(pending.map { Timeline.normalizedClientId($0.clientId) })
            pending = Self.unconfirmed(outbox).filter { !shown.contains($0.clientId) } + pending
            version += 1
            persistOutbox()
        }
        if let read = found.pictures {
            let shown = pictures.map(\.image)
            pictures = read.filter { !shown.contains($0) }.compactMap(ComposerPicture.init(sending:)) + pictures
            persistPictures()
        }
        if let readFiles = found.files {
            let shown = files.map(\.file)
            files = readFiles.filter { !shown.contains($0) }.map { ComposerFile(file: $0) } + files
            persistFiles()
        }
        if found.draft != nil {
            // reread has joined the file's copy into the screen's, words and quote (a quote without words too), and
            // every edit keeps the screen's copy equal to the composer: the composer takes the joined copy whole, and
            // retry below writes it. Taking only the words would let the next save write over the quote.
            let restored = ComposerDraft(restoring: copies.screenDraft)
            if restored.text != composerDraft.text { replacedDraft = nil }
            let metaChanged = restored.quote != composerDraft.quote || restored.notes != composerDraft.notes
            composerDraft = restored
            if metaChanged { refreshRouting(after: .zero) }
        }
        save { $0.retry() }
    }

    func refresh() async {
        guard let client else { return }
        if messages.isEmpty { loadState = .loading }
        let snapshot = reappearSnapshot ?? Timeline.newest(messages)
        reappearSnapshot = nil
        do {
            let readAt = reactionLedger.now
            let (detail, raw) = try await client.conversation(id)
            // The page has the replies still being written, their helpers as of now; news since then comes again.
            // (Only a page from the network resets them, not one from the cache; the draft stays on the phone.)
            liveSubagents = [:]
            apply(detail: detail, replacing: false, snapshot: snapshot, readAt: readAt)
            app?.disk.write(raw, key: "conversation-\(id)")
            readUnsureStickers()
            loadState = .loaded
        } catch {
            app?.handle(error)
            loadState = messages.isEmpty ? .failed(AppModel.describe(error)) : .loaded
        }
    }

    /// `readAt`: where the sticker ledger stood when the page was asked for (0 for the copy kept on the phone).
    private func apply(detail: ConversationDetail, replacing: Bool, snapshot: Timeline.Anchor? = nil, readAt: Int = 0) {
        let hasCatReplies = detail.messages.contains(where: { $0.author.kind == .cat })
        let awaitingFirstNewMessage = detail.messages.isEmpty && messages.isEmpty && !pending.isEmpty
        conversation = detail.conversation
        parent = detail.parent
        children = detail.children
        preferredCatIds = detail.preferredCats
        if let recipients = detail.defaultRecipients,
           !(awaitingFirstNewMessage && !defaultRecipients.isEmpty),
           !(recipients.isEmpty && !hasCatReplies && optimisticHeaderCat != nil && !defaultRecipients.isEmpty) {
            defaultRecipients = recipients
        }
        if hasCatReplies {
            optimisticHeaderCat = nil
        } else if detail.conversation.status.kind.isActive, let runningCat = detail.conversation.status.cat {
            optimisticHeaderCat = runningCat
        }
        if processViewWrites == 0 { processView = detail.processView }
        let olderThanPage = messages.first.map { first in detail.messages.first.map { first.at < $0.at } ?? false } ?? false
        let read = reconciled(detail.messages, readAt: readAt)
        if replacing || messages.isEmpty {
            messages = Timeline.sorted(read)
            hasMore = detail.hasMore
        } else {
            // When the latest page does not reach back to what was held (more than a page arrived
            // while the conversation was closed), the cache is dropped instead of merged, so
            // loading older pages continues from this page and leaves no hole (Timeline.applyLatestPage).
            let result = Timeline.applyLatestPage(read, hasMore: detail.hasMore, to: messages, snapshot: snapshot)
            messages = result.messages
            // Keep the paging state of older pages already loaded.
            if result.startedOver || !olderThanPage { hasMore = detail.hasMore }
        }
        reconcilePending()
        version += 1
    }

    enum OlderPage {
        case wentIn
        /// The list was started over while the page was on its way: it is for messages no longer held.
        case outdated
        /// Nothing older, or it could not be read.
        case nothing
    }

    /// Fetches the page before the oldest message. `ready` is waited for before it goes in.
    @discardableResult
    func loadOlder(once ready: () async -> Void = {}) async -> OlderPage {
        guard hasMore, !loadingOlder, let client, let oldest = messages.first else { return .nothing }
        loadingOlder = true
        defer { loadingOlder = false }
        do {
            let readAt = reactionLedger.now
            let page = try await client.messages(id, before: oldest.id)
            await ready()
            // Started over in the meantime (applyLatestPage): put in now, the page would leave a hole after it.
            guard messages.first?.id == oldest.id else { return .outdated }
            merge(reconciled(page.messages, readAt: readAt))
            readUnsureStickers()
            hasMore = page.hasMore && !page.messages.isEmpty
            return messages.first?.id == oldest.id ? .nothing : .wentIn
        } catch {
            app?.handle(error)
            return .nothing
        }
    }

    private func merge(_ incoming: [Message]) {
        messages = Timeline.merge(messages, incoming)
    }

    // MARK: Sending

    /// Sends what the composer holds and empties it. The send carries no draft revision: the host's thread
    /// draft is the desktop's, and a send from the phone leaves it as it is.
    /// Sends the composer's text to the cats its line shows (`expectTo`): the gateway sends to exactly
    /// them, or sends nothing when the host would route it elsewhere now.
    @discardableResult
    func sendComposer() -> Bool {
        let text = composerDraft.text
        let outgoingImages = pictures.map(\.image)
        let outgoingFiles = files.map(\.file)
        let outgoingQuote = composerDraft.quote?.outgoing
        let stagedNotes = composerDraft.notes
        let outgoingNotes = stagedNotes.map(\.outgoing)
        guard composerHasContent,
              pictures.count <= ComposerPicture.maxCount,
              files.count <= ComposerFile.maxCount,
              pictures.count + files.count <= ComposerFile.maxTotalAttachments,
              routingSettled
        else { return false }
        var expectTo: [String]?
        var mentions: [String]?
        let noteCats = Self.distinctCatIds(from: stagedNotes)
        if !noteCats.isEmpty {
            var targets = noteCats
            if text.contains("@"), case .ready(let preview)? = routing, routedText == text {
                for catId in preview.targets.map(\.catId) where !targets.contains(catId) {
                    targets.append(catId)
                }
            }
            mentions = targets
        } else if case .ready(let preview)? = routing, routedText == text, !preview.targets.isEmpty {
            expectTo = preview.targets.map(\.catId)
        }
        guard !SendLimits.exactEncodedRequestExceedsLimit(
            text: text,
            images: outgoingImages,
            files: outgoingFiles,
            quote: outgoingQuote,
            notes: outgoingNotes.isEmpty ? nil : outgoingNotes,
            expectTo: expectTo
        ) else {
            toast = String(ui: "这条附件总大小超过单次发送上限（60 MB），先去掉部分附件再发")
            return false
        }
        // Into the outbox (on disk) first, then out of the composer: never without a copy kept. When the outbox
        // cannot be written nothing is sent, and the composer keeps it all.
        guard send(text, images: outgoingImages, files: outgoingFiles, quote: outgoingQuote,
                   notes: outgoingNotes, noteSnapshots: stagedNotes,
                   expectTo: expectTo, mentions: mentions)
        else { return false }
        replacedDraft = nil
        composerDraft.sent()
        persistPendingDraft()
        pictures = []
        persistPictures()
        files = []
        persistFiles()
        // Pictures/files/quote alone leave the text as it was, so nothing else clears the line above an empty composer.
        refreshRouting(after: .zero)
        return true
    }

    /// Sends all currently staged work notes from the work viewer's bottom strip without disturbing typed composer text.
    @discardableResult
    func sendStagedNotes() -> Bool {
        let staged = composerDraft.notes
        guard !staged.isEmpty else { return false }
        let noteCats = Self.distinctCatIds(from: staged)
        guard send(
            "",
            notes: staged.map(\.outgoing),
            noteSnapshots: staged,
            mentions: noteCats.isEmpty ? nil : noteCats
        ) else { return false }
        composerDraft.clearNotes()
        persistPendingDraft()
        refreshRouting(after: .zero)
        return true
    }

    private static func distinctCatIds(from notes: [DraftNote]) -> [String] {
        var out: [String] = []
        var seen = Set<String>()
        for note in notes {
            if let catId = note.catId?.trimmingCharacters(in: .whitespacesAndNewlines),
               !catId.isEmpty,
               seen.insert(catId).inserted {
                out.append(catId)
            }
        }
        return out
    }

    /// Adopts follow-up draft text and attachments typed while a brand-new conversation was being created,
    /// persisting all of them under this conversation's `UnsentCopies` on disk.
    /// Returns `true` ONLY when every composer part (`draft`, `pictures`, `files`) is durably saved on disk.
    @discardableResult
    func adoptDraft(text: String, pictures incomingPictures: [OutgoingImage], files incomingFiles: [OutgoingFile]) -> Bool {
        if text.isEmpty && incomingPictures.isEmpty && incomingFiles.isEmpty { return true }
        if !incomingPictures.isEmpty {
            let existing = pictures.map(\.image)
            let additions = incomingPictures.filter { !existing.contains($0) }
            if !additions.isEmpty {
                pictures += additions.compactMap(ComposerPicture.init(sending:))
            }
            persistPictures()
        }
        if !incomingFiles.isEmpty {
            let existing = files.map(\.file)
            let additions = incomingFiles.filter { !existing.contains($0) }
            if !additions.isEmpty {
                files += additions.map { ComposerFile(file: $0) }
            }
            persistFiles()
        }
        if !text.isEmpty {
            if composerDraft.text.isEmpty {
                editDraft(text)
            } else if composerDraft.text != text && !composerDraft.text.contains(text) {
                editDraft(PendingDraft.joining(composerDraft.text, text) ?? (composerDraft.text + "\n\n" + text))
            } else {
                persistPendingDraft()
            }
        }
        refreshRouting(after: .zero)
        _ = save { $0.retry() }
        return copies?.composerSaved == true
    }

    /// Sends once the message is in the outbox file. Returns false (and says so) when that cannot be written: then
    /// nothing is sent, and the caller keeps the words. When a stable `clientId` is supplied and already present
    /// in the outbox or confirmed timeline, returns true idempotently without sending a second time.
    @discardableResult
    func send(_ raw: String, images: [OutgoingImage] = [], files: [OutgoingFile] = [], quote: OutgoingQuote? = nil,
              notes: [OutgoingNote] = [], noteSnapshots: [DraftNote] = [],
              expectTo: [String]? = nil, replyTo: String? = nil, mentions: [String]? = nil,
              clientId explicitClientId: String? = nil) -> Bool {
        let text = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty || !images.isEmpty || !files.isEmpty || quote != nil || !notes.isEmpty else { return false }
        // Lowercase, as the gateway returns client ids.
        let clientId = Timeline.normalizedClientId(explicitClientId ?? UUID().uuidString.lowercased())
        if pending.contains(where: { $0.clientId == clientId })
            || messages.contains(where: { $0.clientId.map(Timeline.normalizedClientId) == clientId }) {
            return true
        }
        let message = PendingMessage(clientId: clientId, text: text, createdAt: Date().epochMs,
                                     state: .sending, expectTo: expectTo,
                                     replyTo: replyTo, mentions: mentions, transmitted: false,
                                     images: images.isEmpty ? nil : images,
                                     files: files.isEmpty ? nil : files,
                                     quote: quote,
                                     notes: notes.isEmpty ? nil : notes,
                                     noteSnapshots: noteSnapshots.isEmpty ? nil : noteSnapshots)
        guard app != nil, copies?.add(toOutbox: pending + [message]) == true else {
            toast = String(ui: "手机存储写不进去，这条没发：原话还在输入框里。空出一些空间后再发")
            return false
        }
        pending.append(message)
        version += 1
        _ = startDelivery(message.clientId, returnToComposerOnRefusal: true)
        return true
    }

    /// True when `clientId` is already persisted in the outbox and marked transmitted (so retrying it settles
    /// via host receipt with `retry: true` without re-checking fresh routing).
    func hasTransmittedPending(clientId rawClientId: String) -> Bool {
        let clientId = Timeline.normalizedClientId(rawClientId)
        return pending.contains(where: { $0.clientId == clientId && $0.transmitted != false })
    }

    func sendTodoMentionReply(
        _ text: String,
        replyTo: String?,
        mentions: [String]?,
        clientId: String
    ) async -> TodoMentionDeliveryOutcome {
        switch await sendAndAwait(
            text,
            replyTo: replyTo,
            mentions: mentions,
            clientId: clientId,
            returnToComposerOnRefusal: false
        ) {
        case .admitted: return .admitted
        case .removed: return .removed
        case .canceled(let reason): return .canceled(reason)
        case .refused(let reason): return .refused(reason)
        case .unsettled(let reason): return .unsettled(reason)
        case .localSaveFailed(let reason): return .localSaveFailed(reason)
        }
    }

    /// Sends through the crash-safe outbox and awaits the gateway's truthful admission outcome.
    /// When `returnToComposerOnRefusal` is false (e.g. To-do inline reply), an explicit refusal drops the outbox
    /// entry without touching this conversation's composer draft or toast, letting the caller keep its own draft.
    func sendAndAwait(_ raw: String, images: [OutgoingImage] = [], files: [OutgoingFile] = [], quote: OutgoingQuote? = nil,
                      notes: [OutgoingNote] = [], noteSnapshots: [DraftNote] = [],
                      expectTo: [String]? = nil, replyTo: String? = nil, mentions: [String]? = nil,
                      whisperTo: [String]? = nil, clientId explicitClientId: String? = nil,
                      returnToComposerOnRefusal: Bool = false) async -> SendDeliveryOutcome {
        let text = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty || !images.isEmpty || !files.isEmpty || quote != nil || !notes.isEmpty else {
            return .refused("")
        }
        let clientId = Timeline.normalizedClientId(explicitClientId ?? UUID().uuidString.lowercased())
        if messages.contains(where: { $0.clientId.map(Timeline.normalizedClientId) == clientId }) {
            return .admitted
        }
        if let index = pending.firstIndex(where: { $0.clientId == clientId }) {
            switch pending[index].state {
            case .accepted:
                return .admitted
            case .sending:
                if let active = inFlightDeliveries[clientId] {
                    return await active.value
                }
                return .unsettled("")
            case .failed:
                pending[index].state = .sending
                if pending[index].transmitted == false {
                    pending[index].replyTo = replyTo
                    pending[index].mentions = mentions
                    pending[index].whisperTo = whisperTo
                    pending[index].notes = notes.isEmpty ? nil : notes
                    pending[index].noteSnapshots = noteSnapshots.isEmpty ? nil : noteSnapshots
                } else {
                    persistOutbox()
                }
                version += 1
                return await startDelivery(clientId, returnToComposerOnRefusal: returnToComposerOnRefusal).value
            }
        }
        let message = PendingMessage(clientId: clientId, text: text, createdAt: Date().epochMs,
                                     state: .sending, expectTo: expectTo,
                                     replyTo: replyTo, mentions: mentions, whisperTo: whisperTo, transmitted: false,
                                     images: images.isEmpty ? nil : images,
                                     files: files.isEmpty ? nil : files,
                                     quote: quote,
                                     notes: notes.isEmpty ? nil : notes,
                                     noteSnapshots: noteSnapshots.isEmpty ? nil : noteSnapshots)
        guard app != nil, copies?.add(toOutbox: pending + [message]) == true else {
            let reason = String(ui: "手机存储写不进去，这条没发：原话还在输入框里。空出一些空间后再发")
            if returnToComposerOnRefusal {
                toast = reason
            }
            return .localSaveFailed(reason)
        }
        pending.append(message)
        version += 1
        return await startDelivery(message.clientId, returnToComposerOnRefusal: returnToComposerOnRefusal).value
    }

    func retry(_ clientId: String) {
        guard let index = pending.firstIndex(where: { $0.clientId == clientId }) else { return }
        pending[index].state = .sending
        // Untransmitted messages already live in the outbox file; `deliverOutcome` atomically commits `.sending` +
        // `transmitted = true` before putting anything on the wire, so skip an extra write that would falsely
        // warn "only on screen" when storage is full.
        if pending[index].transmitted != false {
            persistOutbox()
        }
        version += 1
        _ = startDelivery(clientId, returnToComposerOnRefusal: true)
    }

    private func startDelivery(_ clientId: String, returnToComposerOnRefusal: Bool) -> Task<SendDeliveryOutcome, Never> {
        if let active = inFlightDeliveries[clientId] {
            return active
        }
        let task = Task { [weak self] () -> SendDeliveryOutcome in
            guard let self else { return .unsettled("") }
            let outcome = await self.deliverOutcome(clientId, returnToComposerOnRefusal: returnToComposerOnRefusal)
            self.inFlightDeliveries.removeValue(forKey: clientId)
            return outcome
        }
        inFlightDeliveries[clientId] = task
        return task
    }

    private func deliverOutcome(_ clientId: String, returnToComposerOnRefusal: Bool) async -> SendDeliveryOutcome {
        guard let message = pending.first(where: { $0.clientId == clientId }) else { return .admitted }
        let retry = message.transmitted ?? true
        guard let client else {
            let reason = String(ui: "没有配对")
            if !returnToComposerOnRefusal && !retry {
                dropPending(clientId)
                return .refused(reason)
            }
            setPending(clientId, .failed(reason))
            return .unsettled(reason)
        }
        // Marked on disk before it goes, so a launch after a crash mid-send retries it as one.
        // If the phone cannot write the outbox, nothing goes to the network and the send stays unsent
        // (its original words are already in the outbox on disk, so do not trigger the screen-only warning).
        if !retry, let index = pending.firstIndex(where: { $0.clientId == clientId }) {
            var updated = pending
            updated[index].transmitted = true
            guard app != nil, copies?.commitOutbox(updated) == true else {
                let reason = String(ui: "手机存储写不进去，这条没发出去。空出一些空间后再点重试")
                pending[index].state = .failed(reason)
                version += 1
                if returnToComposerOnRefusal {
                    toast = reason
                }
                return .localSaveFailed(reason)
            }
            pending = updated
        }
        do {
            let response = try await client.send(id, clientId: clientId, text: message.text, images: message.images,
                                                 files: message.files, quote: message.quote,
                                                 notes: message.notes,
                                                 expectTo: message.expectTo,
                                                 replyTo: message.replyTo, mentions: message.mentions,
                                                 whisperTo: message.whisperTo, retry: retry)
            switch response.status {
            case .removed:
                // The host had it, and it was withdrawn or deleted since (on another device): nothing to show.
                // Whether a cat got it first the receipt does not say, so neither does the notice.
                dropPending(clientId)
                if returnToComposerOnRefusal {
                    toast = String(ui: "这条在别处撤回或删掉了")
                }
                return .removed
            case .canceled:
                // The host took it in, and its queue withdrew it before any cat got it: not sent, for good. The
                // words go back to the owner, who may send them again (a new message).
                if returnToComposerOnRefusal {
                    giveBack(message)
                    toast = app?.todo.mobileText("mobile.outbox.canceled")
                } else {
                    dropPending(clientId)
                }
                return .canceled(String(ui: "这条在别处取消了，猫没收到"))
            case .accepted, .delivered:
                break
            }
            // Still waiting for the `message` event; if the stream is down, look it up after a while without
            // delaying callers awaiting admission.
            if pending.contains(where: { $0.clientId == clientId }) { setPending(clientId, .accepted) }
            Task { [weak self] in
                try? await Task.sleep(for: .seconds(12))
                guard let self else { return }
                if self.pending.contains(where: { $0.clientId == clientId && $0.state == .accepted }) {
                    await self.refresh()
                }
            }
            return .admitted
        } catch GatewayError.http(409, let code?, let serverMessage) where code == "target_unavailable" || code == "recipients_changed" {
            // Nothing was sent, for certain (the gateway says so only then): an @-ed cat cannot be reached now,
            // or the host would now send this to other cats than the line showed.
            let notice = serverMessage?.trimmingCharacters(in: .whitespacesAndNewlines)
            if returnToComposerOnRefusal {
                giveBack(message)
                if let todo = app?.todo {
                    let reason = code == "recipients_changed" ? "mobile.outbox.recipientsChanged" : "mobile.outbox.targetUnavailable"
                    toast = todo.mobileText("mobile.outbox.notDelivered") + " · " + todo.mobileText(reason)
                }
            } else {
                dropPending(clientId)
            }
            let fallback = code == "recipients_changed"
                ? String(ui: "收件的猫变了")
                : String(ui: "要发给的猫现在叫不到")
            return .refused((notice?.isEmpty == false ? notice : nil) ?? fallback)
        } catch let error as GatewayError {
            if !returnToComposerOnRefusal && !retry,
               case .http(let status, let code, let serverMessage) = error,
               status == 400 || status == 404 || status == 429
                || (status == 409 && (code == "conversation_deleting" || code == "client_id_conflict")) {
                dropPending(clientId)
                let notice = serverMessage?.trimmingCharacters(in: .whitespacesAndNewlines)
                return .refused((notice?.isEmpty == false ? notice : nil) ?? AppModel.describe(error))
            }
            app?.handle(error)
            let desc = AppModel.describe(error)
            setPending(clientId, .failed(desc))
            return .unsettled(desc)
        } catch {
            app?.handle(error)
            let desc = AppModel.describe(error)
            setPending(clientId, .failed(desc))
            return .unsettled(desc)
        }
    }

    private func dropPending(_ clientId: String) {
        pending.removeAll { $0.clientId == clientId }
        persistOutbox()
        version += 1
    }

    /// Words and pictures that were not sent go back into the composer, ahead of whatever it holds now, and the send
    /// leaves the outbox. None is dropped, even past what one message takes: he chooses which to take out. The outbox
    /// file keeps them until the composer holds them on disk.
    private func giveBack(_ message: PendingMessage) {
        let returned = (message.images ?? []).compactMap(ComposerPicture.init(sending:))
        if !returned.isEmpty {
            pictures = returned + pictures
            persistPictures()
        }
        if let returnedFiles = message.files, !returnedFiles.isEmpty {
            files = returnedFiles.map { ComposerFile(file: $0) } + files
            persistFiles()
        }
        if composerDraft.quote == nil, let returnedQuote = message.quote {
            composerDraft.setQuote(DraftQuote(messageId: returnedQuote.messageId, text: returnedQuote.text, senderCatId: returnedQuote.senderCatId, range: returnedQuote.range))
            persistPendingDraft()
        }
        if let returnedNotes = message.noteSnapshots, !returnedNotes.isEmpty {
            for note in returnedNotes {
                composerDraft.upsertNote(note)
            }
            persistPendingDraft()
        }
        if message.text.isEmpty {
            refreshRouting(after: .zero)
        } else {
            let held = composerDraft.text.trimmingCharacters(in: .whitespacesAndNewlines)
            editDraft(held.isEmpty ? message.text : message.text + "\n\n" + held)
        }
        pending.removeAll { $0.clientId == message.clientId }
        save { $0.gaveBack(message, outbox: pending) }
        version += 1
    }

    // MARK: Quote & Files

    /// Attaches or clears a quoted excerpt above the composer (persisted locally alongside the draft).
    func setQuote(_ quote: DraftQuote?) {
        composerDraft.setQuote(quote)
        persistPendingDraft()
        refreshRouting(after: .zero)
    }

    /// Stages or updates a saved work annotation in the composer (`Add to message`), persisted across restarts.
    func stageNote(_ note: DraftNote) {
        composerDraft.upsertNote(note)
        persistPendingDraft()
        refreshRouting(after: .zero)
    }

    /// Removes one held work annotation chip from the composer without deleting the ledger annotation on the host.
    func removeDraftNote(id: String) {
        composerDraft.removeNote(id: id)
        persistPendingDraft()
        refreshRouting(after: .zero)
    }

    /// Removes any held chips matching `annotationId` (e.g. after sending that held note straight from the Note Paper).
    func removeDraftNotes(annotationId: String) {
        let matching = composerDraft.notes.filter { $0.annotationId == annotationId }
        guard !matching.isEmpty else { return }
        for item in matching {
            composerDraft.removeNote(id: item.id)
        }
        persistPendingDraft()
        refreshRouting(after: .zero)
    }

    /// Quotes part or all of a message in this conversation into the composer's grey quote bar.
    func quoteMessage(_ message: Message, excerpt: QuoteSelection) {
        let trimmed = excerpt.text
        let range: NSRange?
        if let index = excerpt.earlierIndex {
            if let starts = message.bodyPositions?.earlier, starts.indices.contains(index), message.earlier.indices.contains(index) {
                range = excerpt.inParent(NSRange(location: starts[index], length: message.earlier[index].text.utf16.count)).range
            } else {
                range = nil
            }
        } else {
            range = excerpt.inBody(message.bodyPositions?.final).range
        }
        guard !trimmed.isEmpty else { return }
        let authorName: String? = switch message.author.kind {
        case .user: String(ui: "你")
        case .cat: message.author.name ?? message.author.catId
        case .guest: message.author.name
        default: nil
        }
        setQuote(DraftQuote(
            messageId: message.id,
            text: SendLimits.truncateQuoteUTF16(trimmed),
            authorName: authorName,
            senderCatId: message.author.catId, range: range
        ))
    }

    func attachFile(_ file: OutgoingFile) {
        guard file.data.count <= ComposerFile.maxBytes else {
            toast = String(ui: "单个文件不能超过 10 MB")
            return
        }
        guard files.count < ComposerFile.maxCount else {
            toast = String(ui: "一条最多附 \(ComposerFile.maxCount) 个文件")
            return
        }
        guard pictures.count + files.count < ComposerFile.maxTotalAttachments else {
            toast = String(ui: "一条最多附 \(ComposerFile.maxTotalAttachments) 个图片或文件")
            return
        }
        let nextFiles = files.map(\.file) + [file]
        guard !SendLimits.exceedsRequestBodyLimit(
            text: composerDraft.text,
            images: pictures.map(\.image),
            files: nextFiles,
            quote: composerDraft.quote?.outgoing
        ) else {
            toast = String(ui: "这条附件总大小超过单次发送上限（60 MB），先去掉部分附件再添加")
            return
        }
        files.append(ComposerFile(file: file))
        persistFiles()
        refreshRouting(after: .zero)
    }

    func detachFile(_ id: ComposerFile.ID) {
        files.removeAll { $0.id == id }
        persistFiles()
        refreshRouting(after: .zero)
    }

    private func persistFiles() {
        save { $0.saveFiles(files.map(\.file)) }
    }

    // MARK: Pictures

    /// A picked picture joins the composer. Never refused: the picker already keeps to what a message takes, and a
    /// send given back while it was open can push the composer past that; sending then waits until he takes some out.
    func attach(_ picture: ComposerPicture) {
        guard app != nil else {
            // Picked before this conversation was let go, ready only now.
            owner?.pictureReadyAfterLetGo(picture, folder: folder, conversationId: id)
            return
        }
        pictures.append(picture)
        persistPictures()
        refreshRouting(after: .zero)
    }

    func detach(_ id: ComposerPicture.ID) {
        pictures.removeAll { $0.id == id }
        persistPictures()
        refreshRouting(after: .zero)
    }

    private func persistPictures() {
        save { $0.savePictures(pictures.map(\.image)) }
    }

    private func setPending(_ clientId: String, _ state: PendingMessage.State) {
        guard let index = pending.firstIndex(where: { $0.clientId == clientId }) else { return }
        pending[index].state = state
        persistOutbox()
        version += 1
    }

    /// Drops pending sends that a message now confirms (client ids compare without case).
    private func reconcilePending() {
        let confirmed = Timeline.confirmedClientIds(pending.map(\.clientId), by: messages)
        guard !confirmed.isEmpty else { return }
        confirmedClientIds.formUnion(confirmed)
        pending.removeAll { confirmed.contains(Timeline.normalizedClientId($0.clientId)) }
        persistOutbox()
    }

    @discardableResult
    private func persistOutbox() -> Bool {
        save { $0.saveOutbox(pending) }
    }

    /// A save to disk, while this conversation belongs to the current pairing. The first one that fails says so; what
    /// failed is saved again on the next save of it and when the screen appears.
    @discardableResult
    private func save(_ change: (inout UnsentCopies<PendingMessage>) -> Bool) -> Bool {
        guard app != nil, var copies else { return false }
        let wasFailing = !copies.failing.isEmpty
        let saved = change(&copies)
        self.copies = copies
        if !wasFailing, !copies.failing.isEmpty {
            toast = String(ui: "手机存储写不进去：没发出去的字和图暂时只在屏幕上，先别关 App。空出一些空间后会再存")
        }
        return saved
    }

    // MARK: Draft (this phone's)

    /// The owner typed in the composer: shown at once and kept on this phone.
    func editDraft(_ text: String) {
        guard text != composerDraft.text else { return }
        composerDraft.edit(text)
        replacedDraft = nil
        persistPendingDraft()
    }

    /// Appends `@<handle> ` to the end of the composer draft (adding a leading space when needed).
    func appendMention(_ handle: String) {
        let next = CatProfileCardModel.appendingMention(handle, to: composerDraft.text)
        editDraft(next)
    }

    /// A choice in the lead presentation writes 「<card title>：选「<label>」」 into the composer.
    /// It never sends: the owner still presses send.
    func choose(_ action: MessageBlock.Action, on card: MessageBlock.Card) {
        let sentence = card.draftSentence(for: action)
        let previous = composerDraft.text
        guard sentence != previous else { return }
        composerDraft.edit(sentence)
        replacedDraft = previous.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? nil : previous
        persistPendingDraft()
    }

    /// Inserts a selected excerpt from an HTML work into the composer draft (preserving any existing words).
    func insertWorkQuote(workTitle: String, revision: Int, excerpt: String) {
        let collapsed = excerpt
            .components(separatedBy: .whitespacesAndNewlines)
            .filter { !$0.isEmpty }
            .joined(separator: " ")
        guard !collapsed.isEmpty else { return }
        let block = "> 「\(workTitle) · 第 \(revision) 版」\(collapsed)\n\n"
        let previous = composerDraft.text
        guard !previous.hasPrefix(block) else { return }
        let rest = previous.trimmingCharacters(in: .whitespacesAndNewlines)
        composerDraft.edit(rest.isEmpty ? block : block + rest)
        replacedDraft = nil
        persistPendingDraft()
    }

    /// 「撤销」 after a choice replaced what the composer held.
    func undoReplacedDraft() {
        guard let previous = replacedDraft else { return }
        replacedDraft = nil
        composerDraft.edit(previous)
        persistPendingDraft()
    }

    /// The pending buffer on disk follows the composer: its words and quote, and nothing once it is empty.
    private func persistPendingDraft() {
        save { $0.saveDraft(composerDraft.buffer) }
    }

    /// Keeps the cached conversation's process view current, so a cold start offline shows the host's choice.
    private func patchCache(_ change: (inout ConversationDetail) -> Void) {
        guard let disk = app?.disk, let data = disk.read(key: "conversation-\(id)"),
              var cached = try? JSONDecoder().decode(ConversationDetail.self, from: data) else { return }
        change(&cached)
        disk.write(cached, key: "conversation-\(id)")
    }

    // MARK: Process card

    /// Switches every process card here; remembered on the host. Shown at once, and put back
    /// with a notice when the host refuses.
    func setProcessView(_ view: ProcessView) {
        guard view != processView, let client else { return }
        let previous = processView
        processView = view
        processViewWrites += 1
        Task {
            defer { processViewWrites -= 1 }
            do {
                try await client.setProcessView(id, view: view)
                patchCache { $0.processView = view }
            } catch {
                app?.handle(error)
                if processView == view { processView = previous }
                toast = String(ui: "没切过去：\(AppModel.describe(error))")
            }
        }
    }

    /// Fetches one reply's process detail when its card shows detail: once, or again after a failure.
    func loadProcessDetail(_ messageId: String) {
        switch processDetails[messageId] {
        case .loading?, .loaded?: return
        case .failed?, nil: break
        }
        guard let client else { return }
        processDetails[messageId] = .loading
        Task {
            do {
                processDetails[messageId] = .loaded(try await client.processDetail(conversationId: id, messageId: messageId))
            } catch {
                app?.handle(error)
                processDetails[messageId] = .failed(AppModel.describe(error))
            }
        }
    }

    // MARK: Stop

    func stop() async {
        guard let client, let run = conversation?.status.stoppableRun, !stopping else { return }
        stopping = true
        defer { stopping = false }
        do {
            let result = try await client.stop(id, executionId: run.executionId, invocationId: run.invocationId)
            if let notice = app?.todo.happening.stopNotice(result) { toast = notice }
            // Once the host took it, the `status` event brings the new state.
            if result == .over { await refresh() }
        } catch {
            app?.handle(error)
            toast = app?.todo.t("executionDetailCopy.stopFailed")
        }
    }

    // MARK: Events

    /// Something here still says a reply is being written: its words, its helpers, or the reply as it was read halfway.
    private var showsUnfinished: Bool { !streams.isEmpty || !liveSubagents.isEmpty || Timeline.helpersAtWork(messages) }

    func apply(status: ConversationStatus) {
        conversation?.status = status
        if status.kind.isActive, let runningCat = status.cat, !messages.contains(where: { $0.author.kind == .cat }) {
            optimisticHeaderCat = runningCat
        }
        version += 1
        guard !status.kind.isActive, showsUnfinished else { return }
        // The run ended. The final `message` normally replaces the stream; if it never
        // comes (stream dropped, run errored), do not leave half a reply on screen.
        Task {
            try? await Task.sleep(for: .seconds(3))
            guard showsUnfinished, conversation?.status.kind.isActive == false else { return }
            streams.removeAll()
            liveSubagents = [:]
            version += 1
            await refresh()
        }
    }

    func apply(delta: DeltaEvent) {
        if let index = streams.firstIndex(where: { $0.streamId == delta.streamId }) {
            switch delta.mode {
            case .append: streams[index].text += delta.text
            case .replace: streams[index].text = delta.text
            }
        } else {
            streams.append(LiveStream(streamId: delta.streamId, catId: delta.catId, text: delta.text, startedAt: Date().epochMs))
        }
        version += 1
    }

    func apply(subagents event: SubagentsEvent) {
        // A line that appears moves the end of the conversation; one that only counts on does not.
        if liveSubagents.updateValue(event, forKey: event.messageId) == nil { version += 1 }
        if let index = messages.firstIndex(where: { $0.id == event.messageId }) { messages[index].subagents = event.subagents }
    }

    // MARK: Stickers

    /// What the phone heard about each message's stickers and when (ReactionLedger): what he asked to stick or peel
    /// that the Mac has not answered yet, and the messages it is not sure about, both shown faint.
    private(set) var reactionLedger = ReactionLedger()

    /// The strip under a cat's message: the Mac's stickers, with his unanswered asks shown faint, all of them faint
    /// while the phone is not sure what the Mac holds.
    func shownReactions(_ message: Message) -> [ShownReaction] {
        MessageReactions.shown(message.reactions, pending: reactionLedger.pending[message.id] ?? [:],
                               unsure: reactionLedger.unsure[message.id] != nil)
    }

    /// Sticks `key` on a cat's message, or peels it when he has it stuck there, through the Mac's toggle (the desktop
    /// picker's route, so the cat is not woken). It shows faint until the Mac answers; the ledger decides whether the
    /// answer is newer than what came in meanwhile, and when it cannot tell, the message is read again once nothing
    /// else is out for it. When the Mac refuses, nothing changed; when it cannot be reached, it may have taken it and
    /// the message is read again too. Either way a notice says so, unless an event already showed it done.
    func toggleReaction(_ key: String, on messageId: String) {
        guard let client, let message = messages.first(where: { $0.id == messageId }), !message.unfinished,
              let ask = reactionLedger.ask(key, on: messageId, current: message.reactions)
        else { return }
        Task {
            do {
                let result = try await client.setReaction(conversationId: id, messageId: messageId, key: key, active: ask.active)
                if let reactions = reactionLedger.answered(ask, with: result.reactions) { show(reactions, on: messageId) }
            } catch {
                app?.handle(error)
                let refused = if case GatewayError.http(let status, _, _) = error, (400..<500).contains(status) { true } else { false }
                let shown = messages.first { $0.id == messageId }?.reactions ?? []
                if !reactionLedger.failed(ask, current: shown, unanswered: !refused) {
                    let what = ask.active ? "Not stuck" : "Not peeled"
                    toast = refused ? "\(what): the Mac refused it" : "\(what): the Mac did not answer"
                }
            }
            readStickersAgain(on: messageId)
        }
    }

    /// Stuck or peeled anywhere (the desktop, this phone): the message's stickers as they are now, in the Mac's order,
    /// kept even for a message not on screen yet.
    func apply(reactions event: ReactionsEvent) {
        reactionLedger.event(event.reactions, on: event.messageId)
        show(event.reactions, on: event.messageId)
    }

    /// Reads a message's stickers from the Mac again when the ledger says it is due (the phone is not sure of them and
    /// nothing else is out for the message), and once more when an answer crossed that read. One that fails leaves
    /// the message faint until the next page read from the Mac.
    private func readStickersAgain(on messageId: String) {
        guard let client, messages.contains(where: { $0.id == messageId }),
              let readAt = reactionLedger.startRead(messageId)
        else { return }
        Task {
            do {
                let read = try await client.reactions(conversationId: id, messageId: messageId)
                if let reactions = reactionLedger.read(read, on: messageId, readAt: readAt) { show(reactions, on: messageId) }
                readStickersAgain(on: messageId)
            } catch {
                reactionLedger.readFailed(messageId)
            }
        }
    }

    /// After a page from the Mac: reads again the messages on screen that the phone is still not sure of.
    private func readUnsureStickers() {
        for messageId in reactionLedger.unsure.keys.sorted() { readStickersAgain(on: messageId) }
    }

    private func show(_ reactions: [MessageReaction], on messageId: String) {
        guard let index = messages.firstIndex(where: { $0.id == messageId }), messages[index].reactions != reactions else { return }
        let appeared = messages[index].reactions.isEmpty != reactions.isEmpty
        messages[index].reactions = reactions
        // A strip that appears or goes makes the message taller or shorter: the end of the conversation moves.
        if appeared { version += 1 }
    }

    /// Messages read from the Mac going in: a message already held is merged as Timeline does (a finished reply is not
    /// turned back into the words so far), and its stickers are decided by the ledger. `readAt` is where the ledger
    /// stood when the page was asked for, nil for a message from an event.
    private func reconciled(_ incoming: [Message], readAt: Int?) -> [Message] {
        var held: [String: Message] = [:]
        for message in messages where held[message.id] == nil { held[message.id] = message }
        let merged = incoming.map { page in held[page.id].map { Timeline.mergeMessage($0, incoming: page) } ?? page }
        return reactionLedger.takePage(merged, over: messages, readAt: readAt)
    }

    func apply(message event: MessageEvent) {
        liveSubagents[event.message.id] = nil
        let hadCatReplies = messages.contains { $0.author.kind == .cat }
        if let streamId = event.replacesStreamId {
            streams.removeAll { $0.streamId == streamId }
            // Opened while it streamed, it stays open as the message (the desktop keeps one reply throughout).
            OpenedBodies.shared.carry(from: ConversationRow.streamKey(streamId), to: event.message.id)
        }
        if event.message.author.kind == .cat, let catId = event.message.author.catId {
            optimisticHeaderCat = nil
            if !hadCatReplies {
                conversation?.cat = CatRef(
                    id: catId,
                    name: event.message.author.name ?? catId,
                    model: event.message.author.model,
                    avatarUrl: "/v1/avatars/\(catId)"
                )
            }
        }
        merge(reconciled([event.message], readAt: nil))
        reconcilePending()
        if event.message.author.kind == .user || event.message.author.kind == .cat {
            refreshDefaultRecipients()
        }
        version += 1
        if isViewing {
            if app?.isForegroundVisible(id) == true {
                showed([event.message.id])
            } else {
                leftEnd()
            }
        }
    }

    // MARK: Focus target

    /// Loads older pages until `messageId` is on screen (or there is nothing older).
    func ensureLoaded(messageId: String, maxPages: Int = 6) async -> Bool {
        var pages = 0
        while !messages.contains(where: { $0.id == messageId }), hasMore, pages < maxPages {
            await loadOlder()
            pages += 1
        }
        return messages.contains { $0.id == messageId }
    }
}

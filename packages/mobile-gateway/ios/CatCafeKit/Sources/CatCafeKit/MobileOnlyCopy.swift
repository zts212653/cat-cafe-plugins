import Foundation

/// Platform-specific copy registry for capabilities that exist only on mobile/watch
/// (pairing, Watch handoff, camera/picker, offline unsent copies, haptics, and version-gated card fallback).
/// Shared product surfaces MUST use desktop `*.shell-copy.ts` keys via `ShellCopyStore`, not this table.
public enum MobileCopyPlatform: String, Codable, Sendable {
    case ios
    case watchos
    case mobile = "ios+watchos"
}

public struct MobileCopyEntry: Sendable, Hashable {
    public let key: String
    public let platform: MobileCopyPlatform
    public let scene: String
    public let reason: String
    /// `nil` for words added after 2026-12-25: new words are English only, and the Chinese interface shows them as
    /// they are (DESIGN.md「界面上的字」).
    public let zh: String?
    public let en: String

    public init(
        key: String,
        platform: MobileCopyPlatform,
        scene: String,
        reason: String,
        zh: String? = nil,
        en: String
    ) {
        self.key = key
        self.platform = platform
        self.scene = scene
        self.reason = reason
        self.zh = zh
        self.en = en
    }

    public func text(for language: ShellLanguage) -> String {
        language == .en ? en : (zh ?? en)
    }
}

public enum MobileOnlyCopy {
    public static let allEntries: [MobileCopyEntry] = [
        MobileCopyEntry(
            key: "mobile.textSize.title",
            platform: .ios,
            scene: "Settings: the section that sets how big the app's text is",
            reason: "The desktop's text follows the browser's zoom; the phone app has no other place to make its text bigger.",
            zh: "字号",
            en: "Text size"
        ),
        MobileCopyEntry(
            key: "mobile.textSize.followPhone",
            platform: .ios,
            scene: "Settings, text size: follow the phone's own Text Size",
            reason: "iOS has a Text Size of its own.",
            zh: "跟随手机的文字大小",
            en: "Match the phone's text size"
        ),
        MobileCopyEntry(
            key: "mobile.textSize.sample",
            platform: .ios,
            scene: "Settings, text size: a message as a conversation sets it, resized under the slider",
            reason: "The desktop's text follows the browser's zoom; the phone app has no other place to make its text bigger.",
            zh: "调到你读着**不费劲**为止。对话、信箱和作品都会跟着变。",
            en: "Drag until this is **easy to read**. Chats, your inbox and works all follow."
        ),
        MobileCopyEntry(
            key: "mobile.textSize.sampleBeside",
            platform: .ios,
            scene: "Settings, text size: the smaller line under the sample message",
            reason: "The desktop's text follows the browser's zoom; the phone app has no other place to make its text bigger.",
            zh: "次要的字也一起变",
            en: "Smaller text changes too"
        ),
        MobileCopyEntry(
            key: "mobile.input.off",
            platform: .ios,
            scene: "Mac speech recognizer is off when the phone microphone is tapped",
            reason: "The phone records with its own microphone and dictates through the speech recognizer on the paired Mac.",
            zh: "家里的语音识别没开",
            en: "Speech recognition on your Mac is off"
        ),
        MobileCopyEntry(
            key: "mobile.input.starting",
            platform: .ios,
            scene: "Phone turned on the Mac speech recognizer and waits for the model to load",
            reason: "The phone records with its own microphone and dictates through the speech recognizer on the paired Mac.",
            zh: "正在打开家里的语音识别…",
            en: "Turning on speech recognition on your Mac…"
        ),
        MobileCopyEntry(
            key: "mobile.input.missing",
            platform: .ios,
            scene: "The paired Mac has no speech recognizer installed",
            reason: "The phone records with its own microphone and dictates through the speech recognizer on the paired Mac.",
            zh: "家里的 Mac 还没装语音识别",
            en: "Speech recognition is not installed on your Mac"
        ),
        MobileCopyEntry(
            key: "mobile.input.unreachable",
            platform: .ios,
            scene: "The paired Mac cannot be reached to transcribe a recording",
            reason: "The phone records with its own microphone and dictates through the speech recognizer on the paired Mac.",
            zh: "家里的 Mac 没连上，现在不能听写",
            en: "Cannot reach your Mac for dictation"
        ),
        MobileCopyEntry(
            key: "mobile.input.error",
            platform: .ios,
            scene: "Transcription failed while the Mac is online",
            reason: "The phone records with its own microphone and dictates through the speech recognizer on the paired Mac.",
            zh: "语音没转好，请重试",
            en: "Couldn’t transcribe. Try again."
        ),
        MobileCopyEntry(
            key: "mobile.input.permission",
            platform: .ios,
            scene: "iOS declined the app microphone request",
            reason: "The phone records with its own microphone and dictates through the speech recognizer on the paired Mac.",
            zh: "请在系统设置里允许使用麦克风",
            en: "Allow microphone access in Settings"
        ),
        MobileCopyEntry(
            key: "mobile.listen.unreachable", platform: .ios,
            scene: "Phone lost the connection to the Mac during playback",
            reason: "The paired Mac supplies speech even when the phone is outside the local network.",
            zh: "家里的 Mac 没连上，现在听不了", en: "Cannot reach your Mac for playback"
        ),
        MobileCopyEntry(
            key: "mobile.listen.save", platform: .ios,
            scene: "The phone could not sync the playhead to the paired Mac",
            reason: "The paired Mac supplies speech even when the phone is outside the local network.",
            zh: "收听进度没能同步，连上后重试", en: "Couldn’t sync playback. Retry when connected."
        ),
        MobileCopyEntry(
            key: "mobile.inbox.arrival", platform: .ios,
            scene: "Foreground banner while reading a conversation",
            reason: "The phone has no persistent sidebar alongside a conversation.",
            zh: "%@ 找你：%@", en: "%@ needs you: %@"
        ),
        MobileCopyEntry(
            key: "mobile.todo.firstMessageAndSettings",
            platform: .ios,
            scene: "The row that folds an open-thread card's first message, project, group and pin",
            reason: "Open, they are longer than the phone's screen; the desktop card shows them all at once.",
            zh: "第一条消息和设置",
            en: "First message and settings"
        ),
        MobileCopyEntry(
            key: "mobile.todo.unsupportedCardNotice",
            platform: .ios,
            scene: "Read-only fallback approval card when producerId is not implemented on iOS or host cardContractVersion mismatches",
            reason: "Mobile ships native approval cards incrementally per approval-cards-architecture.md; desktop has every card built in.",
            zh: "这一类暂时到电脑上处理",
            en: "Handle this one on desktop for now"
        ),
        MobileCopyEntry(
            key: "mobile.todo.olderHostCopyFallback",
            platform: .ios,
            scene: "Diagnostic note when host does not yet serve /api/ui/shell-copy or cardContractVersion",
            reason: "Mobile app can connect to an older Mac host before restart and falls back cleanly to bundled copy & read-only cards.",
            zh: "家里的电脑还没更新到新版合同，审批卡先以只读展示。",
            en: "Your Mac host hasn't updated to the newer card contract yet; approval cards are read-only for now."
        ),
        MobileCopyEntry(
            key: "mobile.todo.loading",
            platform: .ios,
            scene: "Initial mobile To-do sheet loading state over remote/LAN gateway",
            reason: "Mobile connects remotely through gateway with higher latency than localhost desktop.",
            zh: "正在加载待办…",
            en: "Loading To-do…"
        ),
        MobileCopyEntry(
            key: "mobile.todo.openOnMacHint",
            platform: .ios,
            scene: "Read-only fallback subtitle for non-Batch-1 approval kinds on phone",
            reason: "Guides owner to desktop when an unsupported approval producer requires desktop-only controls.",
            zh: "原文已完整展示，请在电脑上决定。",
            en: "Full original details are shown above; please decide on desktop."
        ),
        MobileCopyEntry(
            key: "mobile.todo.languageSetting",
            platform: .ios,
            scene: "Mobile To-do / Settings language switch for zh/en parity verification",
            reason: "Allows mobile user to switch between Chinese and English UI matching desktop shell language.",
            zh: "界面语言",
            en: "Interface language"
        ),
        MobileCopyEntry(
            key: "mobile.pairing.scanOrPaste",
            platform: .ios,
            scene: "Initial phone pairing with Mac gateway via QR code or pairing link (C01)",
            reason: "Phone must acquire host address and device credential; desktop does not scan its own QR code.",
            zh: "扫码或粘贴配对链接连上家里的 Mac",
            en: "Scan QR or paste pairing link to connect to your Mac"
        ),
        MobileCopyEntry(
            key: "mobile.watch.handoffPairing",
            platform: .mobile,
            scene: "iPhone passing device credentials to Apple Watch via WatchConnectivity (C02)",
            reason: "Apple Watch cannot scan QR codes; pairing handoff is watchOS/iOS-only.",
            zh: "把配对传给手表",
            en: "Pair Apple Watch from iPhone"
        ),
        MobileCopyEntry(
            key: "mobile.offline.localDraft", platform: .ios,
            scene: "Offline composer with a draft saved on this phone",
            reason: "The paired phone can keep a local draft while its connection to the Mac is down.",
            zh: "草稿已保存在本机，连上即可发送", en: "Draft saved on this phone. Reconnect to send."
        ),
        MobileCopyEntry(
            key: "mobile.offline.connectToSend", platform: .ios,
            scene: "Offline phone composer without a draft",
            reason: "The phone must reconnect to the paired gateway before sending.",
            zh: "连上家里才能发送", en: "Reconnect to your Mac to send."
        ),
        MobileCopyEntry(
            key: "mobile.outbox.sending", platform: .ios,
            scene: "Status line under an outgoing phone message bubble or composer while the local outbox is delivering",
            reason: "The phone keeps a weak-network local outbox with per-bubble delivery states; the desktop removed its old work right-rail status labels.",
            zh: "正在发送",
            en: "Sending"
        ),
        MobileCopyEntry(
            key: "mobile.outbox.notDelivered", platform: .ios,
            scene: "Failed outgoing bubble and refusal toast when the gateway confirmed a phone message was not delivered",
            reason: "The phone distinguishes confirmed non-delivery from uncertain delivery in its local outbox; the desktop has no equivalent per-bubble outbox.",
            zh: "没发出去",
            en: "Not delivered"
        ),
        MobileCopyEntry(
            key: "mobile.outbox.unknown", platform: .ios,
            scene: "Uncertain outgoing bubble after a network drop when the phone cannot confirm whether the gateway delivered the message",
            reason: "The phone distinguishes uncertain weak-network delivery from confirmed non-delivery in its local outbox; the desktop has no equivalent per-bubble outbox.",
            zh: "还不确定发出去没有",
            en: "Not sure it went out"
        ),
        MobileCopyEntry(
            key: "mobile.outbox.recipientsChanged", platform: .ios,
            scene: "The gateway refused the phone's expected recipients after a routing change",
            reason: "The gateway checks the preview again before forwarding the phone's outbox entry.",
            zh: "收件的猫变了。原话放回输入框了，看一眼上面写的发给谁再发",
            en: "Recipients changed. Your text is back in the composer. Check the recipients before sending again."
        ),
        MobileCopyEntry(
            key: "mobile.outbox.targetUnavailable", platform: .ios,
            scene: "The paired gateway refused an unavailable recipient and the outbox restored the draft",
            reason: "The phone restores the outgoing message to its local composer.",
            zh: "要发给的猫现在叫不到。原话放回输入框了，改一下 @ 再发",
            en: "A recipient is unavailable. Your text is back in the composer. Edit the @mention and try again."
        ),
        MobileCopyEntry(
            key: "mobile.outbox.canceled", platform: .ios,
            scene: "Recovery of a queued phone message canceled on another device",
            reason: "The phone restores a canceled outbox entry to the local composer.",
            zh: "这条在别处取消了，猫没收到。原话放回输入框了",
            en: "Canceled on another device before delivery. Your text is back in the composer."
        ),
        MobileCopyEntry(
            key: "mobile.offline.unsentCopies",
            platform: .mobile,
            scene: "Local unsent message outbox recovery after background suspension or Mac re-pairing (C04)",
            reason: "iOS/watchOS suspends background tasks and switches networks; local outbox preserves unsent words separately from host Drafts.",
            zh: "本机未发出的消息",
            en: "Unsent messages on this device"
        ),
        MobileCopyEntry(
            key: "mobile.media.cameraPermission",
            platform: .ios,
            scene: "iOS camera and photo library permission prompt explanation (C03/C05)",
            reason: "Platform permission dialogs exist only on iOS.",
            zh: "需要相机或照片权限才能直接拍照发图",
            en: "Camera or Photos access is needed to snap and send images"
        ),
        MobileCopyEntry(
            key: "mobile.workspacePath.note",
            platform: .ios,
            scene: "Sheet after tapping a file path a cat linked in a reply (a link to docs/x.md, not a web address)",
            reason: "The desktop opens the file in its workspace; the phone has no workspace to open it in.",
            en: "Files in the workspace open on the desktop."
        ),
        MobileCopyEntry(
            key: "mobile.background.desktop",
            platform: .ios,
            scene: "Settings, chat background: the choice that shows whatever the desktop shows, and changes when it does",
            reason: "The desktop is where the background is first chosen; the phone shows its picture or one of its own.",
            en: "Same as desktop"
        ),
        MobileCopyEntry(
            key: "mobile.picture.touchHint",
            platform: .ios,
            scene: "Picture viewer first-time hint when Select or Brush is chosen on touch screen",
            reason: "One-finger circling vs two-finger pan/zoom is specific to the touch picture viewer on iPhone.",
            en: "One finger circles, two fingers move"
        ),
        MobileCopyEntry(
            key: "mobile.picture.writeSpot",
            platform: .ios,
            scene: "Placeholder in the mobile note paper when commenting on a circled spot of a picture",
            reason: "Guides commenting on a picture region on phone without desktop's passage-only wording.",
            en: "Write what you think of this spot…"
        ),
        MobileCopyEntry(
            key: "mobile.picture.writeWhole",
            platform: .ios,
            scene: "Placeholder in the mobile note paper when commenting on an entire picture",
            reason: "Guides commenting on a whole picture on phone.",
            en: "Write what you think of this picture…"
        ),
        MobileCopyEntry(
            key: "mobile.picture.quoteToChat",
            platform: .ios,
            scene: "Native iOS WebView selection edit menu item beside Comment",
            reason: "iOS WKWebView edit menu shows Comment and Quote to chat.",
            en: "Quote to chat"
        ),
        MobileCopyEntry(
            key: "mobile.picture.allComments",
            platform: .ios,
            scene: "Header title for the mobile work annotations sheet showing total comment count",
            reason: "Mobile displays the work's comment list in a bottom sheet.",
            en: "All comments (%d)"
        ),
        MobileCopyEntry(
            key: "mobile.picture.openVersion",
            platform: .ios,
            scene: "Button on a cross-version picture note to switch back to the version where it was written",
            reason: "Mobile switches work revisions directly from the note paper when a picture changed.",
            en: "Open version %d"
        ),
        MobileCopyEntry(
            key: "mobile.reply.workedFor",
            platform: .ios,
            scene: "The grey line above a reply: how long the cat worked before it answered",
            reason: "The desktop puts this in its execution record; the phone has one line for it.",
            en: "Worked for %@"
        ),
        MobileCopyEntry(
            key: "mobile.recipient.all",
            platform: .ios,
            scene: "Over the cats the message can go to: the way to the `@` panel, which has every one",
            reason: "The desktop's own menu scrolls through all of them; the phone's is as tall as a thumb reaches.",
            en: "All cats"
        ),
        MobileCopyEntry(
            key: "mobile.effort.title",
            platform: .ios,
            scene: "The page about a conversation and the card of a cat: how hard the cat thinks here",
            reason: "The desktop sets it from the composer menu, where a tooltip names the cat.",
            en: "Effort"
        ),
        MobileCopyEntry(
            key: "mobile.effort.onlyHere",
            platform: .ios,
            scene: "Under the levels: where the pick counts",
            reason: "The phone lists several cats on one page, so each pick says where it counts.",
            en: "Only in this conversation"
        ),
        MobileCopyEntry(
            key: "mobile.effort.next",
            platform: .ios,
            scene: "Over the levels: the cat set another one for its own next run",
            reason: "The desktop's words for it stand in its side panel, which the phone's copy does not carry.",
            en: "Next turn: %@, set by the cat"
        ),
        MobileCopyEntry(
            key: "mobile.effort.default",
            platform: .ios,
            scene: "In the list of levels: the one the cat runs at when nobody sets another",
            reason: "The desktop's word for it is newer than the copy the phone carries.",
            en: "Default"
        ),
        MobileCopyEntry(
            key: "mobile.effort.mixed",
            platform: .ios,
            scene: "Over the message box: the message goes to several cats, each at a level of its own",
            reason: "The desktop's word for it is newer than the copy the phone carries.",
            en: "Mixed"
        ),
        MobileCopyEntry(
            key: "mobile.effort.saveFailed",
            platform: .ios,
            scene: "The Mac did not take the level he picked",
            reason: "The phone shows the pick at once and has to say why it went back.",
            en: "Couldn't change it: %@"
        ),
        MobileCopyEntry(
            key: "mobile.conversation.from",
            platform: .ios,
            scene: "The page about a conversation: the one it was opened from",
            reason: "The desktop names it in the header row.",
            en: "From"
        ),
        MobileCopyEntry(
            key: "mobile.conversation.catsHere",
            platform: .ios,
            scene: "The page about a conversation: the cats that write in it",
            reason: "The desktop shows them in its side panel without a heading.",
            en: "Cats here"
        ),
        MobileCopyEntry(
            key: "mobile.conversation.looks",
            platform: .ios,
            scene: "The page about a conversation: text, background and view",
            reason: "The desktop keeps these in separate menus.",
            en: "How it looks"
        ),
        MobileCopyEntry(
            key: "mobile.conversation.onHome",
            platform: .ios,
            scene: "The page about a conversation: pinned, and the Main one",
            reason: "The phone's Home and its Main tab.",
            en: "On Home"
        ),
        MobileCopyEntry(
            key: "mobile.conversation.more",
            platform: .ios,
            scene: "The page about a conversation: what is not about it",
            reason: "Leads on to the settings of the whole app.",
            en: "More"
        ),
        MobileCopyEntry(
            key: "mobile.conversation.allSettings",
            platform: .ios,
            scene: "The page about a conversation: the settings of the whole app",
            reason: "On the phone they open inside this page, so back leads here.",
            en: "All settings"
        ),
        MobileCopyEntry(
            key: "mobile.look.title",
            platform: .ios,
            scene: "How big he reads and what is behind the pages, set over the conversation",
            reason: "The desktop has no text size of its own.",
            en: "Text and background"
        ),
        MobileCopyEntry(
            key: "mobile.look.everywhere",
            platform: .ios,
            scene: "Under that title: it is not for this conversation alone",
            reason: "It opens from one conversation and changes them all.",
            en: "All conversations on this phone"
        ),
        MobileCopyEntry(
            key: "mobile.scheduled.empty",
            platform: .ios,
            scene: "The list of what is set to happen later, when there is nothing",
            reason: "The desktop hides the group; the phone opens it as a page.",
            en: "Nothing scheduled"
        ),
        MobileCopyEntry(
            key: "mobile.filePreview.lines",
            platform: .ios,
            scene: "Preview of a file a cat named in a reply, in the line under its name: how long the file is",
            reason: "The desktop opens the file in its workspace, which counts lines for it; the phone previews it in a sheet.",
            en: "%d lines"
        ),
        MobileCopyEntry(
            key: "mobile.filePreview.window",
            platform: .ios,
            scene: "Under a file preview that shows only part of the file: which lines are shown, of how many",
            reason: "The phone reads a window of the file (around the named line, or its start), not the whole file.",
            en: "Lines %d–%d of %d"
        ),
        MobileCopyEntry(
            key: "mobile.filePreview.pastEnd",
            platform: .ios,
            scene: "File preview when the reply named a line the file no longer has (it got shorter since)",
            reason: "The phone reads the file as it is now, not as it was when the cat wrote the reply.",
            en: "The file has no line %d now."
        ),
        MobileCopyEntry(
            key: "mobile.filePreview.more",
            platform: .ios,
            scene: "Under a file preview that shows only the start of the file, when the whole length is not known",
            reason: "The phone reads a window of the file, not the whole file.",
            en: "The rest of the file opens on the desktop."
        ),
        MobileCopyEntry(
            key: "mobile.filePreview.binary",
            platform: .ios,
            scene: "File preview of a file that is not text (a picture, an archive, a document)",
            reason: "The phone previews text only; the desktop opens other files with their own app.",
            en: "This kind of file opens on the desktop."
        ),
        MobileCopyEntry(
            key: "mobile.filePreview.folder",
            platform: .ios,
            scene: "File preview of a folder a cat named in a reply",
            reason: "The desktop shows the folder in its workspace; the phone has no workspace.",
            en: "A folder. Its files open on the desktop."
        ),
        MobileCopyEntry(
            key: "mobile.filePreview.unreachable",
            platform: .ios,
            scene: "File preview when the gateway cannot reach the desktop's workspace, above a Retry button",
            reason: "The phone reads the file through the desktop, which may be asleep or restarting.",
            en: "The desktop can't be reached right now."
        ),
        MobileCopyEntry(
            key: "mobile.filePreview.denied",
            platform: .ios,
            scene: "File preview when the desktop refuses to read the file (outside the project, or a protected file)",
            reason: "The desktop decides which files the phone may read.",
            en: "The desktop doesn't share this file."
        ),
    ]

    public static let entriesByKey: [String: MobileCopyEntry] = Dictionary(
        uniqueKeysWithValues: allEntries.map { ($0.key, $0) }
    )

    public static func text(_ key: String, language: ShellLanguage) -> String {
        entriesByKey[key]?.text(for: language) ?? key
    }

    public static func hasKey(_ key: String) -> Bool {
        entriesByKey[key] != nil
    }
}

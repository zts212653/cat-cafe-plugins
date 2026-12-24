import Foundation

/// A quoted excerpt waiting in the composer above the text field (saved alongside `PendingDraft`).
public struct DraftQuote: Codable, Hashable, Sendable {
    public var messageId: String
    public var text: String
    public var authorName: String?
    public var senderCatId: String?
    public var range: NSRange?

    public init(messageId: String, text: String, authorName: String? = nil, senderCatId: String? = nil, range: NSRange? = nil) {
        self.range = range
        self.messageId = messageId
        self.text = SendLimits.truncateQuoteUTF16(text)
        self.authorName = authorName
        self.senderCatId = senderCatId
    }

    public var outgoing: OutgoingQuote {
        OutgoingQuote(messageId: messageId, text: SendLimits.truncateQuoteUTF16(text), senderCatId: senderCatId, range: range)
    }
}

/// What the composer held, kept on this phone's disk so it survives going offline and a restart.
/// The same file older builds wrote while the phone shared the host draft, so a draft kept by one of them still opens.
public struct PendingDraft: Codable, Hashable, Sendable {
    public var text: String
    /// The host draft revision older builds saved over; written as 0 now and never read.
    public var revision: Int
    /// The host text older builds last knew; written as nil now and never read.
    public var savedText: String?
    /// An excerpt the owner quoted into the composer; nil when none (older drafts decode as nil).
    public var quote: DraftQuote?

    public init(text: String, revision: Int = 0, savedText: String? = nil, quote: DraftQuote? = nil) {
        self.text = text
        self.revision = revision
        self.savedText = savedText
        self.quote = quote
    }
}

/// The conversation composer's words and quote. They are this phone's alone: the phone neither reads nor writes the
/// host's thread draft (PROTOCOL.md `ConversationDetail.draft`), which stays the desktop's. Sharing one draft made the
/// phone offer back words it had already sent and ask which copy to keep while he had typed only here (the owner,
/// 2026-12-24). Pure state: the conversation store keeps `buffer` on disk.
public struct ComposerDraft: Equatable, Sendable {
    /// What the composer shows.
    public private(set) var text = ""
    /// The quoted excerpt above the composer, if any.
    public private(set) var quote: DraftQuote?

    public init() {}

    /// Opens with what was kept on disk, by this build or an older one.
    public init(restoring buffer: PendingDraft?) {
        text = buffer?.text ?? ""
        quote = buffer?.quote
    }

    /// What to keep on disk; nil when the composer holds nothing.
    public var buffer: PendingDraft? {
        text.isEmpty && quote == nil ? nil : PendingDraft(text: text, quote: quote)
    }

    /// He typed, a choice wrote, or words came back into the composer.
    public mutating func edit(_ newText: String) {
        text = newText
    }

    /// Attaches or clears the quoted excerpt above the composer.
    public mutating func setQuote(_ newQuote: DraftQuote?) {
        quote = newQuote
    }

    /// The composer's words and quote were sent: it empties.
    public mutating func sent() {
        text = ""
        quote = nil
    }
}

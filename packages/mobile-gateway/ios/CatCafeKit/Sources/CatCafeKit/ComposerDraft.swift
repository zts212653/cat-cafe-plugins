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

/// A saved work annotation staged in the composer (`Add to message`) until sent; persisted on disk across restarts.
/// Removing it from the composer drops only this chip — the annotation stays on the host review ledger.
public struct DraftNote: Codable, Hashable, Sendable, Identifiable {
    public var reviewId: String
    public var annotationId: String
    public var replyId: String?
    public var index: Int
    public var contentRef: String
    public var ownerRevision: Int
    public var workTitle: String
    public var quote: String
    public var body: String
    public var catId: String?
    public var catName: String?
    public var targetThreadId: String?
    public var picture: MessageNotePicture?

    public var id: String { "\(reviewId):\(annotationId):\(replyId ?? "")" }

    public init(reviewId: String, annotationId: String, replyId: String? = nil, index: Int,
                contentRef: String, ownerRevision: Int, workTitle: String, quote: String,
                body: String, catId: String? = nil, catName: String? = nil,
                targetThreadId: String? = nil,
                picture: MessageNotePicture? = nil) {
        self.reviewId = reviewId
        self.annotationId = annotationId
        self.replyId = replyId
        self.index = index
        self.contentRef = contentRef
        self.ownerRevision = ownerRevision
        self.workTitle = workTitle
        self.quote = quote
        self.body = body
        self.catId = catId
        self.catName = catName
        self.targetThreadId = targetThreadId
        self.picture = picture
    }

    public var outgoing: OutgoingNote {
        let trimmed = body.trimmingCharacters(in: .whitespacesAndNewlines)
        return OutgoingNote(
            reviewId: reviewId,
            annotationId: annotationId,
            replyId: replyId,
            body: trimmed.isEmpty ? nil : trimmed,
            catId: catId
        )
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
    /// Saved work annotations staged for the next send; nil when none (older drafts decode as nil).
    public var notes: [DraftNote]?

    public init(text: String, revision: Int = 0, savedText: String? = nil,
                quote: DraftQuote? = nil, notes: [DraftNote]? = nil) {
        self.text = text
        self.revision = revision
        self.savedText = savedText
        self.quote = quote
        self.notes = notes?.isEmpty == false ? notes : nil
    }
}

/// The conversation composer's words, quote, and held work notes. They are this phone's alone: the phone neither reads nor writes the
/// host's thread draft (PROTOCOL.md `ConversationDetail.draft`), which stays the desktop's. Sharing one draft made the
/// phone offer back words it had already sent and ask which copy to keep while he had typed only here (the owner,
/// 2026-12-24). Pure state: the conversation store keeps `buffer` on disk.
public struct ComposerDraft: Equatable, Sendable {
    /// What the composer shows.
    public private(set) var text = ""
    /// The quoted excerpt above the composer, if any.
    public private(set) var quote: DraftQuote?
    /// Held work annotations waiting to go out with the next message.
    public private(set) var notes: [DraftNote] = []

    public init() {}

    /// Opens with what was kept on disk, by this build or an older one.
    public init(restoring buffer: PendingDraft?) {
        text = buffer?.text ?? ""
        quote = buffer?.quote
        notes = buffer?.notes ?? []
    }

    /// What to keep on disk; nil when the composer holds nothing.
    public var buffer: PendingDraft? {
        text.isEmpty && quote == nil && notes.isEmpty
            ? nil
            : PendingDraft(text: text, quote: quote, notes: notes.isEmpty ? nil : notes)
    }

    /// He typed, a choice wrote, or words came back into the composer.
    public mutating func edit(_ newText: String) {
        text = newText
    }

    /// Attaches or clears the quoted excerpt above the composer.
    public mutating func setQuote(_ newQuote: DraftQuote?) {
        quote = newQuote
    }

    /// Stages or updates a held work annotation in the composer.
    public mutating func upsertNote(_ note: DraftNote) {
        if let idx = notes.firstIndex(where: { $0.id == note.id }) {
            notes[idx] = note
        } else {
            notes.append(note)
        }
    }

    /// Removes one held work annotation chip from the composer (ledger entry stays intact).
    public mutating func removeNote(id: String) {
        notes.removeAll { $0.id == id }
    }

    /// Clears staged work notes without touching typed text or quote.
    public mutating func clearNotes() {
        notes.removeAll()
    }

    /// The composer's words, quote, and held notes were sent: it empties.
    public mutating func sent() {
        text = ""
        quote = nil
        notes = []
    }
}

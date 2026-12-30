import Foundation

// MARK: - Work Picture Annotations & Message Notes (PROTOCOL.md)

public enum WorkPictureTag: String, Codable, Hashable, Sendable {
    case img, svg, canvas, video

    public init(from decoder: Decoder) throws {
        let raw = try decoder.singleValueContainer().decode(String.self)
        self = WorkPictureTag(rawValue: raw) ?? .img
    }
}

/// Coordinates of a marked spot on a frozen picture snapshot (in snapshot pixel space).
public enum WorkPictureRegion: Codable, Hashable, Sendable {
    case imageRegion(x: Double, y: Double, width: Double, height: Double, ink: [[[Double]]]?)
    case imagePoint(x: Double, y: Double)

    private enum CodingKeys: String, CodingKey {
        case kind, x, y, width, height, ink
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let kind = try c.decode(String.self, forKey: .kind)
        switch kind {
        case "image-point":
            let x = try c.decode(Double.self, forKey: .x)
            let y = try c.decode(Double.self, forKey: .y)
            self = .imagePoint(x: x, y: y)
        default:
            let x = try c.decode(Double.self, forKey: .x)
            let y = try c.decode(Double.self, forKey: .y)
            let width = try c.decode(Double.self, forKey: .width)
            let height = try c.decode(Double.self, forKey: .height)
            let ink = try c.decodeIfPresent([[[Double]]].self, forKey: .ink)
            self = .imageRegion(x: x, y: y, width: width, height: height, ink: ink?.isEmpty == false ? ink : nil)
        }
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        switch self {
        case .imagePoint(let x, let y):
            try c.encode("image-point", forKey: .kind)
            try c.encode(x, forKey: .x)
            try c.encode(y, forKey: .y)
        case .imageRegion(let x, let y, let width, let height, let ink):
            try c.encode("image-region", forKey: .kind)
            try c.encode(x, forKey: .x)
            try c.encode(y, forKey: .y)
            try c.encode(width, forKey: .width)
            try c.encode(height, forKey: .height)
            if let ink, !ink.isEmpty {
                try c.encode(ink, forKey: .ink)
            }
        }
    }

    /// Bounding rectangle in snapshot pixel space (returns a tiny square around an `imagePoint`).
    public var boundingRect: (x: Double, y: Double, width: Double, height: Double) {
        switch self {
        case .imageRegion(let x, let y, let w, let h, _):
            return (x, y, max(1, w), max(1, h))
        case .imagePoint(let x, let y):
            return (max(0, x - 12), max(0, y - 12), 24, 24)
        }
    }

    public var inkStrokes: [[[Double]]]? {
        if case .imageRegion(_, _, _, _, let ink) = self { return ink }
        return nil
    }
}

public struct WorkAnnotationPicture: Codable, Hashable, Sendable {
    public var name: String
    public var index: Int
    public var tag: WorkPictureTag
    public var fingerprint: String?
    public var snapshotId: String
    public var snapshotSrc: String
    public var width: Int
    public var height: Int
    public var region: WorkPictureRegion?

    public init(name: String, index: Int, tag: WorkPictureTag, fingerprint: String? = nil,
                snapshotId: String, snapshotSrc: String, width: Int, height: Int,
                region: WorkPictureRegion? = nil) {
        self.name = name
        self.index = index
        self.tag = tag
        self.fingerprint = fingerprint
        self.snapshotId = snapshotId
        self.snapshotSrc = snapshotSrc
        self.width = width
        self.height = height
        self.region = region
    }
}

public struct WorkAnnotationDispatch: Codable, Hashable, Sendable {
    public enum State: String, Codable, Hashable, Sendable {
        case sending, sent, failed

        public init(from decoder: Decoder) throws {
            let raw = try decoder.singleValueContainer().decode(String.self)
            self = State(rawValue: raw) ?? .sending
        }
    }

    public var state: State
    public var catId: String
    public var threadId: String
    public var messageId: String?
    public var at: EpochMs

    public init(state: State, catId: String, threadId: String, messageId: String? = nil, at: EpochMs = 0) {
        self.state = state
        self.catId = catId
        self.threadId = threadId
        self.messageId = messageId
        self.at = at
    }
}

public struct WorkAnnotationReply: Codable, Hashable, Sendable, Identifiable {
    public var id: String
    public var body: String
    public var authorName: String
    public var authorKind: WorkAnnotation.AuthorKind
    public var authorCatId: String?
    public var createdAt: EpochMs
    public var updatedAt: EpochMs?
    public var dispatch: WorkAnnotationDispatch?

    public init(id: String, body: String, authorName: String = "我",
                authorKind: WorkAnnotation.AuthorKind = .human, authorCatId: String? = nil,
                createdAt: EpochMs = 0, updatedAt: EpochMs? = nil, dispatch: WorkAnnotationDispatch? = nil) {
        self.id = id
        self.body = body
        self.authorName = authorName
        self.authorKind = authorKind
        self.authorCatId = authorCatId
        self.createdAt = createdAt
        self.updatedAt = updatedAt
        self.dispatch = dispatch
    }

    enum CodingKeys: String, CodingKey {
        case id, body, authorName, authorKind, authorCatId, createdAt, updatedAt, dispatch
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        body = try c.decode(String.self, forKey: .body)
        authorName = try c.decodeIfPresent(String.self, forKey: .authorName) ?? "我"
        authorKind = try c.decodeIfPresent(WorkAnnotation.AuthorKind.self, forKey: .authorKind) ?? .human
        authorCatId = try c.decodeIfPresent(String.self, forKey: .authorCatId)
        createdAt = try c.decodeIfPresent(EpochMs.self, forKey: .createdAt) ?? 0
        updatedAt = try c.decodeIfPresent(EpochMs.self, forKey: .updatedAt)
        dispatch = try c.decodeIfPresent(WorkAnnotationDispatch.self, forKey: .dispatch)
    }
}

public struct WorkAnnotationAuthor: Codable, Hashable, Sendable {
    public struct Thread: Codable, Hashable, Sendable {
        public var id: String
        public var title: String?

        public init(id: String, title: String? = nil) {
            self.id = id
            self.title = title
        }
    }

    public var cat: CatRef
    public var thread: Thread?

    public init(cat: CatRef, thread: Thread? = nil) {
        self.cat = cat
        self.thread = thread
    }
}

public struct MessageNotePicture: Codable, Hashable, Sendable {
    public var name: String
    public var index: Int
    public var snapshotId: String
    public var snapshotSrc: String?
    public var width: Int
    public var height: Int
    public var region: WorkPictureRegion?

    public init(name: String, index: Int, snapshotId: String, snapshotSrc: String? = nil,
                width: Int, height: Int, region: WorkPictureRegion? = nil) {
        self.name = name
        self.index = index
        self.snapshotId = snapshotId
        self.snapshotSrc = snapshotSrc
        self.width = width
        self.height = height
        self.region = region
    }
}

public struct MessageNote: Codable, Hashable, Sendable, Identifiable {
    public var reviewId: String
    public var annotationId: String
    public var annotationNumber: Int?
    public var replyId: String?
    public var contentRef: String
    public var ownerRevision: Int?
    public var title: String
    public var quote: String
    public var comment: String?
    public var picture: MessageNotePicture?

    public var id: String { "\(reviewId):\(annotationId):\(replyId ?? "")" }

    public init(reviewId: String, annotationId: String, annotationNumber: Int? = nil, replyId: String? = nil,
                contentRef: String, ownerRevision: Int? = nil, title: String, quote: String,
                comment: String? = nil, picture: MessageNotePicture? = nil) {
        self.reviewId = reviewId
        self.annotationId = annotationId
        self.annotationNumber = annotationNumber
        self.replyId = replyId
        self.contentRef = contentRef
        self.ownerRevision = ownerRevision
        self.title = title
        self.quote = quote
        self.comment = comment
        self.picture = picture
    }
}

/// Reference carried in `POST /v1/conversations/:id/messages` `notes`; gateway resolves ledger facts on the host.
public struct OutgoingNote: Codable, Hashable, Sendable {
    public var reviewId: String
    public var annotationId: String
    public var replyId: String?
    public var body: String?
    public var catId: String?

    public init(reviewId: String, annotationId: String, replyId: String? = nil,
                body: String? = nil, catId: String? = nil) {
        self.reviewId = reviewId
        self.annotationId = annotationId
        self.replyId = replyId
        self.body = body
        self.catId = catId
    }
}

// MARK: - Picture / Reply / State Wire Requests & Responses

public struct CreateWorkPicturePayload: Encodable, Sendable {
    public var name: String
    public var index: Int
    public var tag: WorkPictureTag
    public var fingerprint: String?
    /// Raw base64 PNG (or `data:image/png;base64,...`).
    public var snapshotData: String
    public var region: WorkPictureRegion?

    public init(name: String, index: Int, tag: WorkPictureTag, fingerprint: String? = nil,
                snapshotData: String, region: WorkPictureRegion? = nil) {
        self.name = name
        self.index = index
        self.tag = tag
        self.fingerprint = fingerprint
        self.snapshotData = snapshotData
        self.region = region
    }
}

public struct CreateWorkPictureAnnotationRequest: Encodable, Sendable {
    public var revision: Int
    public var threadId: String?
    public var kind: WorkMediaKind?
    public var body: String
    public var operationId: String
    public var picture: CreateWorkPicturePayload
}

public struct ReplyWorkAnnotationRequest: Encodable, Sendable {
    public var body: String
    public var replyId: String?
    public var operationId: String
    public var reviewId: String?
    public var revision: Int?
    public var threadId: String?
    public var kind: WorkMediaKind?
}

public struct ReplyWorkAnnotationResponse: Codable, Hashable, Sendable {
    public var reviewId: String
    public var revision: Int
    public var annotation: WorkAnnotation?
    public var reply: WorkAnnotationReply?
    public var annotations: [WorkAnnotation]
    public var replayed: Bool

    enum CodingKeys: String, CodingKey { case reviewId, revision, annotation, reply, annotations, replayed }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        reviewId = try c.decode(String.self, forKey: .reviewId)
        revision = try c.decodeIfPresent(Int.self, forKey: .revision) ?? 1
        annotation = try c.decodeIfPresent(WorkAnnotation.self, forKey: .annotation)
        reply = try c.decodeIfPresent(WorkAnnotationReply.self, forKey: .reply)
        annotations = try c.decodeIfPresent([WorkAnnotation].self, forKey: .annotations) ?? []
        replayed = try c.decodeIfPresent(Bool.self, forKey: .replayed) ?? false
    }
}

public struct SetWorkAnnotationStateRequest: Encodable, Sendable {
    public var state: String
    public var operationId: String
    public var reviewId: String?
    public var revision: Int?
    public var threadId: String?
    public var kind: WorkMediaKind?
}

public struct SetWorkAnnotationStateResponse: Codable, Hashable, Sendable {
    public var reviewId: String
    public var revision: Int
    public var annotation: WorkAnnotation?
    public var annotations: [WorkAnnotation]
    public var replayed: Bool

    enum CodingKeys: String, CodingKey { case reviewId, revision, annotation, annotations, replayed }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        reviewId = try c.decode(String.self, forKey: .reviewId)
        revision = try c.decodeIfPresent(Int.self, forKey: .revision) ?? 1
        annotation = try c.decodeIfPresent(WorkAnnotation.self, forKey: .annotation)
        annotations = try c.decodeIfPresent([WorkAnnotation].self, forKey: .annotations) ?? []
        replayed = try c.decodeIfPresent(Bool.self, forKey: .replayed) ?? false
    }
}

// MARK: - Cross-Version Picture Matching (Verbatim Port of cat-cafe picture-match.ts 95844d47)

public enum WorkPictureMatchStatus: Equatable, Sendable {
    case here
    case changed
}

public struct WorkPictureCandidate: Equatable, Sendable {
    public var index: Int
    public var name: String
    public var fingerprint: String?

    public init(index: Int, name: String, fingerprint: String? = nil) {
        self.index = index
        self.name = name
        self.fingerprint = fingerprint
    }
}

public struct WorkPictureMatchResult: Equatable, Sendable {
    public var candidate: WorkPictureCandidate
    public var status: WorkPictureMatchStatus
}

public enum WorkPictureMatcher {
    public static func isGenericPictureName(_ name: String) -> Bool {
        guard name.hasPrefix("Picture ") else { return false }
        let suffix = name.dropFirst("Picture ".count)
        return !suffix.isEmpty && suffix.allSatisfy(\.isASCII) && suffix.allSatisfy(\.isNumber)
    }

    private static func pickNearest(_ matches: [WorkPictureCandidate], to targetIndex: Int) -> WorkPictureCandidate? {
        var best: WorkPictureCandidate?
        var bestDist = Int.max
        for candidate in matches {
            let dist = abs(candidate.index - targetIndex)
            if dist < bestDist || (dist == bestDist && best != nil && candidate.index < best!.index) {
                best = candidate
                bestDist = dist
            }
        }
        return best
    }

    /// Mirrors `matchPictureNote` in cat-cafe `picture-match.ts` (`95844d47`):
    /// 1. Exact fingerprint match (nearest `index` if duplicates exist) -> `.here`
    /// 2. Non-generic `name` match (nearest `index`) -> `.changed` if `otherVersion`, else `.here`
    /// 3. Generic `Picture N` match by exact `index` -> `.changed` if `otherVersion`, else `.here`
    /// 4. Otherwise `nil`.
    public static func match(
        pictureIndex: Int,
        pictureName: String,
        fingerprint: String?,
        otherVersion: Bool,
        candidates: [WorkPictureCandidate]
    ) -> WorkPictureMatchResult? {
        if let fp = fingerprint, !fp.isEmpty {
            let byFp = candidates.filter { $0.fingerprint == fp }
            if let best = pickNearest(byFp, to: pictureIndex) {
                return WorkPictureMatchResult(candidate: best, status: .here)
            }
        }

        let generic = isGenericPictureName(pictureName)
        if !pictureName.isEmpty && !generic {
            let byName = candidates.filter { $0.name == pictureName }
            if let best = pickNearest(byName, to: pictureIndex) {
                return WorkPictureMatchResult(candidate: best, status: otherVersion ? .changed : .here)
            }
            return nil
        }

        if generic {
            if let byIndex = candidates.first(where: { $0.index == pictureIndex }) {
                return WorkPictureMatchResult(candidate: byIndex, status: otherVersion ? .changed : .here)
            }
        }
        return nil
    }
}

// MARK: - RDP Stroke Thinning (Matches cat-cafe html-work-picture-script.ts)

public enum WorkPictureInk {
    public static let maxStrokes = 40
    public static let maxTotalPoints = 600

    private static func perpDistance(_ p: [Double], _ a: [Double], _ b: [Double]) -> Double {
        let dx = b[0] - a[0]
        let dy = b[1] - a[1]
        let len = hypot(dx, dy)
        if len == 0 { return hypot(p[0] - a[0], p[1] - a[1]) }
        return abs(dx * (a[1] - p[1]) - (a[0] - p[0]) * dy) / len
    }

    /// Simplifies one raw stroke in snapshot pixel coordinates via Ramer-Douglas-Peucker.
    public static func thinStroke(_ trail: [[Double]], tolerance: Double = 2.0, maxPoints: Int = 150) -> [[Double]] {
        let pts = trail.compactMap { pt -> [Double]? in
            guard pt.count >= 2, pt[0].isFinite, pt[1].isFinite else { return nil }
            return [max(0, pt[0].rounded()), max(0, pt[1].rounded())]
        }
        guard pts.count >= 2 else { return pts }

        func rdp(_ from: Int, _ to: Int, _ tol: Double) -> [[Double]] {
            var far = 0.0
            var at = from
            if to > from + 1 {
                for i in (from + 1)..<to {
                    let d = perpDistance(pts[i], pts[from], pts[to])
                    if d > far {
                        far = d
                        at = i
                    }
                }
            }
            if far <= tol { return [pts[from]] }
            return rdp(from, at, tol) + rdp(at, to, tol)
        }

        var tol = max(0.5, tolerance)
        var kept = rdp(0, pts.count - 1, tol) + [pts[pts.count - 1]]
        while kept.count > maxPoints && tol < 128 {
            tol *= 2
            kept = rdp(0, pts.count - 1, tol) + [pts[pts.count - 1]]
        }
        return kept
    }

    /// Combines up to `maxStrokes` thinned strokes into one canonical `WorkPictureRegion`
    /// clamped within `[0, width] x [0, height]` and bounded to `maxTotalPoints`.
    public static func region(strokes rawStrokes: [[[Double]]], width: Double, height: Double) -> WorkPictureRegion? {
        let limited = Array(rawStrokes.prefix(maxStrokes))
        guard !limited.isEmpty, width > 0, height > 0 else { return nil }
        let perStrokeCap = max(4, min(150, maxTotalPoints / max(1, limited.count)))
        var thinned: [[[Double]]] = []
        var totalPts = 0
        for raw in limited {
            let remaining = maxTotalPoints - totalPts
            if remaining < 2 { break }
            let s = thinStroke(raw, tolerance: max(1.5, max(width, height) / 400), maxPoints: min(perStrokeCap, remaining))
            if s.count >= 2 {
                let clamped = s.map { [min(width, max(0, $0[0])), min(height, max(0, $0[1]))] }
                thinned.append(clamped)
                totalPts += clamped.count
            }
        }
        guard !thinned.isEmpty else { return nil }
        let flat = thinned.flatMap { $0 }
        let least = max(1.0, max(width, height) / 50.0)
        func span(_ vals: [Double], _ most: Double) -> (at: Double, size: Double) {
            let lo = vals.min() ?? 0
            let hi = vals.max() ?? lo
            let size = min(most, max(hi - lo, least))
            let at = max(0, min(most - size, (lo + hi - size) / 2))
            return (at, size)
        }
        let xs = span(flat.map { $0[0] }, width)
        let ys = span(flat.map { $0[1] }, height)
        return .imageRegion(x: xs.at, y: ys.at, width: xs.size, height: ys.size, ink: thinned)
    }
}

// MARK: - Note Recipient Routing (Mirrors Desktop HtmlWorkNotePaper.tsx `paperRecipient`)

public struct WorkNoteDestination: Equatable, Sendable {
    /// Routable cat ID to address, or `nil` for conversation default (never falls back to an unrelated cat).
    public var catId: String?
    /// Destination thread ID where the note or reply should be sent.
    public var threadId: String?

    public init(catId: String?, threadId: String?) {
        self.catId = catId
        self.threadId = threadId
    }
}

public enum WorkNoteRecipientResolver {
    /// Resolves where a note or reply goes by default, matching desktop `paperRecipient` (`HtmlWorkNotePaper.tsx`):
    /// 1. Editing a held `DraftNote` -> its saved `catId` (if still routable) and `targetThreadId` (else maker/here thread).
    /// 2. Existing annotation with `dispatch` -> `dispatch.catId` (if routable) and `dispatch.threadId` (unless gone).
    /// 3. Existing unsent annotation authored by a cat -> that cat (if routable) in `hereThreadId` when different from maker.
    /// 4. Otherwise -> gateway `workAuthor?.cat.id` (if routable; never falls back to work summary cat) and `workAuthor?.thread?.id ?? hereThreadId`.
    public static func resolve(
        editingDraft: DraftNote? = nil,
        activeAnnotation: WorkAnnotation? = nil,
        workAuthor: WorkAnnotationAuthor? = nil,
        hereThreadId: String?,
        routableCatIds: Set<String>,
        dispatchThreadGone: Bool = false
    ) -> WorkNoteDestination {
        func routable(_ raw: String?) -> String? {
            guard let id = raw?.trimmingCharacters(in: .whitespacesAndNewlines), !id.isEmpty else { return nil }
            return routableCatIds.contains(id) ? id : nil
        }
        func nonEmpty(_ raw: String?) -> String? {
            guard let id = raw?.trimmingCharacters(in: .whitespacesAndNewlines), !id.isEmpty else { return nil }
            return id
        }

        let authorThread = nonEmpty(workAuthor?.thread?.id)
        let here = nonEmpty(hereThreadId)
        let makerThread = authorThread ?? here
        let makerCat = routable(workAuthor?.cat.id)

        if let editing = editingDraft {
            return WorkNoteDestination(
                catId: routable(editing.catId),
                threadId: nonEmpty(editing.targetThreadId) ?? makerThread
            )
        }
        if let dispatch = activeAnnotation?.dispatch {
            let dispatchThread = (!dispatchThreadGone ? nonEmpty(dispatch.threadId) : nil) ?? here ?? authorThread
            return WorkNoteDestination(
                catId: routable(dispatch.catId),
                threadId: dispatchThread
            )
        }
        if let active = activeAnnotation, active.authorKind == .cat,
           let noteCat = routable(active.authorCatId),
           noteCat != makerCat {
            return WorkNoteDestination(
                catId: noteCat,
                threadId: here ?? authorThread
            )
        }
        return WorkNoteDestination(catId: makerCat, threadId: makerThread)
    }
}

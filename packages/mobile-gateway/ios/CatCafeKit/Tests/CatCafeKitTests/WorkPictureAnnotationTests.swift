import Foundation
import os
import XCTest
@testable import CatCafeKit

private final class WorkPictureStubProtocol: URLProtocol, @unchecked Sendable {
    struct Recorded: Sendable {
        var method: String
        var path: String
        var query: String?
        var body: Data
    }

    private struct State {
        var responses: [(status: Int, body: Data, headers: [String: String])] = []
        var recorded: [Recorded] = []
    }

    private static let state = OSAllocatedUnfairLock(initialState: State())

    static func reset() { state.withLock { $0 = State() } }

    static func enqueue(status: Int, json: String, headers: [String: String] = ["Content-Type": "application/json"]) {
        state.withLock { $0.responses.append((status, Data(json.utf8), headers)) }
    }

    static var recorded: [Recorded] { state.withLock { $0.recorded } }

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

    override func startLoading() {
        let body: Data
        if let direct = request.httpBody {
            body = direct
        } else if let stream = request.httpBodyStream {
            stream.open()
            defer { stream.close() }
            var buf = Data()
            var chunk = [UInt8](repeating: 0, count: 4096)
            while stream.hasBytesAvailable {
                let n = stream.read(&chunk, maxLength: chunk.count)
                if n <= 0 { break }
                buf.append(chunk, count: n)
            }
            body = buf
        } else {
            body = Data()
        }
        let rec = Recorded(
            method: request.httpMethod ?? "GET",
            path: request.url?.path ?? "",
            query: request.url.flatMap { URLComponents(url: $0, resolvingAgainstBaseURL: false)?.query },
            body: body
        )
        let next = Self.state.withLock { s -> (Int, Data, [String: String])? in
            s.recorded.append(rec)
            return s.responses.isEmpty ? nil : s.responses.removeFirst()
        }
        guard let (status, data, headers) = next, let url = request.url,
              let response = HTTPURLResponse(url: url, statusCode: status, httpVersion: "HTTP/1.1", headerFields: headers) else {
            client?.urlProtocol(self, didFailWithError: URLError(.badServerResponse))
            return
        }
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: data)
        client?.urlProtocolDidFinishLoading(self)
    }

    override func stopLoading() {}
}

final class WorkPictureAnnotationTests: XCTestCase {
    private let endpoint = GatewayEndpoint(host: nil, ip: "127.0.0.1", port: 8749, fingerprint: String(repeating: "cd", count: 32))
    private let workRef = "work:" + String(repeating: "dd44", count: 16)

    override func tearDown() {
        WorkPictureStubProtocol.reset()
        super.tearDown()
    }

    private func makeClient() -> GatewayClient {
        GatewayClient(endpoint: endpoint, deviceKey: "mgk_pic_test", protocolClasses: [WorkPictureStubProtocol.self])
    }

    // MARK: - Models & Wire Decoding

    func testWorkAnnotationPictureRepliesDispatchAndAuthorRoundTrip() throws {
        let json = """
        {
          "reviewId": "rev_pic_1",
          "revision": 4,
          "authorCatId": "opus56",
          "author": {
            "cat": { "id": "opus56", "name": "宪宪", "model": "Opus 5.6", "avatarUrl": "/v1/avatars/opus56" },
            "thread": { "id": "thread_work_1", "title": "Design Draft" }
          },
          "annotations": [
            {
              "id": "ann_box",
              "index": 1,
              "body": "Tighten card padding",
              "quote": "Noted picture \\"Diagram\\" in this document.",
              "ownerRevision": 2,
              "authorName": "Me",
              "authorKind": "human",
              "createdAt": 1798500001000,
              "resolved": false,
              "picture": {
                "name": "Diagram",
                "index": 0,
                "tag": "svg",
                "fingerprint": "svg_deadbeef",
                "snapshotId": "snap_1",
                "snapshotSrc": "/v1/media?u=%2Fapi%2Fcontent-reviews%2Frev_pic_1%2Fsnapshots%2Fsnap_1",
                "width": 960,
                "height": 420,
                "region": { "kind": "image-region", "x": 40, "y": 30, "width": 180, "height": 90 }
              },
              "replies": [
                {
                  "id": "rep_1",
                  "body": "Updated in version 3.",
                  "authorName": "宪宪",
                  "authorKind": "cat",
                  "authorCatId": "opus56",
                  "createdAt": 1798500005000,
                  "dispatch": {
                    "state": "sent",
                    "catId": "opus56",
                    "threadId": "thread_work_1",
                    "messageId": "msg_reply_1",
                    "at": 1798500005100
                  }
                }
              ],
              "dispatch": {
                "state": "sent",
                "catId": "opus56",
                "threadId": "thread_work_1",
                "messageId": "msg_note_1",
                "at": 1798500002000
              }
            },
            {
              "id": "ann_ink",
              "index": 2,
              "body": "Check this curve",
              "quote": "Noted picture \\"Chart\\" in this document.",
              "ownerRevision": 2,
              "authorName": "Me",
              "authorKind": "human",
              "createdAt": 1798500009000,
              "resolved": true,
              "picture": {
                "name": "Chart",
                "index": 1,
                "tag": "canvas",
                "snapshotId": "snap_2",
                "snapshotSrc": "/v1/media?u=snap_2",
                "width": 600,
                "height": 300,
                "region": {
                  "kind": "image-region",
                  "x": 100,
                  "y": 50,
                  "width": 120,
                  "height": 80,
                  "ink": [[[100, 50], [160, 90], [220, 130]]]
                }
              }
            },
            {
              "id": "ann_point",
              "index": 3,
              "body": "Pin point",
              "quote": "Noted picture \\"Photo\\" in this document.",
              "ownerRevision": 2,
              "authorName": "Me",
              "authorKind": "human",
              "createdAt": 1798500010000,
              "resolved": false,
              "picture": {
                "name": "Photo",
                "index": 2,
                "tag": "img",
                "snapshotId": "snap_3",
                "snapshotSrc": "/v1/media?u=snap_3",
                "width": 400,
                "height": 300,
                "region": { "kind": "image-point", "x": 120, "y": 80 }
              }
            }
          ]
        }
        """

        let decoded = try JSONDecoder().decode(WorkAnnotationsResponse.self, from: Data(json.utf8))
        XCTAssertEqual(decoded.reviewId, "rev_pic_1")
        XCTAssertEqual(decoded.author?.cat.id, "opus56")
        XCTAssertEqual(decoded.author?.thread?.id, "thread_work_1")
        XCTAssertEqual(decoded.author?.thread?.title, "Design Draft")
        XCTAssertEqual(decoded.annotations.count, 3)

        let box = decoded.annotations[0]
        XCTAssertEqual(box.picture?.tag, .svg)
        XCTAssertEqual(box.picture?.fingerprint, "svg_deadbeef")
        XCTAssertEqual(box.picture?.region, .imageRegion(x: 40, y: 30, width: 180, height: 90, ink: nil))
        XCTAssertEqual(box.replies.count, 1)
        XCTAssertEqual(box.replies[0].authorKind, .cat)
        XCTAssertEqual(box.replies[0].authorCatId, "opus56")
        XCTAssertEqual(box.dispatch?.state, .sent)
        XCTAssertEqual(box.dispatch?.messageId, "msg_note_1")

        let ink = decoded.annotations[1]
        XCTAssertEqual(ink.picture?.region?.inkStrokes, [[[100, 50], [160, 90], [220, 130]]])
        XCTAssertTrue(ink.resolved)

        let pt = decoded.annotations[2]
        XCTAssertEqual(pt.picture?.region, .imagePoint(x: 120, y: 80))

        // Re-encoding preserves region discriminator (`image-region` / `image-point`) cleanly.
        let reencoded = try JSONEncoder().encode(decoded)
        let roundTripped = try JSONDecoder().decode(WorkAnnotationsResponse.self, from: reencoded)
        XCTAssertEqual(roundTripped, decoded)
    }

    func testMessageNotesAndBackwardCompatibilityWhenNotesOmitted() throws {
        let withNotesJSON = """
        {
          "id": "msg_1",
          "conversationId": "thread_demo_main",
          "author": { "kind": "user", "name": "Me" },
          "text": "",
          "at": 1798500020000,
          "notesOnly": true,
          "notes": [
            {
              "reviewId": "rev_1",
              "annotationId": "ann_1",
              "annotationNumber": 2,
              "contentRef": "\(workRef)",
              "ownerRevision": 3,
              "title": "Design Draft",
              "quote": "Noted picture \\"Architecture Diagram\\" in this document.",
              "comment": "Make the arrow thicker",
              "picture": {
                "name": "Architecture Diagram",
                "index": 0,
                "snapshotId": "snap_1",
                "snapshotSrc": "/v1/media?u=snap_1",
                "width": 640,
                "height": 320,
                "region": { "kind": "image-region", "x": 10, "y": 20, "width": 100, "height": 60 }
              }
            }
          ]
        }
        """
        let msg = try JSONDecoder().decode(Message.self, from: Data(withNotesJSON.utf8))
        XCTAssertTrue(msg.notesOnly)
        XCTAssertEqual(msg.notes.count, 1)
        XCTAssertEqual(msg.notes[0].annotationNumber, 2)
        XCTAssertEqual(msg.notes[0].picture?.name, "Architecture Diagram")

        let legacyJSON = """
        {
          "id": "msg_legacy",
          "conversationId": "thread_demo_main",
          "author": { "kind": "user", "name": "Me" },
          "text": "Plain text message",
          "at": 1798500021000
        }
        """
        let legacy = try JSONDecoder().decode(Message.self, from: Data(legacyJSON.utf8))
        XCTAssertFalse(legacy.notesOnly)
        XCTAssertTrue(legacy.notes.isEmpty)
    }

    // MARK: - Cross-Version Picture Matcher (picture-match.ts parity)

    func testWorkPictureMatcherMirrorsWebPriorityRules() {
        let candidates = [
            WorkPictureCandidate(index: 0, name: "Architecture Diagram", fingerprint: "fp_arch"),
            WorkPictureCandidate(index: 1, name: "Feature Preview", fingerprint: "fp_preview_v2"),
            WorkPictureCandidate(index: 2, name: "Duplicate Card", fingerprint: "fp_dup"),
            WorkPictureCandidate(index: 5, name: "Duplicate Card", fingerprint: "fp_dup"),
            WorkPictureCandidate(index: 6, name: "Picture 5", fingerprint: "fp_unnamed_v2"),
        ]

        // 1. Exact fingerprint match across versions -> .here even when index shifted.
        let byFp = WorkPictureMatcher.match(
            pictureIndex: 3,
            pictureName: "Renamed Diagram",
            fingerprint: "fp_arch",
            otherVersion: true,
            candidates: candidates
        )
        XCTAssertEqual(byFp?.candidate.index, 0)
        XCTAssertEqual(byFp?.status, .here)

        // 2. Duplicate fingerprints pick nearest index (5 is closer to 4 than 2).
        let nearestDup = WorkPictureMatcher.match(
            pictureIndex: 4,
            pictureName: "Duplicate Card",
            fingerprint: "fp_dup",
            otherVersion: false,
            candidates: candidates
        )
        XCTAssertEqual(nearestDup?.candidate.index, 5)
        XCTAssertEqual(nearestDup?.status, .here)

        // 3. Non-generic name match when fingerprint changed across versions -> .changed.
        let changed = WorkPictureMatcher.match(
            pictureIndex: 1,
            pictureName: "Feature Preview",
            fingerprint: "fp_preview_v1",
            otherVersion: true,
            candidates: candidates
        )
        XCTAssertEqual(changed?.candidate.index, 1)
        XCTAssertEqual(changed?.status, .changed)

        // Same version with non-generic name match -> .here.
        let sameRev = WorkPictureMatcher.match(
            pictureIndex: 1,
            pictureName: "Feature Preview",
            fingerprint: "fp_preview_v1",
            otherVersion: false,
            candidates: candidates
        )
        XCTAssertEqual(sameRev?.status, .here)

        // 4. Generic "Picture N" matches ONLY by exact index.
        XCTAssertTrue(WorkPictureMatcher.isGenericPictureName("Picture 5"))
        XCTAssertFalse(WorkPictureMatcher.isGenericPictureName("Picture 5a"))
        let genericHit = WorkPictureMatcher.match(
            pictureIndex: 6,
            pictureName: "Picture 5",
            fingerprint: "fp_unnamed_v1",
            otherVersion: true,
            candidates: candidates
        )
        XCTAssertEqual(genericHit?.candidate.index, 6)
        XCTAssertEqual(genericHit?.status, .changed)

        let genericMiss = WorkPictureMatcher.match(
            pictureIndex: 4,
            pictureName: "Picture 5",
            fingerprint: "fp_unnamed_v1",
            otherVersion: true,
            candidates: candidates
        )
        XCTAssertNil(genericMiss)

        // 5. Missing non-generic name -> nil.
        let missing = WorkPictureMatcher.match(
            pictureIndex: 0,
            pictureName: "Deleted Hero",
            fingerprint: "fp_gone",
            otherVersion: true,
            candidates: candidates
        )
        XCTAssertNil(missing)
    }

    // MARK: - Recipient Routing (HtmlWorkNotePaper.tsx paperRecipient parity)

    func testWorkNoteRecipientResolverMirrorsDesktopRules() {
        let routable: Set<String> = ["opus56", "gemini-neon", "codex63-astra"]
        let maker = WorkAnnotationAuthor(
            cat: CatRef(id: "opus56", name: "宪宪"),
            thread: .init(id: "thread_maker", title: "Maker Thread")
        )

        // 1. Default new note uses gateway `author` cat + thread.
        XCTAssertEqual(
            WorkNoteRecipientResolver.resolve(workAuthor: maker, hereThreadId: "thread_here", routableCatIds: routable),
            WorkNoteDestination(catId: "opus56", threadId: "thread_maker")
        )

        // 2. Missing gateway `author` -> nil catId (Conversation default), never invents another cat.
        XCTAssertEqual(
            WorkNoteRecipientResolver.resolve(workAuthor: nil, hereThreadId: "thread_here", routableCatIds: routable),
            WorkNoteDestination(catId: nil, threadId: "thread_here")
        )

        // 3. Author cat not in `mentionCats` -> nil catId (Conversation default), still keeps author thread.
        let unroutableMaker = WorkAnnotationAuthor(
            cat: CatRef(id: "retired-cat", name: "Retired"),
            thread: .init(id: "thread_maker", title: "Maker Thread")
        )
        XCTAssertEqual(
            WorkNoteRecipientResolver.resolve(workAuthor: unroutableMaker, hereThreadId: "thread_here", routableCatIds: routable),
            WorkNoteDestination(catId: nil, threadId: "thread_maker")
        )

        // 4. Dispatched existing annotation -> replies go back to dispatch.catId + dispatch.threadId.
        let dispatchedAnn = WorkAnnotation(
            id: "ann_sent", index: 1, body: "Fix spacing", quote: "q", ownerRevision: 1,
            authorName: "Me", authorKind: .human, createdAt: 1, resolved: false,
            dispatch: WorkAnnotationDispatch(state: .sent, catId: "gemini-neon", threadId: "thread_dispatch", messageId: "m1", at: 2)
        )
        XCTAssertEqual(
            WorkNoteRecipientResolver.resolve(activeAnnotation: dispatchedAnn, workAuthor: maker, hereThreadId: "thread_here", routableCatIds: routable),
            WorkNoteDestination(catId: "gemini-neon", threadId: "thread_dispatch")
        )

        // 5. Unsent cat-authored annotation -> replies go back to that cat in `hereThreadId`.
        let catAnn = WorkAnnotation(
            id: "ann_cat", index: 2, body: "I noticed a typo", quote: "q", ownerRevision: 1,
            authorName: "Astra", authorKind: .cat, authorCatId: "codex63-astra", createdAt: 3, resolved: false
        )
        XCTAssertEqual(
            WorkNoteRecipientResolver.resolve(activeAnnotation: catAnn, workAuthor: maker, hereThreadId: "thread_here", routableCatIds: routable),
            WorkNoteDestination(catId: "codex63-astra", threadId: "thread_here")
        )

        // 6. Unsent cat-authored annotation by the maker himself -> stays with maker's thread.
        let makerCatAnn = WorkAnnotation(
            id: "ann_maker_cat", index: 3, body: "Self check", quote: "q", ownerRevision: 1,
            authorName: "宪宪", authorKind: .cat, authorCatId: "opus56", createdAt: 4, resolved: false
        )
        XCTAssertEqual(
            WorkNoteRecipientResolver.resolve(activeAnnotation: makerCatAnn, workAuthor: maker, hereThreadId: "thread_here", routableCatIds: routable),
            WorkNoteDestination(catId: "opus56", threadId: "thread_maker")
        )

        // 7. Editing a held reply chip preserves its chosen catId + targetThreadId.
        let heldReply = DraftNote(
            reviewId: "rev_1", annotationId: "ann_sent", replyId: "rep_1", index: 1,
            contentRef: workRef, ownerRevision: 1, workTitle: "W", quote: "q", body: "Retry reply",
            catId: "gemini-neon", catName: "奶盖", targetThreadId: "thread_dispatch"
        )
        XCTAssertEqual(
            WorkNoteRecipientResolver.resolve(editingDraft: heldReply, activeAnnotation: dispatchedAnn, workAuthor: maker, hereThreadId: "thread_here", routableCatIds: routable),
            WorkNoteDestination(catId: "gemini-neon", threadId: "thread_dispatch")
        )
    }

    // MARK: - RDP Ink Thinning & Bounds

    func testWorkPictureInkThinsClampsAndCapsStrokes() {
        // Collinear points collapse to start + end.
        let line: [[Double]] = (0...30).map { [Double($0 * 10), 50.0] }
        let thinned = WorkPictureInk.thinStroke(line, tolerance: 2.0)
        XCTAssertEqual(thinned.count, 2)
        XCTAssertEqual(thinned.first, [0, 50])
        XCTAssertEqual(thinned.last, [300, 50])

        // Region clamps out-of-bounds points and caps strokes at 40 & total points at 600.
        var manyStrokes: [[[Double]]] = []
        for s in 0..<50 {
            var stroke: [[Double]] = []
            for i in 0..<25 {
                let x = Double(i * 20 - 30)
                let jitter = (i % 2 == 0) ? 0 : 12
                let y = Double(s * 5 + jitter)
                stroke.append([x, y])
            }
            manyStrokes.append(stroke)
        }
        guard let region = WorkPictureInk.region(strokes: manyStrokes, width: 400, height: 200),
              case .imageRegion(let x, let y, let w, let h, let ink) = region,
              let keptStrokes = ink else {
            return XCTFail("expected imageRegion with ink")
        }
        XCTAssertLessThanOrEqual(keptStrokes.count, WorkPictureInk.maxStrokes)
        let totalPts = keptStrokes.reduce(0) { $0 + $1.count }
        XCTAssertLessThanOrEqual(totalPts, WorkPictureInk.maxTotalPoints)
        XCTAssertGreaterThanOrEqual(x, 0)
        XCTAssertGreaterThanOrEqual(y, 0)
        XCTAssertLessThanOrEqual(x + w, 400.01)
        XCTAssertLessThanOrEqual(y + h, 200.01)
        for pt in keptStrokes.flatMap({ $0 }) {
            XCTAssertGreaterThanOrEqual(pt[0], 0)
            XCTAssertLessThanOrEqual(pt[0], 400)
            XCTAssertGreaterThanOrEqual(pt[1], 0)
            XCTAssertLessThanOrEqual(pt[1], 200)
        }
    }

    // MARK: - ComposerDraft & UnsentCopies Persistence for Held Notes

    func testComposerDraftAndUnsentCopiesPersistAndMergeHeldNotes() throws {
        let note1 = DraftNote(
            reviewId: "rev_1",
            annotationId: "ann_1",
            index: 1,
            contentRef: workRef,
            ownerRevision: 1,
            workTitle: "Picture Draft",
            quote: "Noted picture \"Diagram\"",
            body: "Align boxes",
            catId: "opus56",
            catName: "宪宪",
            picture: MessageNotePicture(
                name: "Diagram",
                index: 0,
                snapshotId: "snap_1",
                snapshotSrc: "/v1/media?u=snap_1",
                width: 320,
                height: 160,
                region: .imageRegion(x: 10, y: 10, width: 80, height: 50, ink: nil)
            )
        )
        let note2 = DraftNote(
            reviewId: "rev_1",
            annotationId: "ann_2",
            index: 2,
            contentRef: workRef,
            ownerRevision: 1,
            workTitle: "Picture Draft",
            quote: "Paragraph excerpt",
            body: "Shorten this sentence",
            catId: "gemini-neon",
            catName: "奶盖"
        )

        var draft = ComposerDraft()
        XCTAssertNil(draft.buffer)
        draft.upsertNote(note1)
        XCTAssertNotNil(draft.buffer, "a held note alone must persist to disk")
        XCTAssertEqual(draft.notes.count, 1)

        // Updating an existing held note replaces in place by id.
        var edited = note1
        edited.body = "Align boxes and labels"
        draft.upsertNote(edited)
        XCTAssertEqual(draft.notes.count, 1)
        XCTAssertEqual(draft.notes[0].body, "Align boxes and labels")

        // Round-trip through PendingDraft JSON (simulating app relaunch).
        let data = try JSONEncoder().encode(draft.buffer)
        let decoded = try JSONDecoder().decode(PendingDraft.self, from: data)
        var restored = ComposerDraft(restoring: decoded)
        XCTAssertEqual(restored.notes, [edited])

        // Removing note clears buffer when text & quote are empty.
        restored.removeNote(id: edited.id)
        XCTAssertNil(restored.buffer)

        // UnsentCopies.reread() merges unreadable-then-readable disk notes with screen notes.
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent("notes-unsent-\(UUID().uuidString)", isDirectory: true)
        defer { try? FileManager.default.removeItem(at: folder) }
        let disk = DiskStore(directory: folder)
        let key = LocalKeys.pendingDraft("thread_notes")
        disk.write(PendingDraft(text: "", notes: [note1]), key: key)
        let fileURL = folder.appendingPathComponent(key)
        try FileManager.default.setAttributes([.posixPermissions: 0o000], ofItemAtPath: fileURL.path)
        defer { try? FileManager.default.setAttributes([.posixPermissions: 0o755], ofItemAtPath: fileURL.path) }

        var copies = UnsentCopies<String>(disk: disk, conversationId: "thread_notes")
        XCTAssertEqual(copies.unreadable, [.draft])
        XCTAssertFalse(copies.saveDraft(PendingDraft(text: "", notes: [note2])))

        try FileManager.default.setAttributes([.posixPermissions: 0o755], ofItemAtPath: fileURL.path)
        _ = copies.reread()
        XCTAssertEqual(copies.screenDraft?.notes?.map(\.annotationId), ["ann_1", "ann_2"])
        XCTAssertTrue(copies.retry())
        XCTAssertEqual(disk.read(PendingDraft.self, key: key)?.notes?.map(\.annotationId), ["ann_1", "ann_2"])
    }

    // MARK: - GatewayClient Endpoints & SendLimits

    func testGatewayClientPictureAnnotationReplyResolveAndNotesSend() async throws {
        let client = makeClient()

        WorkPictureStubProtocol.enqueue(status: 201, json: """
        {
          "reviewId": "rev_pic",
          "revision": 1,
          "annotation": {
            "id": "ann_new",
            "index": 1,
            "body": "Circle this",
            "quote": "Noted picture \\"Diagram\\" in this document.",
            "ownerRevision": 1,
            "authorName": "Me",
            "authorKind": "human",
            "createdAt": 1798500100000,
            "resolved": false,
            "picture": {
              "name": "Diagram",
              "index": 0,
              "tag": "svg",
              "fingerprint": "fp_1",
              "snapshotId": "snap_new",
              "snapshotSrc": "/v1/media?u=snap_new",
              "width": 320,
              "height": 160,
              "region": { "kind": "image-region", "x": 10, "y": 20, "width": 80, "height": 40 }
            }
          },
          "annotations": []
        }
        """)
        let created = try await client.createWorkPictureAnnotation(
            workRef,
            revision: 1,
            threadId: "thread_demo_main",
            picture: CreateWorkPicturePayload(
                name: "Diagram",
                index: 0,
                tag: .svg,
                fingerprint: "fp_1",
                snapshotData: "iVBORw0KGgo=",
                region: .imageRegion(x: 10, y: 20, width: 80, height: 40, ink: nil)
            ),
            body: "Circle this",
            operationId: "op_pic_1"
        )
        XCTAssertEqual(created.reviewId, "rev_pic")
        XCTAssertEqual(created.annotation?.picture?.snapshotId, "snap_new")

        WorkPictureStubProtocol.enqueue(status: 201, json: """
        {
          "reviewId": "rev_pic",
          "revision": 2,
          "reply": {
            "id": "rep_new",
            "body": "Follow up",
            "authorName": "Me",
            "authorKind": "human",
            "createdAt": 1798500105000
          },
          "annotations": []
        }
        """)
        let replied = try await client.replyWorkAnnotation(
            workRef,
            annotationId: "ann_new",
            body: "Follow up",
            reviewId: "rev_pic",
            revision: 1,
            operationId: "op_rep_1"
        )
        XCTAssertEqual(replied.reply?.id, "rep_new")

        WorkPictureStubProtocol.enqueue(status: 200, json: """
        {
          "reviewId": "rev_pic",
          "revision": 3,
          "annotations": []
        }
        """)
        let resolved = try await client.setWorkAnnotationState(
            workRef,
            annotationId: "ann_new",
            resolved: true,
            reviewId: "rev_pic",
            revision: 1,
            operationId: "op_res_1"
        )
        XCTAssertEqual(resolved.revision, 3)

        WorkPictureStubProtocol.enqueue(status: 201, json: """
        {
          "clientId": "cid_notes_1",
          "messageId": "msg_notes_1",
          "status": "accepted"
        }
        """)
        let outgoingNote = OutgoingNote(reviewId: "rev_pic", annotationId: "ann_new", body: "Edited body", catId: "opus56")
        let sentMsg = try await client.send(
            "thread_demo_main",
            clientId: "cid_notes_1",
            text: "",
            notes: [outgoingNote],
            mentions: ["opus56"]
        )
        XCTAssertEqual(sentMsg.messageId, "msg_notes_1")
        XCTAssertEqual(sentMsg.status, .accepted)

        let calls = WorkPictureStubProtocol.recorded
        XCTAssertEqual(calls.count, 4)
        XCTAssertEqual(calls[0].method, "POST")
        XCTAssertEqual(calls[0].path, "/v1/works/\(workRef)/annotations")
        XCTAssertEqual(calls[1].method, "POST")
        XCTAssertEqual(calls[1].path, "/v1/works/\(workRef)/annotations/ann_new/replies")
        XCTAssertEqual(calls[2].method, "PATCH")
        XCTAssertEqual(calls[2].path, "/v1/works/\(workRef)/annotations/ann_new")
        let patchJSON = try JSONSerialization.jsonObject(with: calls[2].body) as? [String: Any]
        XCTAssertEqual(patchJSON?["state"] as? String, "resolved")

        let sendJSON = try JSONSerialization.jsonObject(with: calls[3].body) as? [String: Any]
        XCTAssertEqual(sendJSON?["mentions"] as? [String], ["opus56"])
        XCTAssertNil(sendJSON?["expectTo"])
        let wireNotes = sendJSON?["notes"] as? [[String: Any]]
        XCTAssertEqual(wireNotes?.count, 1)
        XCTAssertEqual(wireNotes?.first?["annotationId"] as? String, "ann_new")
        XCTAssertEqual(wireNotes?.first?["body"] as? String, "Edited body")
        XCTAssertEqual(wireNotes?.first?["catId"] as? String, "opus56")

        XCTAssertFalse(SendLimits.exceedsRequestBodyLimit(text: "", images: [], files: [], notes: [outgoingNote]))
        XCTAssertNotNil(SendLimits.encodedRequestBodyBytes(text: "", notes: [outgoingNote]))
    }

    // MARK: - Bundled JS Resource & Copy Keys

    func testWorkPictureBridgeResourceAndShellCopyKeysPresent() {
        XCTAssertTrue(WorkPictureBridge.listenerRecorderScript.contains("__catcafeInteractiveTargets"))
        XCTAssertFalse(WorkPictureBridge.bridgeScript.isEmpty)
        XCTAssertTrue(WorkPictureBridge.bridgeScript.contains("95844d47"))
        XCTAssertTrue(WorkPictureBridge.bridgeScript.contains("__catcafeInspectPictures"))
        XCTAssertTrue(WorkPictureBridge.bridgeScript.contains("__catcafeRenderPictureRings"))
        XCTAssertTrue(WorkPictureBridge.bridgeScript.contains("__catcafeCapturePicture"))
        XCTAssertTrue(WorkPictureBridge.bridgeScript.contains("__catcafeMatchPictureNote"))

        let store = ShellCopyStore()
        for key in [
            "workNotePaperCopy.note",
            "workNotePaperCopy.stage",
            "workNotePaperCopy.send",
            "workNotePaperCopy.sendPlaces",
            "workNotePaperCopy.place",
            "htmlWorkPictureCopy.select",
            "htmlWorkPictureCopy.brush",
            "htmlWorkPictureCopy.pictureChanged",
            "htmlWorkPictureCopy.captureFailed",
            "noteDestinationCopy.to",
            "noteDestinationCopy.inThread",
            "artifactReviewCopy.canvas.undo",
        ] {
            XCTAssertTrue(store.hasKey(key), "Missing bundled shell copy key: \(key)")
        }
        for mobileKey in [
            "mobile.picture.touchHint",
            "mobile.picture.writeSpot",
            "mobile.picture.writeWhole",
            "mobile.picture.quoteToChat",
            "mobile.picture.allComments",
            "mobile.picture.openVersion",
        ] {
            XCTAssertTrue(MobileOnlyCopy.hasKey(mobileKey), "Missing mobile copy key: \(mobileKey)")
        }
    }

    // MARK: - Deterministic Reveal Layout Above Paper & Keyboard

    func testRevealLayoutUnzoomedAndZoomedWithKeyboardKeepsCircleStrictlyVisible() {
        // iPhone 17 Pro canvas container shrunk by keyboard: 402x374, paperOverlap (paperHeight - bottomChatBar) = 163.
        // Exposed strip above paper = 374 - 163 = 211pt ([10, 201]).
        let containerW = 402.0
        let containerH = 374.0
        let occlusion = 163.0
        let snapW = 1200.0
        let snapH = 800.0

        // Unzoomed 1200x800 fitted into 382w -> 382x254.67; zoomed 2x -> 764x509.33.
        for scale in [1.0, 2.0] {
            let contentW = 382.0 * scale
            let contentH = (382.0 * 800.0 / 1200.0) * scale

            let spots: [(label: String, region: WorkPictureRegion)] = [
                ("top", .imageRegion(x: 120, y: 20, width: 320, height: 120, ink: nil)),
                ("middle", .imageRegion(x: 340, y: 310, width: 360, height: 150, ink: nil)),
                ("bottom", .imageRegion(x: 420, y: 640, width: 320, height: 130, ink: nil)),
            ]
            for spot in spots {
                let res = WorkPictureRevealLayout.compute(
                    containerWidth: containerW,
                    containerHeight: containerH,
                    scrollPadding: 10,
                    contentWidth: contentW,
                    contentHeight: contentH,
                    snapshotWidth: snapW,
                    snapshotHeight: snapH,
                    paperOcclusion: occlusion,
                    revealedRegion: spot.region,
                    shouldRevealWhole: false,
                    currentOffsetX: 0
                )
                guard let ty = res.targetOffsetY else {
                    return XCTFail("Expected targetOffsetY for \(spot.label) at \(scale)x")
                }
                let b = spot.region.boundingRect
                let sy = contentH / snapH
                let span = WorkPictureRevealResult.screenYRange(
                    contentMinY: b.y * sy,
                    contentMaxY: (b.y + b.height) * sy,
                    scrollPadding: 10,
                    offsetY: ty
                )
                XCTAssertGreaterThanOrEqual(span.minY, res.visibleTop - 0.5, "\(spot.label) @ \(scale)x top clipped above topBar: \(span)")
                XCTAssertLessThanOrEqual(span.maxY, res.visibleBottom + 0.5, "\(spot.label) @ \(scale)x bottom covered by paper: \(span)")
                XCTAssertLessThanOrEqual(span.maxY, containerH - occlusion, "\(spot.label) @ \(scale)x overlaps paper")
            }
        }
    }

    func testRevealLayoutAlignsTopEdgeWhenCircledRegionExceedsExposedStrip() {
        // Zoomed 2.5x on a 1200x800 photo -> contentH = 636.67; keyboard shrinks exposed strip to 191pt ([10, 201]).
        // A tall region of 420px (267pt at 2.5x) exceeds the 191pt visible height -> MUST align top edge to visibleTop (10pt),
        // NEVER push the top edge above the top bar to satisfy bottom visibility!
        let containerH = 374.0
        let occlusion = 163.0
        let contentH = (382.0 * 800.0 / 1200.0) * 2.5
        let tallRegion = WorkPictureRegion.imageRegion(x: 200, y: 240, width: 420, height: 420, ink: nil)

        let res = WorkPictureRevealLayout.compute(
            containerWidth: 402,
            containerHeight: containerH,
            scrollPadding: 10,
            contentWidth: 382 * 2.5,
            contentHeight: contentH,
            snapshotWidth: 1200,
            snapshotHeight: 800,
            paperOcclusion: occlusion,
            revealedRegion: tallRegion,
            shouldRevealWhole: false
        )
        guard let ty = res.targetOffsetY else { return XCTFail("Expected targetOffsetY") }
        let sy = contentH / 800.0
        let span = WorkPictureRevealResult.screenYRange(
            contentMinY: 240 * sy,
            contentMaxY: 660 * sy,
            scrollPadding: 10,
            offsetY: ty
        )
        XCTAssertEqual(span.minY, res.visibleTop, accuracy: 0.5, "Oversized circle must align its top edge to visibleTop")
    }

    func testRevealLayoutTallPaperCentersShortImageAndClosesCleanly() {
        // No keyboard, tall paper with version banner + replies (occlusion = 310pt on 674pt container -> exposed = 364pt).
        // Short 320x160 Architecture Diagram fitted to 382w -> contentH = 191pt (< 344pt visibleHeight).
        let res = WorkPictureRevealLayout.compute(
            containerWidth: 402,
            containerHeight: 674,
            scrollPadding: 10,
            contentWidth: 382,
            contentHeight: 191,
            snapshotWidth: 320,
            snapshotHeight: 160,
            paperOcclusion: 310,
            revealedRegion: .imageRegion(x: 20, y: 20, width: 120, height: 120, ink: nil),
            shouldRevealWhole: false
        )
        guard let ty = res.targetOffsetY else { return XCTFail("Expected targetOffsetY") }
        let imgSpan = WorkPictureRevealResult.screenYRange(
            contentMinY: 0,
            contentMaxY: 191,
            scrollPadding: 10,
            offsetY: ty
        )
        XCTAssertGreaterThanOrEqual(imgSpan.minY, res.visibleTop - 0.5)
        XCTAssertLessThanOrEqual(imgSpan.maxY, res.visibleBottom + 0.5)

        // When paper closes (occlusion = 0), vertical centering returns and clampedOffset brings scroll back cleanly.
        let closed = WorkPictureRevealLayout.compute(
            containerWidth: 402,
            containerHeight: 674,
            scrollPadding: 10,
            contentWidth: 382,
            contentHeight: 191,
            snapshotWidth: 320,
            snapshotHeight: 160,
            paperOcclusion: 0,
            revealedRegion: nil,
            shouldRevealWhole: false
        )
        XCTAssertNil(closed.targetOffsetY)
        XCTAssertEqual(closed.insets.top, (654 - 191) / 2, accuracy: 0.5)
        let clamped = WorkPictureRevealLayout.clampedOffset(
            x: 0,
            y: ty,
            insets: closed.insets,
            contentWidth: 382,
            contentHeight: 191,
            scrollWidth: 382,
            scrollHeight: 654
        )
        XCTAssertEqual(clamped.y, -closed.insets.top, accuracy: 0.5)
    }
}

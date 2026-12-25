import XCTest
@testable import CatCafeKit

/// The composer's words stay on this phone: what is kept on disk, and drafts older builds kept still open.
final class ComposerDraftTests: XCTestCase {
    private let quote = DraftQuote(messageId: "msg_1", text: "上一句里的一段", authorName: "宪宪", senderCatId: "opus")

    func testDraftsOlderBuildsKeptStillOpen() throws {
        // An edit the host had not saved yet, with the host text it was made over and a quote.
        let synced = #"{"text":"上次没存上的","revision":3,"savedText":"存上的","quote":{"messageId":"msg_1","text":"上一句里的一段"}}"#
        var draft = ComposerDraft(restoring: try JSONDecoder().decode(PendingDraft.self, from: Data(synced.utf8)))
        XCTAssertEqual(draft.text, "上次没存上的")
        XCTAssertEqual(draft.quote?.messageId, "msg_1")
        // Right after a send (the host text unknown), and the local draft from before the host draft (revision 0).
        for (old, words) in [(#"{"text":"下一句","revision":6}"#, "下一句"),
                             (#"{"text":"旧版本存的草稿","revision":0,"savedText":null}"#, "旧版本存的草稿")] {
            draft = ComposerDraft(restoring: try JSONDecoder().decode(PendingDraft.self, from: Data(old.utf8)))
            XCTAssertEqual(draft.text, words)
            XCTAssertNil(draft.quote)
        }
        XCTAssertEqual(ComposerDraft(restoring: nil), ComposerDraft())
    }

    func testWhatIsKeptOnDiskFollowsTheComposer() {
        var draft = ComposerDraft()
        XCTAssertNil(draft.buffer, "an empty composer keeps nothing")
        draft.edit("手机上打的")
        XCTAssertEqual(draft.buffer, PendingDraft(text: "手机上打的"))
        draft.setQuote(quote)
        XCTAssertEqual(draft.buffer, PendingDraft(text: "手机上打的", quote: quote))
        draft.edit("")
        XCTAssertEqual(draft.buffer, PendingDraft(text: "", quote: quote), "a quote alone is kept too")
        draft.setQuote(nil)
        XCTAssertNil(draft.buffer)
    }

    func testASendEmptiesTheComposer() {
        var draft = ComposerDraft(restoring: PendingDraft(text: "第一句", quote: quote))
        draft.sent()
        XCTAssertEqual(draft, ComposerDraft())
        XCTAssertNil(draft.buffer)
        draft.edit("第二句")
        XCTAssertEqual(draft.text, "第二句", "nothing of the sent words comes back")
    }
}

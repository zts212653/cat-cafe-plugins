import XCTest
@testable import CatCafeKit

final class SubagentsTests: XCTestCase {
    private func helpers(_ counts: String) throws -> ReplySubagents {
        try JSONDecoder().decode(ReplySubagents.self, from: Data(#"{\#(counts),"phases":[]}"#.utf8))
    }

    func testTheReplyInTheFixtureCarriesItsHelpers() throws {
        let detail = try JSONDecoder().decode(ConversationDetail.self, from: Fixtures.data("conversation.json"))
        XCTAssertNil(detail.messages[0].subagents, "it sent nobody off")
        let subagents = try XCTUnwrap(detail.messages[2].subagents)
        XCTAssertEqual(subagents.summary, [.total(2), .failed(1)], "one that came back needs no word of its own")
        let shown = subagents.phases[0].shown
        XCTAssertEqual(shown.map(\.title), ["查 A 队的对照", "翻 B 队的旧记录"])
        XCTAssertEqual(shown.map(\.opens), [true, true], "a report to read, a reason to read whole")
        XCTAssertEqual(subagents.helper(shown[1].key)?.reason, "示例：没找到那份记录")
        XCTAssertNil(subagents.helper("nobody"))
    }

    func testTheLineSaysWhatIsStillOpenAndOnlyThenThatAllCameBack() throws {
        let zero = #""running":0,"failed":0,"interrupted":0"#
        XCTAssertEqual(try helpers(#""total":3,"completed":3,\#(zero)"#).summary, [.total(3), .allFinished])
        XCTAssertEqual(try helpers(#""total":4,"completed":1,"running":1,"failed":1,"interrupted":1"#).summary,
                       [.total(4), .running(1), .failed(1), .interrupted(1)])
    }

    func testARunningHelperCountsFromItsStartWhateverWasLastHeard() throws {
        let running = #"{"key":"k","taskId":"t","status":"running","depth":0,"startedAt":1000,"durationMs":400,"reports":0}"#
        var helper = try JSONDecoder().decode(ReplySubagents.Helper.self, from: Data(running.utf8))
        XCTAssertEqual(helper.elapsed(at: 6000), 5000)
        XCTAssertEqual(helper.elapsed(at: 900), 0, "the phone's clock may be behind the Mac's")
        XCTAssertFalse(helper.opens)
        helper.status = .completed
        XCTAssertEqual(helper.elapsed(at: 6000), 400)
        helper.durationMs = nil
        XCTAssertNil(helper.elapsed(at: 6000))
    }

    func testAHelperSentOutAgainHasOnlyEarlierReportsUntilItReportsAnew() throws {
        let one = #"{"id":"1","at":1,"phase":"final_answer","content":"one","earlier":true}"#
        let two = #"{"id":"2","at":2,"phase":"final_answer","content":"two"}"#
        let again = try JSONDecoder().decode(SubagentReports.self, from: Data(#"{"reports":[\#(one)]}"#.utf8))
        XCTAssertNil(again.current, "the report of the round before is not this round's")
        XCTAssertEqual(again.earlier.map(\.content), ["one"])
        let back = try JSONDecoder().decode(SubagentReports.self, from: Data(#"{"reports":[\#(two),\#(one)]}"#.utf8))
        XCTAssertEqual([back.current?.content], ["two"])
        XCTAssertEqual(back.earlier.map(\.content), ["one"])
    }

    func testAReplyReadWhileItWasBeingWrittenSaysAHelperIsAtWork() throws {
        var reply = said("a", "lead")
        XCTAssertFalse(Timeline.helpersAtWork([reply]))
        reply.subagents = try helpers(#""total":2,"completed":1,"running":1,"failed":0,"interrupted":0"#)
        XCTAssertTrue(Timeline.helpersAtWork([said("q", nil), reply]))
        reply.subagents = try helpers(#""total":2,"completed":1,"running":0,"failed":0,"interrupted":1"#)
        XCTAssertFalse(Timeline.helpersAtWork([reply]))
    }

    func testAReplyIsNotLostOverHelpersThisBuildCannotRead() throws {
        let later = #"{"id":"m","conversationId":"c","author":{"kind":"cat","catId":"x"},"text":"好了","at":1,"subagents":{"total":"three"}}"#
        let message = try JSONDecoder().decode(Message.self, from: Data(later.utf8))
        XCTAssertEqual(message.text, "好了")
        XCTAssertNil(message.subagents)
    }

    // MARK: Whose words these are

    private func said(_ id: String, _ cat: String?) -> Message {
        Message(id: id, conversationId: "c", author: cat.map { Author(kind: .cat, catId: $0) } ?? .owner, text: id, at: 1)
    }

    func testTheLeadingCatIsNamedOnlyWhereOtherCatsAnswerInTheSameTurn() {
        let talk = [said("q1", nil), said("a1", "lead"), said("q2", nil), said("a2", "lead"), said("b2", "other"), said("q3", nil), said("a3", "lead")]
        XCTAssertEqual(Timeline.repliesAmongSeveralCats(talk), ["a2", "b2"])
        XCTAssertEqual(Timeline.repliesAmongSeveralCats(talk, live: ["other"]), ["a2", "b2", "a3"], "another cat's reply is arriving")
        XCTAssertEqual(Timeline.repliesAmongSeveralCats(talk, live: ["lead"]), ["a2", "b2"])
        XCTAssertEqual(Timeline.catsSinceOwner(talk), ["lead"])
        XCTAssertEqual(Timeline.catsSinceOwner([said("q", nil)]), [])
    }
}

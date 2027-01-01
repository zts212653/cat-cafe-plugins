import Foundation
import XCTest
@testable import CatCafeKit

/// A cat's answer he has not seen (cat-cafe 「答完就亮」) on a home star and in the mailbox. All data is made up.
final class HomeAnswerTests: XCTestCase {
    private let decoder = JSONDecoder()

    private let answerJSON: [String: Any] = [
        "id": "answer:msg_demo_ans", "messageId": "msg_demo_ans", "at": 1_795_960_060_000,
        "cat": ["id": "opus55", "name": "宪宪"], "line": "示例：在右边第二栏", "asked": "示例：右边怎么没了",
    ]

    /// `home.json` with `answer` set on its first star (nil leaves it as it is).
    private func home(firstStarAnswer answer: Any?) throws -> HomeResponse {
        var body = try XCTUnwrap(JSONSerialization.jsonObject(with: Fixtures.data("home.json")) as? [String: Any])
        var stars = try XCTUnwrap(body["stars"] as? [[String: Any]])
        if let answer { stars[0]["answer"] = answer }
        body["stars"] = stars
        return try decoder.decode(HomeResponse.self, from: JSONSerialization.data(withJSONObject: body))
    }

    private func waitingItem(at: EpochMs, conversationId: String, messageId: String = "msg_demo_wait") throws -> WaitingItem {
        let json: [String: Any] = [
            "id": "mention:" + messageId, "kind": "mention", "conversationId": conversationId, "conversationName": "示例",
            "line": "示例：选一个", "text": "示例：选一个吧", "messageId": messageId, "at": at,
        ]
        return try decoder.decode(WaitingItem.self, from: JSONSerialization.data(withJSONObject: json))
    }

    func testAStarCarriesItsAnswerAndKeepsItThroughTheCachedHome() throws {
        let decoded = try home(firstStarAnswer: answerJSON)
        let answer = try XCTUnwrap(decoded.stars[0].answer)
        XCTAssertEqual(answer.id, "answer:msg_demo_ans")
        XCTAssertEqual(answer.messageId, "msg_demo_ans")
        XCTAssertEqual(answer.cat?.name, "宪宪")
        XCTAssertEqual([answer.line, answer.asked], ["示例：在右边第二栏", "示例：右边怎么没了"])
        XCTAssertNil(decoded.stars[1].answer)
        // The home is cached through `encode(to:)` and read back at launch: the answer must survive it.
        let cached = try decoder.decode(HomeResponse.self, from: JSONEncoder().encode(decoded))
        XCTAssertEqual(cached.stars[0].answer, answer)
    }

    func testAnAnswerThatDoesNotReadLeavesTheRowWithoutItNotTheWholeHome() throws {
        let decoded = try home(firstStarAnswer: ["id": "answer:x", "line": "没有 messageId"])
        XCTAssertNil(decoded.stars[0].answer)
        XCTAssertFalse(decoded.stars.isEmpty)
    }

    func testTheRowSaysWhicheverCameLastTheAnswerOrTheAtThatWaits() throws {
        var star = try home(firstStarAnswer: answerJSON).stars[0]
        let answerAt = try XCTUnwrap(star.answer?.at)
        star.waiting = nil
        XCTAssertEqual(star.shownAnswer(over: [])?.messageId, "msg_demo_ans")
        star.waiting = HomeStar.Waiting(count: 1, oldestAt: answerAt - 1)
        let older = try waitingItem(at: answerAt - 1, conversationId: star.id, messageId: "msg_demo_older")
        let newer = try waitingItem(at: answerAt + 1, conversationId: star.id, messageId: "msg_demo_newer")
        XCTAssertEqual(star.shownAnswer(over: [older])?.messageId, "msg_demo_ans")
        XCTAssertNil(star.shownAnswer(over: [newer]), "an @ after the answer has the row")
        // The host lists the @s oldest first; an older one still waiting must not hide a newer one behind the answer.
        XCTAssertNil(star.shownAnswer(over: [older, newer]), "the newest @ counts, not the first in the host's order")
        star.answer = nil
        XCTAssertNil(star.shownAnswer(over: []))
    }

    func testTheMailboxReadsAnAnswerOnItsOwnAndOneUnderAnAt() throws {
        func item(_ group: Any) throws -> OwnerAttentionItem {
            let json: [String: Any] = [
                "id": "answer:msg_demo_ans", "version": "v1", "group": group, "threadId": "thread_demo", "threadTitle": "示例",
                "catId": "opus55", "ask": NSNull(), "at": 1_795_960_060_000, "home": NSNull(), "kind": "answer",
                "answer": ["messageId": "msg_demo_ans", "line": "示例：在右边第二栏", "asked": ""],
            ]
            return try decoder.decode(OwnerAttentionItem.self, from: JSONSerialization.data(withJSONObject: json))
        }
        let alone = try item("mentions")
        XCTAssertEqual(alone.group, .mentions)
        XCTAssertTrue(alone.isAnswer)
        XCTAssertEqual(alone.answer?.messageId, "msg_demo_ans")
        XCTAssertEqual(alone.answer?.asked, "")
        XCTAssertFalse(alone.isMention(in: "thread_demo"), "an answer is no @: the arrival banner and its writes leave it")
        let under = try item(NSNull())
        XCTAssertNil(under.group)
        XCTAssertTrue(under.isAnswer)
    }

    func testTheDesktopWordsForAnAnswerAreBundled() throws {
        let copy = ShellCopyStore()
        XCTAssertEqual(copy.text("homeConstellationCopy.answered", args: [.string("右边怎么没了")], language: .zh), "回答了「右边怎么没了」")
        XCTAssertEqual(copy.text("homeConstellationCopy.answered", args: [.string("")], language: .zh), "回答了你")
        XCTAssertEqual(copy.text("mailboxV2Copy.answered", args: [.string("小星星"), .string("右边怎么没了")], language: .zh), "小星星回答了「右边怎么没了」")
        XCTAssertEqual(copy.text("mailboxV2Copy.answered", args: [.string(""), .string("x")], language: .en), "Answered “x”")
    }
}

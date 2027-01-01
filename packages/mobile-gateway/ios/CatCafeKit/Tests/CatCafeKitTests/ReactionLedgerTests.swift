import Foundation
import XCTest
@testable import CatCafeKit

/// The orders in which the Mac's answers, its events and pages can arrive (Astra's review of #516): what shows is never
/// older than an event already taken, an answer settles only its own ask, and a failure an event already undid is not
/// reported.
final class ReactionLedgerTests: XCTestCase {
    private let heart = MessageReaction(key: "❤️", createdAt: 4)
    private let thumbs = MessageReaction(key: "👍", createdAt: 7)

    /// The store's glue (ConversationStore.setReactions): the stickers go in and the change is noted.
    private struct Phone {
        var ledger = ReactionLedger()
        var messages = [Message(id: "m", conversationId: "t", author: Author(kind: .cat, catId: "opus55", name: "test"), text: "reply", at: 1)]
        var shown: [MessageReaction] { messages[0].reactions }
        var strip: [ShownReaction] { MessageReactions.shown(shown, pending: ledger.pending["m"] ?? [:]) }

        mutating func set(_ reactions: [MessageReaction]) {
            guard messages[0].reactions != reactions else { return }
            messages[0].reactions = reactions
            ledger.note("m")
        }
        mutating func event(_ reactions: [MessageReaction]) { set(reactions) }
        mutating func ask(_ key: String) -> ReactionLedger.Ask { ledger.ask(key, on: "m", current: shown)! }
        mutating func answer(_ ask: ReactionLedger.Ask, _ reactions: [MessageReaction]) {
            if ledger.answered(ask) { set(reactions) }
        }
        /// true when a notice would say it was not done.
        mutating func fail(_ ask: ReactionLedger.Ask) -> Bool { !ledger.failed(ask, current: shown) }
        mutating func page(_ reactions: [MessageReaction], readAt: Int?) {
            var read = messages
            read[0].reactions = reactions
            messages = ledger.takePage(read, over: messages, readAt: readAt)
        }
    }

    func testAnAnswerLateAfterTheDesktopPeeledDoesNotBringItBack() {
        var phone = Phone()
        let stick = phone.ask("❤️")
        phone.event([heart])
        phone.event([]) // the desktop peeled it
        phone.answer(stick, [heart])
        XCTAssertEqual(phone.shown, [])
        XCTAssertTrue(phone.strip.isEmpty, "nothing pending, nothing shown")
    }

    func testTwoAnswersInReverseKeepBoth() {
        var phone = Phone()
        let first = phone.ask("❤️"), second = phone.ask("👍")
        phone.answer(second, [heart, thumbs])
        phone.answer(first, [heart])
        XCTAssertEqual(phone.shown, [heart, thumbs])
        XCTAssertNil(phone.ledger.pending["m"])
    }

    func testAnAnswerWithNoEventSinceIsShown() {
        var phone = Phone()
        let stick = phone.ask("❤️")
        XCTAssertEqual(phone.strip, [ShownReaction(key: "❤️", isOwner: true, pending: true)], "faint until the Mac answers")
        phone.answer(stick, [heart])
        XCTAssertEqual(phone.strip, [ShownReaction(key: "❤️", isOwner: true, pending: false)])
    }

    func testAnEventBeforeTheAnswerShowsItStuckAtOnce() {
        var phone = Phone()
        let stick = phone.ask("❤️")
        phone.event([heart])
        XCTAssertEqual(phone.strip, [ShownReaction(key: "❤️", isOwner: true, pending: false)])
        XCTAssertNil(phone.ledger.ask("❤️", on: "m", current: phone.shown), "one ask per key until it settles")
        phone.answer(stick, [heart])
        XCTAssertEqual(phone.shown, [heart])
    }

    func testATimeoutAfterTheEventConfirmedReportsNothing() {
        var phone = Phone()
        let stick = phone.ask("❤️")
        phone.event([heart])
        XCTAssertFalse(phone.fail(stick), "the event said it is stuck")
        XCTAssertEqual(phone.shown, [heart])

        let peel = phone.ask("❤️")
        XCTAssertFalse(peel.active)
        phone.event([])
        XCTAssertFalse(phone.fail(peel), "the event said it is peeled")
    }

    func testATimeoutWithNoWordTakesTheFaintStickerBackAndSaysSo() {
        var phone = Phone()
        let stick = phone.ask("❤️")
        XCTAssertTrue(phone.fail(stick))
        XCTAssertTrue(phone.strip.isEmpty, "never left looking stuck")

        phone.event([heart])
        let peel = phone.ask("❤️")
        XCTAssertEqual(phone.strip, [ShownReaction(key: "❤️", isOwner: true, pending: true)], "faint on its way off")
        XCTAssertTrue(phone.fail(peel))
        XCTAssertEqual(phone.strip, [ShownReaction(key: "❤️", isOwner: true, pending: false)], "still stuck, as on the Mac")
    }

    func testAPageReadBeforeAnEventDoesNotUndoIt() {
        var phone = Phone()
        let readAt = phone.ledger.now
        phone.event([heart])
        phone.page([], readAt: readAt)
        XCTAssertEqual(phone.shown, [heart])
    }

    func testAPageReadAfterTheEventsIsTakenAndAnOlderAnswerYieldsToIt() {
        var phone = Phone()
        phone.event([heart])
        let peel = phone.ask("❤️")
        let readAt = phone.ledger.now
        // The Mac peeled it, then the desktop stuck 👍; the events were lost with the connection.
        phone.page([thumbs], readAt: readAt)
        XCTAssertEqual(phone.shown, [thumbs])
        phone.answer(peel, [])
        XCTAssertEqual(phone.shown, [thumbs], "the answer is older than the page")
    }

    func testAMessageFromAnEventKeepsTheStickersShown() {
        var phone = Phone()
        phone.event([heart])
        phone.page([], readAt: nil)
        XCTAssertEqual(phone.shown, [heart])
    }

    func testAnUnfinishedReplyDecodesAndAnOlderGatewaySaysFinished() throws {
        let json = #"{"id":"m","conversationId":"t","author":{"kind":"cat","catId":"opus55"},"text":"so far","at":1,"unfinished":true}"#
        let unfinished = try JSONDecoder().decode(Message.self, from: Data(json.utf8))
        XCTAssertTrue(unfinished.unfinished)
        XCTAssertTrue(try JSONDecoder().decode(Message.self, from: JSONEncoder().encode(unfinished)).unfinished, "kept in the cache")
        let older = try JSONDecoder().decode(Message.self, from: Data(json.replacingOccurrences(of: #","unfinished":true"#, with: "").utf8))
        XCTAssertFalse(older.unfinished)
    }
}

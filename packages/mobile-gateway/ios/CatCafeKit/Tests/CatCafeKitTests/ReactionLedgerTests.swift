import Foundation
import XCTest
@testable import CatCafeKit

/// The orders in which the Mac's answers, its events and pages can arrive (Astra's reviews of #516, cases A–K): what
/// shows ends as the Mac has it, an answer settles only its own ask, and a failure an event already undid is not
/// reported.
final class ReactionLedgerTests: XCTestCase {
    private let heart = MessageReaction(key: "❤️", createdAt: 4)
    private let thumbs = MessageReaction(key: "👍", createdAt: 7)

    private static func reply(_ id: String, _ reactions: [MessageReaction] = [], unfinished: Bool = false) -> Message {
        Message(id: id, conversationId: "t", author: Author(kind: .cat, catId: "opus55", name: "test"), text: unfinished ? "so far" : "the whole reply",
                at: 1, reactions: reactions, unfinished: unfinished)
    }

    /// The store's glue (ConversationStore's sticker section), with the Mac's stickers (`mac`) for the reads again.
    private struct Phone {
        var ledger = ReactionLedger()
        var messages = [reply("m")]
        var mac: [MessageReaction] = []
        var readsAgain = 0
        var shown: [MessageReaction] { messages.first { $0.id == "m" }?.reactions ?? [] }
        var strip: [ShownReaction] { MessageReactions.shown(shown, pending: ledger.pending["m"] ?? [:]) }

        mutating func show(_ reactions: [MessageReaction], on id: String = "m") {
            guard let i = messages.firstIndex(where: { $0.id == id }) else { return }
            messages[i].reactions = reactions
        }
        /// The Mac changed them and said so (an event): `mac` follows.
        mutating func event(_ reactions: [MessageReaction], on id: String = "m") {
            if id == "m" { mac = reactions }
            ledger.event(reactions, on: id)
            show(reactions, on: id)
        }
        mutating func ask(_ key: String) -> ReactionLedger.Ask { ledger.ask(key, on: "m", current: shown)! }
        mutating func answer(_ ask: ReactionLedger.Ask, _ reactions: [MessageReaction]) {
            switch ledger.answered(ask, with: reactions) {
            case .show(let list): show(list)
            case .readAgain: readAgain()
            }
        }
        mutating func readAgain() {
            readsAgain += 1
            let readAt = ledger.now
            show(ledger.read(mac, on: "m", readAt: readAt))
        }
        /// true when a notice would say it was not done.
        mutating func fail(_ ask: ReactionLedger.Ask) -> Bool { !ledger.failed(ask, current: shown) }
        /// A page read at `readAt` (older or newer than what shows) going in as the store takes it.
        mutating func page(_ read: [Message], readAt: Int?) {
            var held: [String: Message] = [:]
            for message in messages { held[message.id] = message }
            let kept = read.map { page in held[page.id].map { Timeline.mergeMessage($0, incoming: page) } ?? page }
            messages = Timeline.merge(messages, ledger.takePage(kept, over: messages, readAt: readAt))
        }
    }

    // A–F, the first review.

    func testAnAnswerLateAfterTheDesktopPeeledDoesNotBringItBack() {
        var phone = Phone()
        let stick = phone.ask("❤️")
        phone.event([heart])
        phone.event([]) // the desktop peeled it
        phone.answer(stick, [heart])
        XCTAssertEqual(phone.shown, [])
        XCTAssertTrue(phone.strip.isEmpty)
    }

    func testTwoAnswersInReverseKeepBoth() {
        var phone = Phone()
        let first = phone.ask("❤️"), second = phone.ask("👍")
        phone.mac = [heart, thumbs]
        phone.answer(second, [heart, thumbs])
        phone.answer(first, [heart])
        XCTAssertEqual(phone.shown, [heart, thumbs])
        XCTAssertNil(phone.ledger.pending["m"])
    }

    func testAnAnswerWithNothingSinceIsShownWithoutReadingAgain() {
        var phone = Phone()
        let stick = phone.ask("❤️")
        XCTAssertEqual(phone.strip, [ShownReaction(key: "❤️", isOwner: true, pending: true)], "faint until the Mac answers")
        phone.answer(stick, [heart])
        XCTAssertEqual(phone.strip, [ShownReaction(key: "❤️", isOwner: true, pending: false)])
        XCTAssertEqual(phone.readsAgain, 0)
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
        phone.page([Self.reply("m")], readAt: readAt)
        XCTAssertEqual(phone.shown, [heart])
    }

    func testAMessageFromAnEventKeepsTheStickersShown() {
        var phone = Phone()
        phone.event([heart])
        phone.page([Self.reply("m")], readAt: nil)
        XCTAssertEqual(phone.shown, [heart])
    }

    // G–K, the second review.

    /// G, J: the desktop peels while the first page (or an older one, waiting for the finger to lift) is on its way, the
    /// message not on screen yet; the page still has it stuck.
    func testAnEventForAMessageNotShownYetCorrectsThePageOnItsWay() {
        var phone = Phone()
        phone.messages = []
        let readAt = phone.ledger.now
        phone.event([], on: "m")
        phone.page([Self.reply("m", [heart])], readAt: readAt)
        XCTAssertEqual(phone.shown, [])
    }

    /// An event that says what already shows still counts: the page read before it does not win.
    func testAnEventThatChangesNothingStillOutranksAnOlderPage() {
        var phone = Phone()
        let readAt = phone.ledger.now
        phone.event([])
        phone.page([Self.reply("m", [heart])], readAt: readAt)
        XCTAssertEqual(phone.shown, [])
    }

    /// K: he sticks ❤️, the desktop peels it while the events are lost, the page read on reconnecting says [] (what
    /// shows), then the old answer arrives: it is not taken on its word.
    func testAnOldAnswerAfterAPageThatChangedNothingIsReadAgain() {
        var phone = Phone()
        let stick = phone.ask("❤️")
        phone.mac = [] // stuck, then peeled on the desktop; no events reached the phone
        phone.page([Self.reply("m")], readAt: phone.ledger.now)
        phone.answer(stick, [heart])
        XCTAssertEqual(phone.shown, [])
        XCTAssertEqual(phone.readsAgain, 1)
    }

    /// H: two peels out at once with no events; the answers come in order.
    func testTwoPeelsAnsweredInOrderEndEmpty() {
        var phone = Phone()
        phone.event([heart, thumbs])
        let first = phone.ask("❤️"), second = phone.ask("👍")
        phone.mac = []
        phone.answer(first, [thumbs])
        phone.answer(second, [])
        XCTAssertEqual(phone.shown, [])
        XCTAssertNil(phone.ledger.pending["m"])
    }

    func testTwoPeelsAnsweredInReverseEndEmpty() {
        var phone = Phone()
        phone.event([heart, thumbs])
        let first = phone.ask("❤️"), second = phone.ask("👍")
        phone.mac = []
        phone.answer(second, [])
        phone.answer(first, [thumbs])
        XCTAssertEqual(phone.shown, [])
    }

    func testAPageReadAfterTheEventsIsTakenAndAnOlderAnswerIsReadAgain() {
        var phone = Phone()
        phone.event([heart])
        let peel = phone.ask("❤️")
        // The Mac peeled it, then the desktop stuck 👍; the events were lost with the connection.
        phone.mac = [thumbs]
        phone.page([Self.reply("m", [thumbs])], readAt: phone.ledger.now)
        XCTAssertEqual(phone.shown, [thumbs])
        phone.answer(peel, [])
        XCTAssertEqual(phone.shown, [thumbs], "the answer is older than the page")
    }

    /// I: the finished reply arrived live; a page asked for before it still has the words so far.
    func testAFinishedReplyDoesNotGoBackToTheWordsSoFar() {
        var phone = Phone()
        phone.messages = [Self.reply("m", unfinished: true)]
        let readAt = phone.ledger.now
        phone.page([Self.reply("m")], readAt: nil) // the finished message, same id, as a message event
        phone.page([Self.reply("m", unfinished: true)], readAt: readAt)
        let shown = phone.messages.first { $0.id == "m" }
        XCTAssertEqual(shown?.unfinished, false)
        XCTAssertEqual(shown?.text, "the whole reply")
        let later = Timeline.mergeMessage(Self.reply("n", unfinished: true), incoming: Self.reply("n"))
        XCTAssertFalse(later.unfinished, "an unfinished reply still becomes the finished one")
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

import Foundation
import XCTest
@testable import CatCafeKit

/// The orders in which the Mac's answers, its events, pages and reads again can arrive (Astra's reviews of #516, cases
/// A–N): what shows ends as the Mac has it, an answer settles only its own ask, a failure an event already undid is not
/// reported, and while the phone cannot tell which answer is newer the stickers show faint.
final class ReactionLedgerTests: XCTestCase {
    private let heart = MessageReaction(key: "❤️", createdAt: 4)
    private let thumbs = MessageReaction(key: "👍", createdAt: 7)

    private static func reply(_ id: String, _ reactions: [MessageReaction] = [], unfinished: Bool = false) -> Message {
        Message(id: id, conversationId: "t", author: Author(kind: .cat, catId: "opus55", name: "test"), text: unfinished ? "so far" : "the whole reply",
                at: 1, reactions: reactions, unfinished: unfinished)
    }

    /// The store's glue (ConversationStore's sticker section), with the Mac's stickers (`mac`). A read again goes out
    /// (`startRead`) and comes back (`finishRead`) as two steps, so that other answers can land in between.
    private struct Phone {
        var ledger = ReactionLedger()
        var messages = [reply("m")]
        var mac: [MessageReaction] = []
        var readsAgain = 0
        var shown: [MessageReaction] { messages.first { $0.id == "m" }?.reactions ?? [] }
        var unsure: Bool { ledger.unsure["m"] != nil }
        var strip: [ShownReaction] { MessageReactions.shown(shown, pending: ledger.pending["m"] ?? [:], unsure: unsure) }

        mutating func show(_ reactions: [MessageReaction]?, on id: String = "m") {
            guard let reactions, let i = messages.firstIndex(where: { $0.id == id }) else { return }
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
            show(ledger.answered(ask, with: reactions))
        }
        /// true when a notice would say it was not done.
        mutating func fail(_ ask: ReactionLedger.Ask, unanswered: Bool = true) -> Bool {
            !ledger.failed(ask, current: shown, unanswered: unanswered)
        }
        /// A read again goes out when one is due: its count, nil when none is.
        mutating func startRead() -> Int? {
            let readAt = ledger.startRead("m")
            if readAt != nil { readsAgain += 1 }
            return readAt
        }
        mutating func finishRead(_ readAt: Int, _ reactions: [MessageReaction]) {
            show(ledger.read(reactions, on: "m", readAt: readAt))
        }
        /// What the store does once nothing else is out: reads again, one at a time, until the phone is sure.
        mutating func settle() {
            for _ in 0..<5 { guard let readAt = startRead() else { return }; finishRead(readAt, mac) }
        }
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
        XCTAssertTrue(phone.unsure, "two answers that crossed and disagree cannot be told apart")
        phone.settle()
        XCTAssertEqual(phone.strip.map(\.pending), [false, false])
        XCTAssertEqual(phone.readsAgain, 1)
    }

    func testAnAnswerWithNothingSinceIsShownWithoutReadingAgain() {
        var phone = Phone()
        let stick = phone.ask("❤️")
        XCTAssertEqual(phone.strip, [ShownReaction(key: "❤️", isOwner: true, pending: true)], "faint until the Mac answers")
        phone.answer(stick, [heart])
        XCTAssertEqual(phone.strip, [ShownReaction(key: "❤️", isOwner: true, pending: false)])
        phone.settle()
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
        phone.settle() // the Mac had not taken it
        XCTAssertEqual(phone.readsAgain, 1)
        phone.event([heart])
        let peel = phone.ask("❤️")
        XCTAssertEqual(phone.strip, [ShownReaction(key: "❤️", isOwner: true, pending: true)], "faint on its way off")
        XCTAssertTrue(phone.fail(peel))
        XCTAssertEqual(phone.strip, [ShownReaction(key: "❤️", isOwner: true, pending: true)], "faint until it is read again")
        phone.settle()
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
        XCTAssertTrue(phone.unsure)
        phone.settle()
        XCTAssertEqual(phone.shown, [])
        XCTAssertEqual(phone.readsAgain, 1)
        XCTAssertFalse(phone.unsure)
    }

    /// H: two peels out at once with no events; the answers come in order.
    func testTwoPeelsAnsweredInOrderEndEmpty() {
        var phone = Phone()
        phone.event([heart, thumbs])
        let first = phone.ask("❤️"), second = phone.ask("👍")
        phone.mac = []
        phone.answer(first, [thumbs])
        phone.answer(second, [])
        XCTAssertEqual(phone.strip, [ShownReaction(key: "👍", isOwner: true, pending: true)], "faint: the second answer crossed the first")
        phone.settle()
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
        phone.settle()
        XCTAssertEqual(phone.shown, [])
        XCTAssertFalse(phone.unsure)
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
        XCTAssertEqual(phone.shown, [thumbs])
        phone.settle()
        XCTAssertEqual(phone.shown, [thumbs], "the answer was older than the page")
    }

    // L–N, the third review.

    /// L: he sticks ❤️, the desktop peels it while the events are lost; the page read on reconnecting goes out, the
    /// old answer lands first, the page second. Landing first does not make the answer newer.
    func testAnOldAnswerLandingWhileTheReconnectPageIsOutIsReadAgain() {
        var phone = Phone()
        let stick = phone.ask("❤️")
        phone.mac = []
        let readAt = phone.ledger.now
        phone.answer(stick, [heart])
        phone.page([Self.reply("m")], readAt: readAt)
        XCTAssertTrue(phone.unsure)
        XCTAssertEqual(phone.strip, [ShownReaction(key: "❤️", isOwner: true, pending: true)], "not shown stuck")
        phone.settle()
        XCTAssertEqual(phone.shown, [])
        XCTAssertEqual(phone.readsAgain, 1)
        XCTAssertFalse(phone.unsure)
    }

    /// M: a read again and a page cross; the one that lands first (the read, []) is not taken as the newer: the page
    /// says 👍 (stuck on the desktop meanwhile, the event lost), so it is read once more.
    func testAReadAndAPageThatCrossAreReadOnceMore() {
        var phone = Phone()
        phone.event([heart, thumbs])
        let first = phone.ask("❤️"), second = phone.ask("👍")
        phone.event([thumbs]) // the first peel's event; the second's is lost
        phone.mac = []
        phone.answer(first, [thumbs])
        phone.answer(second, [])
        let read = phone.startRead()!
        XCTAssertNil(phone.startRead(), "one read again at a time")
        let pageAt = phone.ledger.now
        phone.mac = [thumbs]
        phone.finishRead(read, [])
        XCTAssertEqual(phone.shown, [])
        phone.page([Self.reply("m", [thumbs])], readAt: pageAt)
        XCTAssertTrue(phone.unsure)
        phone.settle()
        XCTAssertEqual(phone.shown, [thumbs])
        XCTAssertEqual(phone.readsAgain, 2)
        XCTAssertFalse(phone.unsure)
    }

    /// No read again while an ask for the message is out (its answer would cross it); an answer asked for before the
    /// timeout does not settle what the timeout left open.
    func testAReadAgainWaitsForTheAsksOut() {
        var phone = Phone()
        let stick = phone.ask("❤️"), thumbsUp = phone.ask("👍")
        XCTAssertTrue(phone.fail(stick))
        XCTAssertNil(phone.startRead(), "the 👍 ask is still out")
        phone.mac = [heart, thumbs] // the Mac took the ❤️ after all
        phone.answer(thumbsUp, [heart, thumbs])
        XCTAssertTrue(phone.unsure)
        phone.settle()
        XCTAssertEqual(phone.strip.map(\.pending), [false, false])
        XCTAssertEqual(phone.readsAgain, 1)
    }

    /// N: the read again fails; the stickers stay faint (not solid) until a page read after it settles them.
    func testAReadThatFailsLeavesTheStickersFaintUntilAPageSettlesThem() {
        var phone = Phone()
        phone.event([heart, thumbs])
        let peel = phone.ask("👍")
        XCTAssertTrue(phone.fail(peel))
        XCTAssertEqual(phone.strip.map(\.pending), [true, true])
        _ = phone.startRead()!
        phone.ledger.readFailed("m")
        XCTAssertEqual(phone.strip.map(\.pending), [true, true])
        phone.page([Self.reply("m", [heart])], readAt: phone.ledger.now) // the Mac had peeled it
        XCTAssertEqual(phone.strip, [ShownReaction(key: "❤️", isOwner: true, pending: false)])
        XCTAssertFalse(phone.unsure)
    }

    /// An answer whose ask is older than everything the message remembers cannot be judged: it is read again.
    func testAnAnswerOlderThanWhatIsRememberedIsReadAgain() {
        var phone = Phone()
        let stick = phone.ask("❤️")
        for _ in 0..<40 { phone.event([]) }
        phone.answer(stick, [heart])
        XCTAssertTrue(phone.unsure)
        phone.settle()
        XCTAssertEqual(phone.shown, [])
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

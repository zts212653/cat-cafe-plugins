import CoreGraphics
import XCTest
@testable import CatCafeKit

final class RecipientPickTests: XCTestCase {
    private let levels = ["low", "medium", "high", "xhigh", "max"]

    private func pick() throws -> RecipientPick {
        try XCTUnwrap(RecipientPick(rows: [
            .init(id: "a", insert: "@a ", receives: true, levels: levels, level: "max"),
            .init(id: "b", insert: "@b ", receives: false, levels: levels, level: "high"),
            .init(id: "c", insert: "@c ", receives: false),
        ]))
    }

    func testUpIsTheNextCatAndSidewaysItsLevel() throws {
        var pick = try pick()
        func slide(_ x: CGFloat, _ y: CGFloat) { pick.slide(CGSize(width: x, height: y), rowHeight: 44, step: 24) }
        XCTAssertEqual(pick.row?.id, "a")
        slide(-50, 10)
        XCTAssertEqual(pick.level, "high", "two steps down from max")
        slide(-400, 0)
        XCTAssertEqual(pick.level, "low", "it stops at the lowest")
        // On another cat it starts from that cat's own level, wherever the finger is by then.
        slide(-50, -44)
        XCTAssertEqual(pick.row?.id, "b")
        XCTAssertEqual(pick.level, "high")
        slide(-26, -50)
        XCTAssertEqual(pick.level, "xhigh")
        // A cat without levels has none to slide over, and above the last one is the way to all of them.
        slide(40, -88)
        XCTAssertEqual(pick.row?.id, "c")
        XCTAssertNil(pick.level)
        slide(40, -900)
        XCTAssertTrue(pick.onAll)
        XCTAssertNil(pick.row)
        // Back on the first: nothing of the way there is left.
        slide(0, 0)
        XCTAssertEqual(pick.row?.id, "a")
        XCTAssertEqual(pick.level, "max")
    }

    func testThePlaceOnTheBarIsALevel() throws {
        var pick = try pick()
        for (share, level) in [(-0.2, "low"), (0.0, "low"), (0.5, "high"), (0.99, "max"), (1.4, "max")] {
            pick.setLevel(at: share)
            XCTAssertEqual(pick.level, level, "\(share)")
        }
        pick.step(up: true)
        XCTAssertEqual(pick.level, "max", "it stops at the highest")
        pick.setLevel(at: 0.3)
        pick.step(up: false)
        pick.keep()
        pick.go(to: 1)
        pick.go(to: 0)
        XCTAssertEqual(pick.level, "low", "kept for the next pick")
    }

    func testWhoIsOffered() throws {
        let cats = ["lead", "spoke", "set", "last"].map {
            MentionCatSource(id: $0, displayName: $0, mentionPatterns: ["@\($0)"])
        }
        let content = MentionPanel.build(MentionPanelInput(cats: cats, query: "", inThreadCatIds: ["spoke"], preferredCatIds: ["set"]))
        var pick = try XCTUnwrap(RecipientPick(recipients: ["last"], content: content, also: ["set"], limit: 4) { id in
            id == "last" ? MemberEffort(catId: id, options: ["low", "high"], inherited: "high", next: "low") : nil
        })
        let rows = pick.rows
        XCTAssertEqual(rows.map(\.id), ["last", "spoke", "set", "lead"])
        XCTAssertEqual(rows.map(\.receives), [true, false, false, false])
        XCTAssertEqual(rows[1].insert, "@spoke ")
        XCTAssertEqual(rows[0].levels, ["low", "high"])
        XCTAssertEqual(rows[0].level, "low", "what its next run uses")
        XCTAssertEqual(RecipientPick(recipients: ["last"], content: content, also: [], limit: 0) { _ in nil }?.rows.map(\.id), ["last"])

        // The cat it goes to already changes no word; another does, and then the first one does too.
        XCTAssertNil(pick.address("Hi", caret: 2))
        pick.go(to: 1)
        XCTAssertEqual(pick.address("Hi", caret: 2)?.text, "@spoke Hi")
        XCTAssertNil(pick.address("@spoke Hi", caret: 9))
        pick.go(to: 0)
        XCTAssertEqual(pick.address("@spoke Hi", caret: 9)?.text, "@last Hi")
    }

    func testTheDraftGoesToTheOtherCat() {
        let all = ["@a ", "@b ", "@ab "]
        func to(_ insert: String, _ text: String, _ caret: Int) -> [String] {
            let new = RecipientPick.readdress(text, to: insert, among: all, caret: caret)
            return [new.text, "\(new.caret)"]
        }
        XCTAssertEqual(to("@b ", "", 0), ["@b ", "3"])
        XCTAssertEqual(to("@b ", "Hi", 2), ["@b Hi", "5"])
        XCTAssertEqual(to("@ab ", "@b Hi", 5), ["@ab Hi", "6"], "the one it had gives way")
        XCTAssertEqual(to("@ab ", "@b @a Hi", 8), ["@ab @b @a Hi", "12"], "of two neither is the one")
        XCTAssertEqual(to("@b ", "@b Hi", 1), ["@b Hi", "1"])
        XCTAssertEqual(to("@b ", "@a Hi", 0), ["@b Hi", "3"], "the caret is never left inside the name")
        // The same name typed in another Unicode form is longer than the one it is known by.
        let typed = RecipientPick.readdress("@e\u{301} Hi", to: "@b ", among: ["@\u{e9} ", "@b "], caret: 6)
        XCTAssertEqual([typed.text, "\(typed.caret)"], ["@b Hi", "5"])
    }
}

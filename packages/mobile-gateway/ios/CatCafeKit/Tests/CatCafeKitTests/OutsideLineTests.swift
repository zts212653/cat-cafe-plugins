import XCTest
@testable import CatCafeKit

/// Those outside this home, as one line of Home (protocol v1, `outside`): where it stands, who came, and what unfolds.
final class OutsideLineTests: XCTestCase {
    private func home(before: String?, waiting: [String] = [], line: Bool = true) throws -> HomeResponse {
        let base = try JSONSerialization.jsonObject(with: Fixtures.data("home.json")) as! [String: Any]
        let talks = ["thread_demo_garden", "thread_demo_hill", "thread_demo_group"].map { id -> [String: Any] in
            var talk: [String: Any] = ["conversationId": id, "title": "示例 \(id)", "by": ["zh": "5 家", "en": "5 homes"], "face": NSNull(), "at": 5]
            if waiting.contains(id) { talk["waits"] = ["zh": "年糕来信了", "en": "年糕 wrote"] }
            return talk
        }
        let outside: [String: Any] = ["id": "demo.friends", "label": ["zh": "好友", "en": "Friends"], "icon": String(repeating: "a", count: 32),
                                      "at": 5, "before": before ?? NSNull(), "conversations": talks]
        let body = base.merging(line ? ["outside": [outside]] : [:]) { $1 }
        return try JSONDecoder().decode(HomeResponse.self, from: JSONSerialization.data(withJSONObject: body))
    }

    func testTheLineStandsWhereTheGatewaySaysAndHoldsItsConversationsOnce() throws {
        let plain = try home(before: nil, line: false)
        XCTAssertEqual(plain.list.map(\.id), plain.rows.map(\.id), "a gateway that knows of none")
        XCTAssertTrue(plain.rows.contains { $0.id == "thread_demo_garden" })

        let home = try home(before: "thread_demo_learning")
        XCTAssertFalse(home.rows.contains { $0.id == "thread_demo_garden" })
        let ids = home.list.map(\.id)
        XCTAssertEqual(ids.firstIndex(of: "demo.friends"), ids.firstIndex(of: "thread_demo_learning").map { $0 - 1 })
        XCTAssertEqual(ids.count, plain.rows.count, "one conversation folded in, one line")

        // Below them all; also when the row it stood above has just left.
        XCTAssertEqual(try self.home(before: nil).list.last?.id, "demo.friends")
        XCTAssertEqual(try self.home(before: "thread_demo_gone").list.last?.id, "demo.friends")
    }

    func testItSpeaksThePhonesLanguageAndKnowsWhomATapLeadsTo() throws {
        let one = try XCTUnwrap(home(before: nil, waiting: ["thread_demo_hill"]).outside.first)
        XCTAssertEqual([one.label.said(in: .zh), one.label.said(in: .en)], ["好友", "Friends"])
        XCTAssertEqual(one.onlyOne?.id, "thread_demo_hill")
        XCTAssertEqual(one.onlyOne?.waits?.said(in: .en), "年糕 wrote")
        XCTAssertEqual(one.iconPath, "/v1/faces/" + String(repeating: "a", count: 32))
        XCTAssertNil(one.conversations.first?.facePath)
        let two = try XCTUnwrap(home(before: nil, waiting: ["thread_demo_hill", "thread_demo_group"]).outside.first)
        XCTAssertNil(two.onlyOne)
        XCTAssertEqual(two.came.count, 2)
    }

    func testWhoComesWhileItIsUnfoldedGoesOnTopAndNobodyElseMoves() throws {
        let line = try XCTUnwrap(home(before: nil, waiting: ["thread_demo_group"]).outside.first)
        XCTAssertEqual(line.under(["thread_demo_hill", "thread_demo_garden"]).map(\.id), ["thread_demo_group", "thread_demo_hill", "thread_demo_garden"])
        XCTAssertEqual(line.under(["thread_demo_garden", "thread_demo_group", "thread_demo_left"]).map(\.id), ["thread_demo_garden", "thread_demo_group"])
        // Asking for the rest leaves the newcomer on top.
        XCTAssertEqual(line.everyone(after: ["thread_demo_hill"]), ["thread_demo_group", "thread_demo_hill", "thread_demo_garden"])
    }
}

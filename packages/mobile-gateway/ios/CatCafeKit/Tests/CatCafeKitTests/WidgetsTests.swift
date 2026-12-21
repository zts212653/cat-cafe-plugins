import Foundation
import XCTest
@testable import CatCafeKit

/// HTML widgets arrive without their HTML and are read by message; the page read is checked as the web's `parseBlock`
/// checks it. All ids and words are made up.
final class WidgetsTests: XCTestCase {
    func testWidgetBlocksDecodeAndFallBack() throws {
        let json = """
        [{"kind":"html_widget","id":"w1","title":"示例：进度","height":420,"futureField":1},
         {"kind":"html_widget","id":"w2"},
         {"kind":"html_widget","id":"","title":"示例：坏的"},
         {"kind":"html_widget","title":"示例：没有 id"}]
        """
        let blocks = try JSONDecoder().decode([MessageBlock].self, from: Data(json.utf8))
        XCTAssertEqual(blocks[0], .widget(.init(id: "w1", title: "示例：进度", height: 420)))
        XCTAssertEqual(blocks[1], .widget(.init(id: "w2")))
        XCTAssertEqual(blocks[2], .unsupported(title: "示例：坏的"))
        XCTAssertEqual(blocks[3], .unsupported(title: "示例：没有 id"))
        let again = try JSONDecoder().decode(MessageBlock.self, from: JSONEncoder().encode(blocks[0]))
        XCTAssertEqual(again, blocks[0])
    }

    func testPageIsReadOnlyWhenItIsThisWidget() {
        func page(_ body: [String: Any]) -> WidgetPage? {
            WidgetPage.parse(try! JSONSerialization.data(withJSONObject: body), messageId: "m1", blockId: "w1")
        }
        let block: [String: Any] = ["id": "w1", "kind": "html_widget", "v": 1, "html": "<p>示例</p>", "title": "示例：进度", "height": 420]
        XCTAssertEqual(page(["threadId": "t", "messageId": "m1", "block": block]),
                       WidgetPage(html: "<p>示例</p>", title: "示例：进度", height: 420))
        var plain = block
        plain["title"] = nil
        plain["height"] = nil
        XCTAssertEqual(page(["messageId": "m1", "block": plain]), WidgetPage(html: "<p>示例</p>"))
        XCTAssertNil(page(["messageId": "m2", "block": block]), "another message")
        for (key, value) in [("id", "w2"), ("kind", "card"), ("v", 2), ("html", 7)] as [(String, Any)] {
            var other = block
            other[key] = value
            XCTAssertNil(page(["messageId": "m1", "block": other]), key)
        }
        var noHTML = block
        noHTML["html"] = nil
        XCTAssertNil(page(["messageId": "m1", "block": noHTML]))
        XCTAssertNil(WidgetPage.parse(Data("not json".utf8), messageId: "m1", blockId: "w1"))
    }
}

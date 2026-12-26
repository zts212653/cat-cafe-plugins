@testable import CatCafeKit
import XCTest

/// A reply's thinking (gateway `thinking`) and its folded line, by the desktop's rules. Made-up text only.
final class ThinkingTextTests: XCTestCase {
    private func decode(_ json: String) throws -> Message {
        try JSONDecoder().decode(Message.self, from: Data(json.utf8))
    }

    func testAReplyCarriesItsThinkingAndOlderOrBlankOnesDoNot() throws {
        let head = #"{"id":"m","conversationId":"t","author":{"kind":"cat","catId":"demo"},"text":"好了","at":1"#
        XCTAssertEqual(try decode(head + #","thinking":"先看示例文件。"}"#).thinking, "先看示例文件。")
        XCTAssertNil(try decode(head + "}").thinking)
        XCTAssertNil(try decode(head + #","thinking":"  \n "}"#).thinking)
        XCTAssertNil(try decode(head + #","thinking":42}"#).thinking, "a wrong type drops the field, not the message")
    }

    func testThePreviewIsOneLineOfAtMost160Characters() {
        XCTAssertEqual(ThinkingText.preview("  先看\n\n示例\t文件。 "), "先看 示例 文件。")
        let long = String(repeating: "想", count: 200)
        XCTAssertEqual(ThinkingText.preview(long), String(repeating: "想", count: 160) + "…")
        XCTAssertEqual(ThinkingText.preview(String(repeating: "想", count: 160)), String(repeating: "想", count: 160))
    }

    func testLongThinkingIsOver280CharactersOrOverFourLines() {
        XCTAssertFalse(ThinkingText.isLong(String(repeating: "a", count: 280)))
        XCTAssertTrue(ThinkingText.isLong(String(repeating: "a", count: 281)))
        XCTAssertFalse(ThinkingText.isLong("1\n2\n3\n4"))
        XCTAssertTrue(ThinkingText.isLong("1\n2\n3\n4\n5"))
    }
}

import Foundation
import XCTest
@testable import CatCafeKit

final class QuoteSelectionTests: XCTestCase {
    func testSecondBubbleAndSecondSelectionCarryBodyOffsetsAfterDraftRestore() throws {
        let body = "🐱\n\nsame\n\nsame same"
        let bubbles = QuoteSelection.ranges(for: ["🐱", "same", "same same"], in: body)
        let selected = QuoteSelection(text: "same", range: NSRange(location: 5, length: 4))
            .inParent(bubbles[2]).inBody([.init(start: 0, end: body.utf16.count, source: 13)])
        // A repeated word follows an emoji and two paragraph separators. An invalid
        // projection ending one code unit too early cannot justify a source offset.
        XCTAssertEqual(body.utf16.count, 19)
        XCTAssertEqual(selected.range, NSRange(location: 28, length: 4))
        let clipped = QuoteSelection(text: "same", range: NSRange(location: 15, length: 4))
        XCTAssertNil(clipped.inBody([.init(start: 0, end: 18, source: 13)]).range)
        let draft = DraftQuote(messageId: "m", text: selected.text, range: selected.range)
        let restored = try JSONDecoder().decode(DraftQuote.self, from: JSONEncoder().encode(draft)).outgoing
        XCTAssertEqual(restored.selectionStart, 28)
        XCTAssertEqual(restored.selectionEnd, 32)
        XCTAssertEqual(restored.text, "same")
        XCTAssertEqual(bubbles[1], NSRange(location: 4, length: 4))
    }

    func testMarkdownSelectionKeepsOnlySelectedLettersAndSkipsLinkTargets() {
        let raw = "**same** [same](https://example.org/same) same"
        let visible = "same same same"
        let excerpt = QuoteSelection.select(NSRange(location: 10, length: 4), rendered: visible, markdown: raw)
        XCTAssertEqual(excerpt.text, "same")
        XCTAssertEqual(excerpt.range, NSRange(location: raw.utf16.count - 4, length: 4))
        XCTAssertNil(excerpt.inParent(nil).range)
        XCTAssertEqual(QuoteSelection(text: "  猫 ").range, NSRange(location: 2, length: 1))
    }
}

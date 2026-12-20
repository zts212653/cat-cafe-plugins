import Foundation
import XCTest
@testable import CatCafeKit

final class PhoneReadingTests: XCTestCase {
    func testAttentionOnlyAnnouncesNewAsksAndPendingDecisionsOnce() throws {
        func row(_ id: String, _ group: String = "mentions", kind: String = "mention") throws -> OwnerAttentionItem {
            let json = #"{"id":"\#(id)","kind":"\#(kind)","group":"\#(group)","version":"v1","ask":"Open this"}"#
            return try JSONDecoder().decode(OwnerAttentionItem.self, from: Data(json.utf8))
        }
        var arrivals = InboxArrivals()
        let old = try row("first")
        let new = try row("second")
        let pending = try row("decision", "decisions", kind: "decision")
        XCTAssertEqual(arrivals.accept([old]), [])
        XCTAssertEqual(try arrivals.accept([new, old, pending, row("later", "stale_mentions"), row("draft", "drafts", kind: "draft")]), ["second", "decision"])
        XCTAssertEqual(arrivals.accept([pending, new]), [])
        XCTAssertEqual(arrivals.accept([]), [])
        XCTAssertEqual(arrivals.accept([old, pending]), [])
        arrivals = InboxArrivals()
        XCTAssertEqual(arrivals.accept([pending]), [])
    }

    func testReadingPlanTableRowsAreStructuredWhileOtherMarkdownKeepsItsShape() {
        let source = """
        ### Topics
        | Question | Index | Context |
        |:---|---:|:---:|
        | Why? | 1, 4 | **A** and [B](https://example.org) |
        | Cost | 2 | x\\|y |
        Next paragraph.
        > quote
        - first
          - nested

        ```
        a|b
        ---|---
        ```
        """
        let blocks = MarkdownBlock.parse(source)
        XCTAssertEqual(blocks.count, 7)
        guard blocks.count == 7, case .table(let table) = blocks[1] else { return XCTFail("Expected a table") }
        XCTAssertEqual(table.headers, ["Question", "Index", "Context"])
        XCTAssertEqual(table.alignments, [.leading, .trailing, .center])
        XCTAssertEqual(table.rows, [["Why?", "1, 4", "**A** and [B](https://example.org)"], ["Cost", "2", "x|y"]])
        XCTAssertEqual(blocks[2], .paragraph("Next paragraph."))
        XCTAssertEqual(blocks[3], .quote("quote"))
        XCTAssertEqual(blocks[4], .listItem(number: nil, depth: 0, text: "first"))
        XCTAssertEqual(blocks[5], .listItem(number: nil, depth: 1, text: "nested"))
        XCTAssertEqual(blocks[6], .code(language: nil, text: "a|b\n---|---"))
    }

    func testTableWithoutEdgePipesAndIncompleteInput() {
        let input = "topic | value\r\n--- | ---\r\n1 | `a\\|b`\r\n2 | "
        guard case .table(let t) = MarkdownBlock.parse(input).first else { return XCTFail() }
        XCTAssertEqual(t.rows, [["1", "`a|b`"], ["2", ""]])
        XCTAssertEqual(MarkdownBlock.parse("a | b\n--- | not a separator"), [.paragraph("a | b\n--- | not a separator")])
    }
}

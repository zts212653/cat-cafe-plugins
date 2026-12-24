import XCTest
@testable import CatCafeKit

final class QuoteRunTests: XCTestCase {
    /// The message's blocks as the phone shows them: inline Markdown rendered, list items with their marker.
    private func run(_ body: String) -> QuoteRun {
        QuoteRun(MarkdownBlock.located(body).map { located in
            switch located.block {
            case .paragraph(let text): QuoteRun.Piece(rendered: rendered(text), markdown: text, origin: located.spans)
            case .heading(_, let text): QuoteRun.Piece(rendered: rendered(text), markdown: text, origin: located.spans)
            case .listItem(let number, _, let text):
                QuoteRun.Piece(marker: number.map { "\($0). " } ?? "● ", rendered: rendered(text), markdown: text, origin: located.spans)
            default: QuoteRun.Piece(rendered: "", markdown: "", origin: [])
            }
        })
    }

    private func rendered(_ markdown: String) -> String {
        let options = AttributedString.MarkdownParsingOptions(interpretedSyntax: .inlineOnlyPreservingWhitespace)
        return String(((try? AttributedString(markdown: markdown, options: options)) ?? AttributedString(markdown)).characters)
    }

    private func range(of part: String, in text: String) -> NSRange {
        (text as NSString).range(of: part)
    }

    func testASelectionAcrossParagraphsQuotesEachLineAndSpansTheBody() throws {
        let body = "First paragraph ends here.\n\nSecond one **starts** now."
        let run = run(body)
        XCTAssertEqual(run.text, "First paragraph ends here.\nSecond one starts now.")
        let selected = try XCTUnwrap(run.select(range(of: "ends here.\nSecond one starts", in: run.text)))
        XCTAssertEqual(selected.text, "ends here.\nSecond one starts")
        let span = try XCTUnwrap(selected.range)
        XCTAssertEqual((body as NSString).substring(with: span), "ends here.\n\nSecond one **starts")
    }

    func testListMarkersAreShownButNeverQuoted() throws {
        let body = "Two steps:\n\n1. Pull the branch\n2. Run the tests"
        let run = run(body)
        XCTAssertEqual(run.text, "Two steps:\n1. Pull the branch\n2. Run the tests")
        let selected = try XCTUnwrap(run.select(range(of: "the branch\n2. Run", in: run.text)))
        XCTAssertEqual(selected.text, "the branch\nRun")
        let span = try XCTUnwrap(selected.range)
        XCTAssertEqual((body as NSString).substring(with: span), "the branch\n2. Run")
    }

    func testOnlyAMarkerOrALineBreakSelectedIsNoQuote() {
        let run = run("Intro\n\n- item")
        XCTAssertNil(run.select(range(of: "\n● ", in: run.text)))
    }

    /// The same words on both sides of a rule are two runs; each maps to its own place, spaces around them or not.
    func testRepeatedWordsInSeparateRunsMapToTheirOwnPlace() throws {
        for body in ["same\n\n---\n\nsame", "  same  \n\n---\n\n  same  ", "same\r\n\r\n---\r\n\r\nsame\n"] {
            let blocks = MarkdownBlock.located(body).filter { if case .paragraph = $0.block { true } else { false } }
            XCTAssertEqual(blocks.count, 2, body)
            let places = try blocks.map { located -> NSRange? in
                guard case .paragraph(let text) = located.block else { return nil }
                let run = QuoteRun([QuoteRun.Piece(rendered: rendered(text), markdown: text, origin: located.spans)])
                return try XCTUnwrap(run.select(range(of: "same", in: run.text))).range
            }
            let ns = body as NSString
            XCTAssertEqual(places, [ns.range(of: "same"), ns.range(of: "same", options: .backwards)], body.debugDescription)
        }
    }

    func testOneParagraphMatchesTheSingleBlockSelection() throws {
        let body = "Just [one](https://example.com) line"
        let run = run(body)
        let selected = try XCTUnwrap(run.select(range(of: "one line", in: run.text)))
        let single = QuoteSelection.select(range(of: "one line", in: rendered(body)), rendered: rendered(body), markdown: body)
            .inBody(MarkdownBlock.located(body)[0].spans)
        XCTAssertEqual(selected.text, single.text)
        XCTAssertEqual(selected.range, single.range)
    }
}

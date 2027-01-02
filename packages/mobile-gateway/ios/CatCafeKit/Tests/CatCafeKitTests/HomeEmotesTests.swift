import XCTest
@testable import CatCafeKit

final class HomeEmotesTests: XCTestCase {
    /// `text` as the App shows it: each known code drawn as one attachment character holding its code.
    private func drawn(_ text: String) -> NSAttributedString {
        let out = NSMutableAttributedString(string: text)
        for match in HomeEmotes.matches(in: text).reversed() {
            out.replaceCharacters(in: match.range, with: NSAttributedString(
                string: "\u{FFFC}", attributes: [HomeEmotes.codeKey: match.emote.code]))
        }
        return out
    }

    private func rendered(_ markdown: String) -> String {
        let options = AttributedString.MarkdownParsingOptions(interpretedSyntax: .inlineOnlyPreservingWhitespace)
        return String(((try? AttributedString(markdown: markdown, options: options)) ?? AttributedString(markdown)).characters)
    }

    func testTheBundledTableIsTheHostsWithTheIcedCoffeeHidden() throws {
        XCTAssertEqual(HomeEmotes.all.count, 53)
        XCTAssertEqual(HomeEmotes.visible.count, 52)
        XCTAssertEqual(HomeEmotes.emote(code: "[捂脸]")?.id, "facepalm")
        XCTAssertEqual(HomeEmotes.emote(code: "[贴贴]")?.id, "snuggle")
        XCTAssertEqual(HomeEmotes.emote(code: "[不撒手]")?.id, "hold-tight")
        XCTAssertEqual(HomeEmotes.emote(code: "[抱成一团]")?.id, "huddle")
        let iced = try XCTUnwrap(HomeEmotes.emote(code: "[冰美式]"))
        XCTAssertEqual(iced.id, "iced-coffee")
        XCTAssertEqual(iced.secret, true)
        XCTAssertFalse(HomeEmotes.visible.contains(iced))
        XCTAssertEqual(Set(HomeEmotes.all.map(\.id)).count, 53)
    }

    func testOnlyKnownCodesMatchAndAnUnknownBracketStaysWords() {
        let text = "好[捂脸]吧[不认识]，[[贴贴]]和[ 捂脸]"
        let found = HomeEmotes.matches(in: text)
        XCTAssertEqual(found.map(\.emote.id), ["facepalm", "snuggle"])
        XCTAssertEqual(found.map { (text as NSString).substring(with: $0.range) }, ["[捂脸]", "[贴贴]"])
        XCTAssertEqual(HomeEmotes.matches(in: "no brackets"), [])
    }

    func testPlainTextKeepsCodesInBackticksAsWords() {
        let text = "看 `[捂脸]` 和\n```\n[贴贴]\n```\n外面[贴贴]"
        let found = HomeEmotes.plainMatches(in: text)
        XCTAssertEqual(found.count, 1)
        XCTAssertEqual(found.first.map { (text as NSString).substring(with: $0.range) }, "[贴贴]")
        XCTAssertEqual(found.first?.range.location, (text as NSString).range(of: "外面").upperBound)
    }

    func testExpandPutsTheCodesBackAndMovesTheSelection() {
        let shown = drawn("a[捂脸]b[贴贴]c")
        XCTAssertEqual(shown.string, "a\u{FFFC}b\u{FFFC}c")
        // The first emote alone.
        var out = HomeEmotes.expand(shown, range: NSRange(location: 1, length: 1))
        XCTAssertEqual(out.text, "a[捂脸]b[贴贴]c")
        XCTAssertEqual((out.text as NSString).substring(with: out.range), "[捂脸]")
        // From the b to the end, past the second emote.
        out = HomeEmotes.expand(shown, range: NSRange(location: 2, length: 3))
        XCTAssertEqual((out.text as NSString).substring(with: out.range), "b[贴贴]c")
        // Before any emote: unchanged.
        out = HomeEmotes.expand(shown, range: NSRange(location: 0, length: 1))
        XCTAssertEqual(out.range, NSRange(location: 0, length: 1))
        // An empty selection after both.
        out = HomeEmotes.expand(shown, range: NSRange(location: 5, length: 0))
        XCTAssertEqual(out.range, NSRange(location: 11, length: 0))
        // No emotes: the same text and range.
        let none = NSAttributedString(string: "plain")
        XCTAssertEqual(HomeEmotes.expand(none, range: NSRange(location: 1, length: 2)).text, "plain")
    }

    /// A selection over a drawn emote quotes its code and finds the span of the Markdown it came from.
    func testAQuoteOverADrawnEmoteQuotesTheCodeAndItsPlaceInTheMessage() throws {
        let markdown = "我先**认真**看[捂脸]，然后[贴贴]一下"
        let shown = drawn(rendered(markdown))
        let ns = shown.string as NSString
        let from = ns.range(of: "看").location
        let to = ns.range(of: "然后").upperBound
        let (text, range) = HomeEmotes.expand(shown, range: NSRange(location: from, length: to - from))
        let quote = QuoteSelection.select(range, rendered: text, markdown: markdown)
        XCTAssertEqual(quote.text, "看[捂脸]，然后")
        let at = try XCTUnwrap(quote.range)
        XCTAssertEqual((markdown as NSString).substring(with: at), "看[捂脸]，然后")
    }

    /// Across paragraphs: each piece's words are given with their codes, so the run and the view agree.
    func testAQuoteAcrossParagraphsWithEmotesSpansTheBody() throws {
        let body = "第一段[捂脸]结束。\n\n第二段[贴贴]开始。"
        let pieces = MarkdownBlock.located(body).compactMap { located -> QuoteRun.Piece? in
            guard case .paragraph(let text) = located.block else { return nil }
            return QuoteRun.Piece(rendered: rendered(text), markdown: text, origin: located.spans)
        }
        let run = QuoteRun(pieces)
        let shown = drawn(run.text)
        let ns = shown.string as NSString
        let from = ns.range(of: "\u{FFFC}").location
        let to = ns.range(of: "第二段").upperBound + 1
        let (_, range) = HomeEmotes.expand(shown, range: NSRange(location: from, length: to - from))
        let quote = try XCTUnwrap(run.select(range))
        XCTAssertEqual(quote.text, "[捂脸]结束。\n第二段[贴贴]")
        let at = try XCTUnwrap(quote.range)
        XCTAssertEqual((body as NSString).substring(with: at), "[捂脸]结束。\n\n第二段[贴贴]")
    }

    func testAPickedEmoteIsWrittenAtTheCaret() throws {
        let facepalm = try XCTUnwrap(HomeEmotes.emote(code: "[捂脸]"))
        let middle = HomeEmotes.inserting(facepalm, into: "ab", over: NSRange(location: 1, length: 0))
        XCTAssertEqual(middle.text, "a[捂脸]b")
        XCTAssertEqual(middle.caret, 5, "after the code")
        let emoji = HomeEmotes.inserting(facepalm, into: "😀x", over: NSRange(location: 2, length: 0))
        XCTAssertEqual(emoji.text, "😀[捂脸]x", "counted in UTF-16, as the field's selection")
        XCTAssertEqual(emoji.caret, 6)
    }

    func testAPickedEmoteReplacesTheSelectedWords() throws {
        let facepalm = try XCTUnwrap(HomeEmotes.emote(code: "[捂脸]"))
        let picked = HomeEmotes.inserting(facepalm, into: "hello world", over: NSRange(location: 6, length: 5))
        XCTAssertEqual(picked.text, "hello [捂脸]")
        XCTAssertEqual(picked.caret, 10)
    }

    func testASelectionOutsideTheTextWritesAtItsEnd() throws {
        let facepalm = try XCTUnwrap(HomeEmotes.emote(code: "[捂脸]"))
        XCTAssertEqual(HomeEmotes.inserting(facepalm, into: "ab", over: NSRange(location: 5, length: 0)).text, "ab[捂脸]")
        XCTAssertEqual(HomeEmotes.inserting(facepalm, into: "ab", over: NSRange(location: NSNotFound, length: 0)).caret, 6)
    }
}

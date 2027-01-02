import Foundation
import XCTest
@testable import CatCafeKit

/// The desktop's cases (`remark-chat-references.test.ts`), for the file paths the phone draws.
final class ChatReferencesTests: XCTestCase {
    private func inline(_ markdown: String) -> AttributedString {
        let options = AttributedString.MarkdownParsingOptions(interpretedSyntax: .inlineOnlyPreservingWhitespace)
        return try! AttributedString(markdown: markdown, options: options)
    }

    func testWholeCodePathsAndNotShellOrFencedCode() {
        XCTAssertEqual(ChatReferences.candidates(in: "`README` and `cat docs/file.md`\n\n```sh\ndocs/fenced.md\n```"), ["README"])
    }

    func testProsePunctuationStaysOutsideAndPercentNamesStayLiteral() {
        let found = ChatReferences.candidates(in: "入口：docs/report.md。 See docs/another.md. [Guide](docs/My%20Guide.md#L3) and `docs/100%20real.md`.")
        // The link is a link the phone opens as it does today (`WorkspacePath`): its words are not looked up.
        XCTAssertEqual(found, ["docs/report.md", "docs/another.md", "docs/100%20real.md"])
    }

    func testClosingPunctuationAfterAFile() {
        for suffix in ["!", "?", ":", "！", "？", "："] {
            XCTAssertEqual(ChatReferences.candidates(in: "Open notes.md\(suffix) Then 881135a8f8\(suffix)"), ["notes.md"], suffix)
        }
    }

    func testLineAndColumnStayWithTheFile() {
        XCTAssertEqual(ChatReferences.candidates(in: "原稿 `F317-actions.md:42`。看 src/app.ts:12:3，再看 a.md:0"),
                       ["F317-actions.md:42", "src/app.ts:12:3", "a.md"])
    }

    func testADirectoryInCodeAndProse() {
        XCTAssertEqual(ChatReferences.candidates(in: "Open `docs/` here. Or docs/ here."), ["docs/"])
        let located = ChatReferences.locate(in: inline("Open `docs/` here. Or docs/ here."))
        XCTAssertEqual(located.map(\.reference), ["docs/", "docs/"])
    }

    func testAppPagesAddressesAndCommitsAreNotFiles() {
        for body in [
            "原话 /thread/thread_source?message=message_1 。",
            "`/thread/thread_source?message=message_1`",
            "看 /memory?matter=matter_1&entry=entry_2 这条",
            "摘要页（https://arxiv.org/abs/1706.03762）。放到我右边",
            "已推送（`881135a8f8`）",
        ] {
            XCTAssertEqual(ChatReferences.candidates(in: body), [], body)
        }
    }

    func testEachOnceInOrderAcrossBlocksQuotesAndTables() {
        let body = """
        # 改了 docs/a.md

        - 还有 `src/b.ts`
        > 引用里 docs/c.md

        | 文件 | 说明 |
        | --- | --- |
        | docs/d.md | 又一个 docs/a.md |
        """
        XCTAssertEqual(ChatReferences.candidates(in: body), ["docs/a.md", "src/b.ts", "docs/c.md", "docs/d.md"])
    }

    func testLocatedRangesPointAtTheShownWords() {
        let shown = inline("入口（docs/report.md），**粗体** `README` 和 [说明](docs/notes.md) notes.md!")
        let words = String(shown.characters) as NSString
        let located = ChatReferences.locate(in: shown)
        XCTAssertEqual(located.map(\.reference), ["docs/report.md", "README", "notes.md"])
        XCTAssertEqual(located.map { words.substring(with: $0.range) }, ["docs/report.md", "README", "notes.md"])
    }

    func testWordsSplitByEmphasisAreOneProse() {
        // Bold next to a path is its own run; the prose around it is read as one text, as the desktop's text node is.
        let located = ChatReferences.locate(in: inline("**看** docs/x.md 和 *y*"))
        XCTAssertEqual(located.map(\.reference), ["docs/x.md"])
    }

    func testTargetAndPreviewDecode() throws {
        let results = try JSONDecoder().decode(ChatReferenceResults.self, from: Data("""
        {"results":[
          {"reference":"docs/a.md:12","target":{"kind":"file","name":"a.md","directory":"docs/","line":12,"mime":"text/markdown","size":2048,"modifiedAt":"2027-01-01T10:00:00.000Z"}},
          {"reference":"docs/gone.md","target":{"kind":"missing"}},
          {"reference":"README","target":null}
        ]}
        """.utf8))
        XCTAssertEqual(results.results.map(\.target?.kind), [.file, .missing, nil])
        XCTAssertEqual(results.results[0].target?.directory, "docs/")
        let preview = try JSONDecoder().decode(ChatReferencePreview.self, from: Data("""
        {"kind":"file","name":"a.ts","directory":"src/","line":30,"mime":"text/plain","size":9000,"modifiedAt":"2027-01-01T10:00:00.000Z",
         "lineCount":400,"preview":{"startLine":10,"lines":["a","b"],"truncated":true}}
        """.utf8))
        XCTAssertEqual(preview.preview?.startLine, 10)
        XCTAssertNil(preview.reason)
    }
}

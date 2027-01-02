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

    /// A `+` in a path (`GatewayClient+References.swift`) reaches the gateway as a `+`: it reads the query as a form
    /// (`URLSearchParams`), where a bare `+` is a space, and would not find that path in the message.
    func testAPlusInAPathReachesTheGatewayAsAPlus() async throws {
        defer { StubProtocol.reset() }
        StubProtocol.answer(status: 200, body: #"{"kind":"file","name":"GatewayClient+References.swift","directory":"Sources/","line":12}"#)
        let endpoint = GatewayEndpoint(host: nil, ip: "127.0.0.1", port: 8743, fingerprint: String(repeating: "ab", count: 32))
        let client = GatewayClient(endpoint: endpoint, deviceKey: "mgk_demo_key", protocolClasses: [StubProtocol.self])
        let reference = "Sources/GatewayClient+References.swift:12"
        _ = try await client.referencePreview(conversationId: "thread_demo_main", messageId: "msg_demo", reference: reference)
        let query = try XCTUnwrap(StubProtocol.recorded.first?.encodedQuery)
        let value = try XCTUnwrap(query.split(separator: "=", maxSplits: 1).last)
        XCTAssertEqual(String(value).replacingOccurrences(of: "+", with: " ").removingPercentEncoding, reference)
    }

    /// A text file's preview shows its lines, or says why none came: the named line is past the end of a file that got
    /// shorter (line 150 of 20), or the first line alone is longer than the gateway sends (`#527`'s answers for both).
    func testWhatAPreviewShows() {
        func preview(line: Int?, count: Int?, _ lines: ChatReferencePreview.Lines?) -> ChatReferencePreview {
            ChatReferencePreview(kind: .file, name: "app.ts", line: line, lineCount: count, preview: lines)
        }
        let some = ChatReferencePreview.Lines(startLine: 130, lines: ["a", "b"], truncated: true)
        let empty = ChatReferencePreview.Lines(startLine: 1, lines: [], truncated: false)
        XCTAssertEqual(preview(line: 150, count: 200, some).shown, .lines(some))
        XCTAssertEqual(preview(line: 150, count: 20, .init(startLine: 130, lines: [], truncated: true)).shown, .pastEnd(line: 150))
        XCTAssertEqual(preview(line: nil, count: 1, .init(startLine: 1, lines: [], truncated: true)).shown, .tooLong)
        XCTAssertEqual(preview(line: nil, count: 0, empty).shown, .lines(empty))
        XCTAssertNil(preview(line: nil, count: nil, nil).shown)
    }

    /// Which lines are shown, when they are not the whole file; never a range that runs backwards.
    func testTheShownRange() {
        XCTAssertEqual(ChatReferencePreview.Lines(startLine: 130, lines: Array(repeating: "x", count: 71), truncated: true).shownRange(of: 200), 130...200)
        XCTAssertEqual(ChatReferencePreview.Lines(startLine: 1, lines: ["a"], truncated: true).shownRange(of: 5), 1...1)
        XCTAssertNil(ChatReferencePreview.Lines(startLine: 1, lines: ["a", "b"], truncated: false).shownRange(of: 2))
        XCTAssertNil(ChatReferencePreview.Lines(startLine: 130, lines: [], truncated: true).shownRange(of: 20))
        XCTAssertNil(ChatReferencePreview.Lines(startLine: 1, lines: [], truncated: true).shownRange(of: 1))
    }

    /// The desktop away for now (no line, or its workspace restarting) is asked again; a refusal is not.
    func testTheDesktopAwayIsAskedAgain() {
        XCTAssertTrue(GatewayError.unreachable("no route").isDesktopAway)
        XCTAssertTrue(GatewayError.http(status: 503, code: "workspace_unavailable", message: nil).isDesktopAway)
        XCTAssertFalse(GatewayError.http(status: 404, code: "not_found", message: nil).isDesktopAway)
        XCTAssertFalse(GatewayError.http(status: 403, code: "file_access_denied", message: nil).isDesktopAway)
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

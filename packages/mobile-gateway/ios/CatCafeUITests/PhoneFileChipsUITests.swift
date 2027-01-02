import XCTest

/// File paths in a cat's reply (Task 640 ⑨): the ones the Mac found are drawn as the desktop's small tags, the rest stay
/// words; a tap opens a read-only preview, the named line marked; what cannot be shown says why. The made-up project is
/// DevMock's `references_fixture.py`. A copy or a quote of a tag gives the path back through the same character emotes
/// use (`HomeEmotes.codeKey`, HomeEmotesTests).
final class PhoneFileChipsUITests: XCTestCase {
    private let app = XCUIApplication()
    private var mock: MockGateway!
    private var env: [String: String] { ProcessInfo.processInfo.environment }
    private static let conversation = "thread_demo_reading"

    func testFoundPathsAreTagsAndOpenAtTheirLine() throws {
        try launch()
        let text = "src/app.ts:150 is where it starts.\n\nAlso `README`, docs/, assets/logo.png, docs/gone.md and other.md here.\n\n"
            + "| File | Note |\n| --- | --- |\n| docs/report.md | weekly |"
        let before = mock.lastSeq()
        let id = try plant(text)
        open(Self.conversation)

        let first = messageText("is where it starts")
        waitForValue(first, containing: "\u{FFFC} is where it starts.")
        // Found ones are tags; other.md is not in the project and is no path written out, so it stays words.
        waitForValue(messageText("and other.md here"), containing: "Also \u{FFFC}, \u{FFFC}, \u{FFFC}, \u{FFFC} and other.md here.")
        let asked = mock.requests(since: before).first { $0.method == "POST" && $0.path.hasSuffix("/messages/\(id)/references") }
        XCTAssertEqual(asked?.body?["references"] as? [String],
                       ["src/app.ts:150", "README", "docs/", "assets/logo.png", "docs/gone.md", "other.md", "docs/report.md"],
                       "asked once, in order, with the reply's own words")
        try shot("file-chips-reply")

        let opened = mock.lastSeq()
        tapStart(of: first)
        let name = element("filePreviewName")
        wait(name)
        XCTAssertTrue(name.label.contains("app.ts"), name.label)
        XCTAssertEqual(element("filePreviewDirectory").label, "src/")
        let marked = element("filePreviewMarkedLine")
        wait(marked)
        let inView = expectation(for: NSPredicate(format: "hittable == true"), evaluatedWith: marked)
        XCTAssertEqual(XCTWaiter().wait(for: [inView], timeout: 5), .completed, "the named line is in view")
        XCTAssertTrue(element("filePreviewWindow").label.contains("130–200 of 200"), element("filePreviewWindow").label)
        XCTAssertTrue(element("filePreviewFacts").label.contains("200 lines"), element("filePreviewFacts").label)
        let read = mock.requests(since: opened).first { $0.method == "GET" && $0.path.contains("/messages/\(id)/references/preview") }
        XCTAssertTrue(read?.path.contains("reference=src/app.ts:150") == true, read?.path ?? "no preview read")
        try shot("file-chips-preview-line")
    }

    /// A Markdown file reads as Markdown without its front matter; a folder, a file that is not text and a gone path say
    /// what they are. A link to a file in the words opens the same preview. Each reply arrives on its own, the newest, so
    /// its tag is on the screen when it is tapped.
    func testEachKindSaysWhatItIs() throws {
        try launch()
        open(Self.conversation)

        try plant("docs/report.md is the report.")
        let report = messageText("is the report")
        waitForValue(report, containing: "\u{FFFC} is the report.")
        tapStart(of: report)
        wait(element("filePreviewMarkdown"))
        wait(app.staticTexts["Weekly report"])
        XCTAssertFalse(app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "owner: demo")).firstMatch.exists,
                       "the front matter is not shown")
        try shot("file-chips-preview-markdown")
        close()

        for (text, words, says, label) in [("docs/ holds the notes.", "holds the notes", "A folder", "folder"),
                                           ("assets/logo.png is the logo.", "is the logo", "opens on the desktop", "binary"),
                                           ("docs/gone.md was moved.", "was moved", "could not be found", "gone")] {
            try plant(text)
            let shown = messageText(words)
            waitForValue(shown, containing: "\u{FFFC} \(words)")
            tapStart(of: shown)
            let reason = element("filePreviewReason")
            wait(reason)
            XCTAssertTrue(reason.label.contains(says), "\(label): \(reason.label)")
            try shot("file-chips-preview-\(label)")
            close()
        }

        try plant("[The guide](docs/report.md#L3) has a table.")
        let link = app.links["The guide"]
        wait(link)
        link.tap()
        wait(element("filePreviewMarkedLine"))
        XCTAssertTrue(element("filePreviewName").label.contains("report.md"))
        try shot("file-chips-preview-link")
    }

    /// The desktop away: the preview says so and reads again on Retry.
    func testAPreviewThatFailsSaysWhyAndRetries() throws {
        try launch()
        try plant("src/app.ts:12 is the setup.")
        open(Self.conversation)
        let words = messageText("is the setup")
        waitForValue(words, containing: "\u{FFFC} is the setup.")
        mock.call("POST", "dev/reference-preview-fail", body: ["statuses": [503]])
        tapStart(of: words)
        let reason = element("filePreviewReason")
        wait(reason)
        XCTAssertTrue(reason.label.contains("can't be reached"), reason.label)
        try shot("file-chips-preview-unreachable")
        element("filePreviewRetry").tap()
        wait(element("filePreviewMarkedLine"))
    }

    /// In a list and in the largest text the tags keep their size beside the words, and no word is cut off.
    func testTagsInAListAtTheLargestText() throws {
        try launch(size: "UICTContentSizeCategoryAccessibilityXL")
        try plant("- src/app.ts:150 starts it\n- `README` explains it\n  and goes on to a second line that wraps")
        open(Self.conversation)
        let list = messageText("starts it")
        waitForValue(list, containing: "\u{FFFC} starts it")
        waitForValue(list, containing: "\u{FFFC} explains it")
        try shot("file-chips-list-large-text")
        // The tag stands after the list's marker.
        tapStart(of: list, dx: 90, dy: 24)
        wait(element("filePreviewMarkedLine"))
        try shot("file-chips-preview-large-text")
    }

    // MARK: Helpers

    @discardableResult
    private func plant(_ text: String) throws -> String {
        let planted = mock.call("POST", "dev/new-message", body: ["conversationId": Self.conversation, "text": text]) as? [String: String]
        return try XCTUnwrap(planted?["id"])
    }

    private func launch(size: String? = nil) throws {
        continueAfterFailure = false
        guard let link = env["CATCAFE_PAIR_LINK"], !link.isEmpty else { throw XCTSkip("Requires the local DevMock") }
        mock = try XCTUnwrap(MockGateway(link: link))
        app.launchArguments = ["-AppleLanguages", "(en)", "-AppleLocale", "en_US"]
        if let size { app.launchArguments += ["-UIPreferredContentSizeCategoryName", size] }
        app.launchEnvironment["CATCAFE_UI_LANGUAGE"] = "en"
        app.launch()
        if element("pairLinkField").waitForExistence(timeout: 4) {
            app.open(try XCTUnwrap(URL(string: link)))
            if app.buttons["pairConnect"].waitForExistence(timeout: 5) { app.buttons["pairConnect"].tap() }
        }
        wait(element("star-thread_demo_main"), seconds: 20)
    }

    private func open(_ id: String) {
        let star = element("star-\(id)")
        wait(star)
        for _ in 0..<6 where !star.isHittable { app.swipeUp() }
        star.tap()
        wait(element("composerField"))
    }

    /// A tap on the first tag of some words: each planted reply starts with one, at its first line's start.
    private func tapStart(of words: XCUIElement, dx: CGFloat = 24, dy: CGFloat = 12) {
        for _ in 0..<4 where !words.isHittable { app.swipeUp() }
        words.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: dx, dy: dy)).tap()
    }

    /// The sheet opens half high: a tap above it puts it away.
    private func close() {
        app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.08)).tap()
        let gone = expectation(for: NSPredicate(format: "exists == false"), evaluatedWith: element("filePreviewName"))
        XCTAssertEqual(XCTWaiter().wait(for: [gone], timeout: 5), .completed, "the preview closes")
    }

    private func element(_ id: String) -> XCUIElement {
        app.descendants(matching: .any).matching(identifier: id).firstMatch
    }

    private func messageText(_ words: String) -> XCUIElement {
        app.textViews.matching(NSPredicate(format: "value CONTAINS %@", words)).firstMatch
    }

    private func wait(_ e: XCUIElement, seconds: TimeInterval = 12, file: StaticString = #filePath, line: UInt = #line) {
        XCTAssertTrue(e.waitForExistence(timeout: seconds), "Expected \(e)", file: file, line: line)
    }

    private func waitForValue(_ e: XCUIElement, containing words: String, file: StaticString = #filePath, line: UInt = #line) {
        let found = expectation(for: NSPredicate(format: "value CONTAINS %@", words), evaluatedWith: e)
        XCTAssertEqual(XCTWaiter().wait(for: [found], timeout: 15), .completed,
                       "\(String(describing: e.value)) lacks \(words)", file: file, line: line)
    }

    private func shot(_ label: String) throws {
        guard let directory = env["CATCAFE_SCREENSHOT_DIR"] else { return }
        let file = URL(fileURLWithPath: directory).appendingPathComponent(label + ".png")
        try XCUIScreen.main.screenshot().pngRepresentation.write(to: file)
    }
}

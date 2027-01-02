import XCTest

/// What a cat did before it answered, and file links (Task 640, and the one grey line of 01-01): thinking is first in
/// what 「Worked for 34s」 opens, or folds to a line of its own 「Thinking」 with the start of the text where the cat ran
/// nothing, above the words in both presentations; a tap on a file link says the file opens on the desktop and offers its path. Pictures are taken
/// before each check, so a run on the old app gives the before pictures.
final class PhoneThinkingUITests: XCTestCase {
    private let app = XCUIApplication()
    private var mock: MockGateway!
    private var env: [String: String] { ProcessInfo.processInfo.environment }

    private func element(_ id: String) -> XCUIElement {
        app.descendants(matching: .any).matching(identifier: id).firstMatch
    }

    /// Words of a message body: a selectable text view, or plain text where the body cannot be selected.
    private func messageText(_ words: String) -> XCUIElement {
        let types = [XCUIElement.ElementType.textView.rawValue, XCUIElement.ElementType.staticText.rawValue]
        return app.descendants(matching: .any)
            .matching(NSPredicate(format: "elementType IN %@ AND (value CONTAINS %@ OR label CONTAINS %@)", types, words, words))
            .firstMatch
    }

    private func wait(_ e: XCUIElement, seconds: TimeInterval = 12, file: StaticString = #filePath, line: UInt = #line) {
        XCTAssertTrue(e.waitForExistence(timeout: seconds), "Expected \(e)", file: file, line: line)
    }

    private func shot(_ label: String) throws {
        guard let directory = env["CATCAFE_SCREENSHOT_DIR"] else { return }
        let file = URL(fileURLWithPath: directory).appendingPathComponent(label + ".png")
        try XCUIScreen.main.screenshot().pngRepresentation.write(to: file)
    }

    private func launch() throws {
        continueAfterFailure = false
        guard let link = env["CATCAFE_PAIR_LINK"] else { throw XCTSkip("Requires the local DevMock") }
        mock = try XCTUnwrap(MockGateway(link: link))
        app.launchArguments = ["-AppleLanguages", "(en)", "-AppleLocale", "en_US"]
        app.launchEnvironment["CATCAFE_UI_LANGUAGE"] = "en"
        app.launch()
        if element("pairLinkField").waitForExistence(timeout: 3) {
            app.open(try XCTUnwrap(URL(string: link)))
            if app.buttons["pairConnect"].waitForExistence(timeout: 4) { app.buttons["pairConnect"].tap() }
        }
        wait(element("star-thread_demo_main"), seconds: 20)
    }

    private func says(_ conversationId: String, _ text: String, thinking: String? = nil, earlier: [String]? = nil) throws -> String {
        var body: [String: Any] = ["conversationId": conversationId, "text": text]
        if let thinking { body["thinking"] = thinking }
        if let earlier { body["earlier"] = earlier }
        let answer = try XCTUnwrap(mock.call("POST", "dev/says", body: body) as? [String: String])
        return try XCTUnwrap(answer["message"])
    }

    private let thought = "First look at how the demo file is laid out.\n\nThen decide which part to change, and check the tests still pass."

    func testThinkingSitsFirstInWhatTheGreyLineOpens() throws {
        try launch()
        let id = try says("thread_demo_main", "Changed it; the demo tests pass.", thinking: thought, earlier: ["Reading the demo file first."])
        element("star-thread_demo_main").tap()
        wait(messageText("Changed it; the demo tests pass."))
        let line = app.buttons["process-" + id]
        wait(line)
        XCTAssertTrue(line.label.hasPrefix("Worked for "), line.label)
        try shot("640B-process-closed")
        XCTAssertFalse(element("thinkingText-" + id).exists, "folded until he taps it")
        XCTAssertFalse(messageText("Reading the demo file first.").exists, "what it said on the way is behind the line too")
        let top = line.frame.minY
        line.tap()
        wait(element("thinkingText-" + id))
        let said = messageText("Reading the demo file first.")
        wait(said)
        XCTAssertLessThan(element("thinkingText-" + id).frame.minY, said.frame.minY)
        XCTAssertEqual(line.frame.minY, top, accuracy: 4, "it opens where it stands")
        try shot("640B-process-open")
        XCTAssertFalse(element("processFold-" + id).exists, "little enough to fold from the top")
        line.tap()
        XCTAssertTrue(element("thinkingText-" + id).waitForNonExistence(timeout: 5))
    }

    func testWithoutStepsThinkingHasALineOfItsOwn() throws {
        try launch()
        let id = try says("thread_demo_main", "Done, nothing to run.", thinking: thought)
        element("star-thread_demo_main").tap()
        wait(messageText("Done, nothing to run."))
        _ = element("thinking-" + id).waitForExistence(timeout: 8)
        try shot("640B-thinking-alone")
        wait(element("thinking-" + id))
        XCTAssertFalse(element("process-" + id).exists)
    }

    func testThePlainPresentationShowsThinkingAboveTheWords() throws {
        try launch()
        let long = (1...8).map { "Step \($0) of a longer made-up thought." }.joined(separator: "\n")
        let id = try says("thread_demo_cards", "The card rules are updated.", thinking: long)
        element("star-thread_demo_cards").tap()
        let words = messageText("The card rules are updated.")
        wait(words)
        let row = element("thinking-" + id)
        _ = row.waitForExistence(timeout: 8)
        try shot("640B-thinking-plain")
        wait(row)
        XCTAssertLessThan(row.frame.minY, words.frame.minY, "above the words, where a reply's process always is")
        row.tap()
        let fold = element("thinkingFold-" + id)
        wait(fold)
        XCTAssertEqual(fold.label, "Collapse")
        fold.tap()
        XCTAssertFalse(element("thinkingText-" + id).exists)
    }

    /// Task 640 ⑨: a file link in a cat's reply opens the file's read-only preview at its line, and copies its path.
    func testAFileLinkOpensItsPreviewAndCopiesItsPath() throws {
        try launch()
        _ = try says("thread_demo_cards", "The rule is in [the demo doc](docs/demo.md#L12) now.")
        element("star-thread_demo_cards").tap()
        let link = app.links["the demo doc"]
        wait(link)
        link.tap()
        let name = element("filePreviewName")
        _ = name.waitForExistence(timeout: 6)
        try shot("640B-file-link-sheet")
        wait(name)
        XCTAssertEqual(name.label, "demo.md:12")
        wait(element("filePreviewMarkedLine"))
        let copy = element("filePreviewCopy")
        XCTAssertTrue(copy.label.contains("Copy path"), copy.label)
        copy.tap()
        let copied = expectation(for: NSPredicate(format: "label CONTAINS %@", "Copied"), evaluatedWith: copy)
        XCTAssertEqual(XCTWaiter().wait(for: [copied], timeout: 5), .completed, copy.label)
    }
}

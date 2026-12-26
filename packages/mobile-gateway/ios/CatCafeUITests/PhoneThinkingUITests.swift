import XCTest

/// What a cat thought, and file links, as the desktop shows them (Task 640): thinking folds to one line 「Thinking」 with
/// the start of the text, first in the process card or where it would be, and under the words in the plain
/// presentation; a tap on a file link says the file opens on the desktop and offers its path. Pictures are taken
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

    func testThinkingSitsFirstInTheProcessCardAndOpensWhole() throws {
        try launch()
        let id = try says("thread_demo_main", "Changed it; the demo tests pass.", thinking: thought, earlier: ["Reading the demo file first."])
        element("star-thread_demo_main").tap()
        wait(messageText("Changed it; the demo tests pass."))
        let row = element("thinking-" + id)
        _ = row.waitForExistence(timeout: 8)
        try shot("640B-thinking-card-closed")
        wait(row)
        XCTAssertTrue(element("process-" + id).exists)
        XCTAssertTrue(row.label.contains("Thinking"), row.label)
        XCTAssertTrue(row.label.contains("First look at how the demo file"), row.label)
        XCTAssertFalse(element("thinkingText-" + id).exists, "folded until he taps it")
        row.tap()
        wait(element("thinkingText-" + id))
        try shot("640B-thinking-card-open")
        XCTAssertFalse(element("thinkingFold-" + id).exists, "a short thought has no second fold button")
    }

    func testWithoutAProcessCardThinkingHasALineOfItsOwn() throws {
        try launch()
        let id = try says("thread_demo_main", "Done, nothing to run.", thinking: thought)
        element("star-thread_demo_main").tap()
        wait(messageText("Done, nothing to run."))
        _ = element("thinking-" + id).waitForExistence(timeout: 8)
        try shot("640B-thinking-alone")
        wait(element("thinking-" + id))
        XCTAssertFalse(element("process-" + id).exists)
    }

    func testThePlainPresentationShowsThinkingUnderTheWords() throws {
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
        XCTAssertGreaterThan(row.frame.minY, words.frame.minY, "under the words, as the desktop's plain reply")
        row.tap()
        let fold = element("thinkingFold-" + id)
        wait(fold)
        XCTAssertEqual(fold.label, "Collapse")
        fold.tap()
        XCTAssertFalse(element("thinkingText-" + id).exists)
    }

    func testAFileLinkSaysItOpensOnTheDesktopAndCopiesItsPath() throws {
        try launch()
        _ = try says("thread_demo_cards", "The rule is in [the demo doc](docs/demo.md#L12) now.")
        element("star-thread_demo_cards").tap()
        let link = app.links["the demo doc"]
        wait(link)
        link.tap()
        let reference = element("workspacePathReference")
        _ = reference.waitForExistence(timeout: 6)
        try shot("640B-file-link-sheet")
        wait(reference)
        XCTAssertEqual(reference.label, "docs/demo.md:12")
        wait(app.staticTexts["Files in the workspace open on the desktop."])
        let copy = element("workspacePathCopy")
        XCTAssertTrue(copy.label.contains("Copy path"), copy.label)
        copy.tap()
        let copied = expectation(for: NSPredicate(format: "label CONTAINS %@", "Copied"), evaluatedWith: copy)
        XCTAssertEqual(XCTWaiter().wait(for: [copied], timeout: 5), .completed, copy.label)
    }
}

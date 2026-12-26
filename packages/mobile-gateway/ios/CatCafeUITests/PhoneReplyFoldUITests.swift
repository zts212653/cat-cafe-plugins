import XCTest

/// Long replies, quotes and the offline bar drawn as the desktop draws them (Task 640): a reply over 20 lines folds to
/// 320 points under 「Show more (+N lines)」, a quote draws what is inside it, and the offline bar keeps its dot and
/// Retry on the first line. Pictures are taken before each check, so a run on the old app gives the before pictures.
final class PhoneReplyFoldUITests: XCTestCase {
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

    private func launch(textSize: String? = nil) throws {
        continueAfterFailure = false
        guard let link = env["CATCAFE_PAIR_LINK"] else { throw XCTSkip("Requires the local DevMock") }
        mock = try XCTUnwrap(MockGateway(link: link))
        app.launchArguments = ["-AppleLanguages", "(en)", "-AppleLocale", "en_US"]
            + (textSize.map { ["-UIPreferredContentSizeCategoryName", $0] } ?? [])
        app.launchEnvironment["CATCAFE_UI_LANGUAGE"] = "en"
        app.launch()
        if element("pairLinkField").waitForExistence(timeout: 3) {
            app.open(try XCTUnwrap(URL(string: link)))
            if app.buttons["pairConnect"].waitForExistence(timeout: 4) { app.buttons["pairConnect"].tap() }
        }
        wait(element("star-thread_demo_main"), seconds: 20)
    }

    private func says(_ conversationId: String, _ text: String) throws -> String {
        let answer = try XCTUnwrap(mock.call("POST", "dev/says", body: ["conversationId": conversationId, "text": text]) as? [String: String])
        return try XCTUnwrap(answer["message"])
    }

    /// 30 lines, each its own paragraph-free line, so the desktop counts 30 and hides 10.
    private let thirtyLines = (1...30).map { "Line \($0) of a long made-up reply." }.joined(separator: "\n")

    func testALongReplyFoldsUnderShowMoreInTheLeadPresentation() throws {
        try launch()
        let id = try says("thread_demo_main", thirtyLines)
        element("star-thread_demo_main").tap()
        wait(messageText("Line 1 of a long"))
        let fold = element("bodyFold-" + id)
        _ = fold.waitForExistence(timeout: 8)
        try shot("640A-fold-lead-closed")
        wait(fold)
        XCTAssertEqual(fold.label, "Show more (+10 lines)")
        fold.tap()
        XCTAssertEqual(fold.label, "Show less")
        try shot("640A-fold-lead-open")
        fold.tap()
        XCTAssertEqual(fold.label, "Show more (+10 lines)")
    }

    func testALongReplyFoldsInThePlainPresentationAndAShortOneDoesNot() throws {
        try launch()
        let long = try says("thread_demo_cards", thirtyLines)
        let short = try says("thread_demo_cards", (1...20).map { "Short line \($0)." }.joined(separator: "\n"))
        element("star-thread_demo_cards").tap()
        wait(messageText("Line 1 of a long"))
        _ = element("bodyFold-" + long).waitForExistence(timeout: 8)
        try shot("640A-fold-plain-closed")
        wait(element("bodyFold-" + long))
        XCTAssertFalse(element("bodyFold-" + short).exists, "20 lines stay whole, as on the desktop")
    }

    func testAQuoteDrawsItsListInside() throws {
        try launch()
        _ = try says("thread_demo_main", "Before the quote.\n\n> The quoted sentence.\n>\n> - first quoted item\n> - second quoted item\n\nAfter the quote.")
        element("star-thread_demo_main").tap()
        wait(messageText("first quoted item"))
        try shot("640A-quote")
        // The list inside is drawn as a list, not as one run of text with its dashes in it.
        XCTAssertFalse(messageText("- first quoted item").exists)
        XCTAssertFalse(messageText("> The quoted").exists)
    }

    func testTheOfflineBarKeepsItsDotAndRetryOnTheFirstLine() throws {
        try launch(textSize: "UICTContentSizeCategoryAccessibilityM")
        element("star-thread_demo_main").tap()
        mock.call("POST", "dev/no-mac", body: ["seconds": 40])
        let bar = element("offlineBar")
        wait(bar, seconds: 20)
        try shot("640A-offline-two-lines")
        let retry = bar.buttons.firstMatch
        wait(retry)
        // With the second line (why the Mac is not answering), 「Retry」 stays by the first line: its middle above where
        // that line starts, not halfway down the bar. (The bar's own frame read back narrower than the bar on iOS 27.2.)
        let why = app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", "The Mac may be asleep")).firstMatch
        wait(why)
        XCTAssertLessThan(retry.frame.midY, why.frame.minY, "retry \(retry.frame) why \(why.frame)")
    }
}

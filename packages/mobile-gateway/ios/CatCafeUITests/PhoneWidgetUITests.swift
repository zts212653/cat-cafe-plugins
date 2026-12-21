import XCTest

/// A cat's HTML widget shows on the phone as on the desktop: its page runs (a button changes the page's own words), the
/// box opens at the asked height and a page past 720 folds with 「展开完整内容」; the page is read when it is shown.
final class PhoneWidgetUITests: XCTestCase {
    private let app = XCUIApplication()
    private var mock: MockGateway!
    private var env: [String: String] { ProcessInfo.processInfo.environment }

    private func element(_ id: String) -> XCUIElement {
        app.descendants(matching: .any).matching(identifier: id).firstMatch
    }

    private func pageText(_ words: String) -> XCUIElement {
        app.webViews.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", words)).firstMatch
    }

    private func wait(_ e: XCUIElement, seconds: TimeInterval = 15, file: StaticString = #filePath, line: UInt = #line) {
        XCTAssertTrue(e.waitForExistence(timeout: seconds), "Expected \(e)", file: file, line: line)
    }

    /// Scrolls the conversation up until `e` can be tapped.
    private func reveal(_ e: XCUIElement, file: StaticString = #filePath, line: UInt = #line) {
        for _ in 0..<8 where !(e.exists && e.isHittable) { app.swipeDown() }
        XCTAssertTrue(e.isHittable, "Could not reach \(e)", file: file, line: line)
    }

    private func shot(_ label: String) throws {
        guard let directory = env["CATCAFE_SCREENSHOT_DIR"] else { return }
        let file = URL(fileURLWithPath: directory).appendingPathComponent(label + ".png")
        try XCUIScreen.main.screenshot().pngRepresentation.write(to: file)
    }

    private func requestedPaths() -> [String] {
        let answer = mock.call("GET", "dev/requests?since=0") as? [String: Any]
        return (answer?["requests"] as? [[String: Any]] ?? []).compactMap { $0["path"] as? String }
    }

    func testWidgetsRunAndFoldAsTheDesktopShowsThem() throws {
        continueAfterFailure = false
        guard let link = env["CATCAFE_PAIR_LINK"] else { throw XCTSkip("Requires the local DevMock") }
        mock = try XCTUnwrap(MockGateway(link: link))
        mock.call("POST", "dev/inbox-arrival", body: ["reset": true])
        let seeded = try XCTUnwrap(mock.call("POST", "dev/widgets", body: [:]) as? [String: String])
        let short = try XCTUnwrap(seeded["short"]), tall = try XCTUnwrap(seeded["tall"])
        app.launchArguments = ["-AppleLanguages", "(zh-Hans,en)", "-AppleLocale", "zh_CN"]
        app.launchEnvironment["CATCAFE_UI_LANGUAGE"] = "zh"
        app.launch()
        if element("pairLinkField").waitForExistence(timeout: 3) {
            app.open(try XCTUnwrap(URL(string: link)))
            if app.buttons["pairConnect"].waitForExistence(timeout: 4) { app.buttons["pairConnect"].tap() }
        }
        wait(element("star-thread_demo_main"), seconds: 20)
        element("star-thread_demo_main").tap()

        // The tall page folds at 720 with the desktop's words.
        wait(element("widget-widget_tall"))
        let expand = element("widgetExpand-widget_tall")
        wait(expand)
        XCTAssertEqual(expand.label, "展开完整内容")
        try shot("widgets-open")

        // The short page's own script runs: its button changes its words.
        let more = app.webViews.buttons["示例：再读一篇"]
        wait(more)
        reveal(more)
        XCTAssertTrue(pageText("示例：今天读了 3 篇").exists)
        more.tap()
        wait(pageText("示例：今天读了 4 篇"), seconds: 5)

        // Each page was read when its widget showed, by message and block.
        let paths = requestedPaths()
        XCTAssertTrue(paths.contains("/v1/conversations/thread_demo_main/messages/\(short)/widgets/widget_reading"), "\(paths.suffix(8))")
        XCTAssertTrue(paths.contains("/v1/conversations/thread_demo_main/messages/\(tall)/widgets/widget_tall"), "\(paths.suffix(8))")

        // Opened in full, the fold says so and offers to close.
        for _ in 0..<8 where !(expand.exists && expand.isHittable) { app.swipeUp() }
        expand.tap()
        wait(element("widgetExpand-widget_tall"))
        XCTAssertEqual(element("widgetExpand-widget_tall").label, "收起完整内容")
        for _ in 0..<6 where !pageText("示例：最底下").isHittable { app.swipeUp() }
        XCTAssertTrue(pageText("示例：最底下").exists)
        try shot("widgets-expanded")
    }
}

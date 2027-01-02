import XCTest

/// The family of a conversation (F124): the planet by its name opens a map with the conversation that opened it on the
/// left and what it opened on the right. One tap on the map goes there, whatever screen he came from.
///
///   python3 DevMock/mock_gateway.py
///   TEST_RUNNER_CATCAFE_PAIR_LINK='catcafe://pair?...' xcodebuild test -only-testing:CatCafeUITests/PhoneThreadParentUITests ...
final class PhoneThreadParentUITests: XCTestCase {
    private let app = XCUIApplication()
    private let leaf = "thread_demo_cards_night"
    private var env: [String: String] { ProcessInfo.processInfo.environment }

    private func element(_ id: String) -> XCUIElement {
        app.descendants(matching: .any).matching(identifier: id).firstMatch
    }

    private func must(_ e: XCUIElement, file: StaticString = #filePath, line: UInt = #line) {
        XCTAssertTrue(e.waitForExistence(timeout: 12), "missing \(e)", file: file, line: line)
    }

    private func at(_ title: String, file: StaticString = #filePath, line: UInt = #line) {
        let header = element("conversationHeader")
        let there = expectation(for: NSPredicate(format: "label BEGINSWITH %@", title), evaluatedWith: header)
        XCTAssertEqual(XCTWaiter().wait(for: [there], timeout: 12), .completed, "not at \(title): \(header.label)", file: file, line: line)
    }

    private func openMap(from id: String, file: StaticString = #filePath, line: UInt = #line) {
        must(element(id), file: file, line: line)
        element(id).tap()
        must(element("familyMap"), file: file, line: line)
        sleep(1)
    }

    private func shot(_ label: String) throws {
        guard let directory = env["CATCAFE_SCREENSHOT_DIR"] else { return }
        sleep(1)
        let file = URL(fileURLWithPath: directory).appendingPathComponent(label + ".png")
        try XCUIScreen.main.screenshot().pngRepresentation.write(to: file)
    }

    private func launch(language: String) throws {
        continueAfterFailure = false
        guard let link = env["CATCAFE_PAIR_LINK"] else { throw XCTSkip("Requires the local DevMock") }
        // The desktop's picture when the mock has one, whatever an earlier test chose in Settings.
        app.launchArguments = ["-AppleLanguages", "(zh-Hans,en)", "-AppleLocale", "zh_CN", "-background.choice", "desktop"]
        app.launchEnvironment["CATCAFE_UI_LANGUAGE"] = language
        app.launchEnvironment["CATCAFE_PAIR_LINK"] = link
        app.launch()
        if element("pairLinkField").waitForExistence(timeout: 3) {
            app.open(try XCTUnwrap(URL(string: link)))
            if app.buttons["pairConnect"].waitForExistence(timeout: 4) { app.buttons["pairConnect"].tap() }
        }
        XCTAssertTrue(element("star-thread_demo_main").waitForExistence(timeout: 20))
    }

    /// Straight into a sub-thread's sub-thread from the list of all conversations: the system's back leads home, not up.
    func testFromAnywhereTheMapLeadsOneLevelUp() throws {
        try launch(language: "en")
        app.buttons["drawerButton"].tap()
        must(element("drawerSearch"))
        element("drawerSearch").tap()
        element("drawerSearch").typeText("卡片暗色")
        must(app.buttons["drawerRow-\(leaf)"])
        app.buttons["drawerRow-\(leaf)"].tap()

        // It opened none: the planet alone, without a count.
        must(element("familyButton"))
        XCTAssertEqual(element("familyButton").label, "Opened from 家里的卡片规范")
        try shot("family-leaf-header")
        openMap(from: "familyButton")
        XCTAssertFalse(element("childrenAll").exists)
        XCTAssertEqual(element("familyParent").label, "Back to 家里的卡片规范")
        try shot("family-leaf-map")

        element("familyParent").tap()
        at("家里的卡片规范")
        XCTAssertTrue(element("familyButton").label.hasPrefix("Sub-threads "), element("familyButton").label)
        openMap(from: "familyButton")
        XCTAssertTrue(app.buttons["row-\(leaf)"].exists)
        XCTAssertFalse(element("childrenAll").exists, "all of them are on the map")
        try shot("family-middle-map")

        element("familyParent").tap()
        at("「总」「指挥」家里的大事")
        openMap(from: "familyButton")
        XCTAssertFalse(element("familyParent").exists, "the top has nothing above it")
        try shot("family-top-map")
        element("childrenAll").tap()
        must(app.buttons["row-\(leaf)"])
        try shot("family-all")
        // The conversation underneath has a back button too.
        app.buttons.matching(identifier: "BackButton").allElementsBoundByIndex.last { $0.isHittable }?.tap()
        must(element("familyMap"))
    }

    /// A dot is one of the parent's other sub-threads: a tap says which, a tap on its name goes there.
    func testADotSaysItsNameBeforeItLeadsThere() throws {
        try launch(language: "zh")
        element("star-thread_demo_cards").tap()
        openMap(from: "familyButton")
        // As many dots as the orbit has room for, what needs a look nearest: the avatars one is not among them.
        let dot = element("familySibling-thread_demo_silent")
        must(dot)
        dot.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
        must(element("familyBubble"))
        XCTAssertTrue(element("familyBubble").label.contains("算子精度复核"), element("familyBubble").label)
        try shot("family-dot")
        element("familyBubble").tap()
        at("示例：算子精度复核")
        must(element("familyButton"))
    }

    /// Down from the top and up again is where he was: one more step back leaves the conversation.
    func testUpAndDownAgainDoesNotPileUpScreens() throws {
        try launch(language: "zh")
        element("star-thread_demo_main").tap()
        for _ in 0 ..< 2 {
            openMap(from: "familyButton")
            app.buttons["row-thread_demo_avatars"].tap()
            at("示例：头像缓存")
            openMap(from: "familyButton")
            element("familyParent").tap()
            at("「总」「指挥」家里的大事")
        }
        app.navigationBars.buttons.element(boundBy: 0).tap()
        XCTAssertTrue(app.buttons["drawerButton"].waitForExistence(timeout: 8), "home is one step back")
    }
}

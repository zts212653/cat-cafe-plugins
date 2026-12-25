import XCTest

/// The account page: what every account has left, one opened, its trend, and moving a family to another account, in both
/// languages and at a large text size.
///
///   python3 DevMock/mock_gateway.py --port 8791
///   TEST_RUNNER_CATCAFE_PAIR_LINK='catcafe://pair?...' xcodebuild test -only-testing:CatCafeUITests/PhoneAccountsUITests ...
final class PhoneAccountsUITests: XCTestCase {
    private let app = XCUIApplication()
    private var env: [String: String] { ProcessInfo.processInfo.environment }

    func testChineseTour() throws { try tour("zh") }
    func testEnglishTour() throws { try tour("en") }

    private func tour(_ language: String) throws {
        let english = language == "en"
        try launch(language)
        try mock(["scene": "pool"])
        app.buttons["drawerButton"].tap()
        wait(element("drawerAccounts"))
        try shot("\(language)-1-drawer")
        element("drawerAccounts").tap()
        wait(app.navigationBars[english ? "Account usage" : "账号额度"])
        says(element("accountInUse-agy-3"), english ? "In use" : "正在用")
        try shot("\(language)-2-page")

        find("accountSpare-agy-main")
        try shot("\(language)-3-others")
        element("accountSpare-agy-main").tap()
        find("accountSwitch-agy-main")
        says(element("accountSwitch-agy-main"), english ? "Switch to 主号" : "换成 主号")
        try shot("\(language)-4-one-open")

        element("accountSwitch-agy-main").tap()
        wait(app.staticTexts[english ? "Switch AGY to 主号?" : "把 暹罗 换成 主号？"])
        enabled(element("accountSwitchConfirm"))
        XCTAssertTrue(says(english ? "from 小号 3" : "从 小号 3 换来"))
        try shot("\(language)-5-confirm")
        element("accountSwitchConfirm").tap()
        wait(app.staticTexts[english ? "AGY now runs on 主号" : "暹罗 现在用 主号"])
        try shot("\(language)-6-said", settle: 0)
        wait(element("accountInUse-agy-main"))
        XCTAssertFalse(element("accountInUse-agy-3").exists)
        try shot("\(language)-6-done")

        find("accountTrend-agy-main", up: true)
        element("accountTrend-agy-main").tap()
        wait(app.staticTexts[english ? "At this rate" : "按这个速度"])
        try shot("\(language)-7-trend")
        app.buttons["accountsDone"].tap()
        wait(app.buttons["drawerButton"])
    }

    /// A cat on an account of its own stays there, unless he takes it along.
    func testACatOnItsOwnAccount() throws {
        try launch("en")
        try open(["scene": "split"])
        says(element("accountInUse-agy-2"), "碳碳")
        find("accountSpare-agy-main")
        element("accountSpare-agy-main").tap()
        find("accountSwitch-agy-main")
        element("accountSwitch-agy-main").tap()
        wait(app.staticTexts["Move 碳碳 too"])
        enabled(element("accountSwitchConfirm"))
        XCTAssertTrue(says("stays on 小号 2"))
        try shot("en-8-stays")
        app.switches["accountSwitchEveryone"].switches.firstMatch.tap()
        XCTAssertTrue(says("from 小号 2"))
        enabled(element("accountSwitchConfirm"))
        try shot("en-9-along")
        element("accountSwitchConfirm").tap()
        wait(app.staticTexts["AGY now runs on 主号"])
        XCTAssertFalse(element("accountInUse-agy-2").exists)
    }

    /// Two accounts in use at once: either can take all the cats.
    func testAllOntoOneOfTheTwoInUse() throws {
        try launch("en")
        try open(["scene": "split"])
        find("accountSwitch-agy-3")
        element("accountSwitch-agy-3").tap()
        wait(app.staticTexts["Move 碳碳 too"])
        // The others are there already: until 碳碳 comes along there is nothing to do.
        XCTAssertFalse(element("accountSwitchConfirm").isEnabled)
        app.switches["accountSwitchEveryone"].switches.firstMatch.tap()
        enabled(element("accountSwitchConfirm"))
        element("accountSwitchConfirm").tap()
        wait(app.staticTexts["AGY now runs on 小号 3"])
        XCTAssertFalse(element("accountInUse-agy-2").exists)
    }

    /// Refused, it says that nothing changed; and when only its answer was lost, that it is done.
    func testASwitchThatFailsAndOneWhoseAnswerIsLost() throws {
        try launch("en")
        try open(["scene": "pool", "switch": "refuse"])
        find("accountSpare-agy-main")
        element("accountSpare-agy-main").tap()
        find("accountSwitch-agy-main")
        element("accountSwitch-agy-main").tap()
        enabled(element("accountSwitchConfirm"))
        element("accountSwitchConfirm").tap()
        wait(app.staticTexts["Couldn't switch. Nothing changed."])
        try shot("en-10-refused")
        try mock(["scene": "pool", "switch": "landed"])
        element("accountSwitchConfirm").tap()
        wait(app.staticTexts["AGY now runs on 主号"], seconds: 40)
        wait(element("accountInUse-agy-main"))
    }

    func testAMacWithoutThisPageSaysSo() throws {
        try launch("en")
        try open(["scene": "old"], opened: false)
        XCTAssertTrue(says("Cat Café on your Mac is too old for this page"))
        try shot("en-11-old")
        try mock(["scene": "pool"])
        app.buttons["Retry"].tap()
        wait(element("accountInUse-agy-3"))
    }

    func testLargeText() throws {
        try launch("en", size: "UICTContentSizeCategoryAccessibilityL")
        try open(["scene": "pool"])
        try shot("en-12-large")
        find("accountSpare-agy-main")
        try shot("en-13-large-others")
        element("accountSpare-agy-main").tap()
        find("accountSwitch-agy-main")
        element("accountSwitch-agy-main").tap()
        enabled(element("accountSwitchConfirm"))
        try shot("en-14-large-confirm")
    }

    // MARK: - Helpers

    private func launch(_ language: String, size: String? = nil) throws {
        continueAfterFailure = false
        guard let link = env["CATCAFE_PAIR_LINK"], !link.isEmpty else { throw XCTSkip("Requires the local DevMock") }
        app.launchArguments = ["-AppleLanguages", "(zh-Hans,en)", "-AppleLocale", "zh_CN"] + (size.map { ["-UIPreferredContentSizeCategoryName", $0] } ?? [])
        app.launchEnvironment["CATCAFE_UI_LANGUAGE"] = language
        app.launch()
        if element("pairLinkField").waitForExistence(timeout: 4) {
            app.open(try XCTUnwrap(URL(string: link)))
            if app.buttons["pairConnect"].waitForExistence(timeout: 5) { app.buttons["pairConnect"].tap() }
        }
        wait(element("star-thread_demo_main"), seconds: 20)
    }

    private func open(_ scene: [String: String], opened: Bool = true) throws {
        try mock(scene)
        app.buttons["drawerButton"].tap()
        wait(element("drawerAccounts"))
        element("drawerAccounts").tap()
        if opened { wait(element("accountInUse-agy-3")) }
    }

    private func mock(_ body: [String: String]) throws {
        let gateway = try XCTUnwrap(env["CATCAFE_PAIR_LINK"].flatMap(MockGateway.init(link:)))
        XCTAssertNotNil(gateway.call("POST", "dev/accounts", body: body))
    }

    private func element(_ id: String) -> XCUIElement { app.descendants(matching: .any).matching(identifier: id).firstMatch }

    private func wait(_ e: XCUIElement, seconds: TimeInterval = 12, file: StaticString = #filePath, line: UInt = #line) {
        XCTAssertTrue(e.waitForExistence(timeout: seconds), "Expected \(e)", file: file, line: line)
    }

    private func enabled(_ e: XCUIElement, file: StaticString = #filePath, line: UInt = #line) {
        let ready = expectation(for: NSPredicate(format: "exists == true AND enabled == true"), evaluatedWith: e)
        XCTAssertEqual(XCTWaiter().wait(for: [ready], timeout: 12), .completed, "Expected \(e) to be enabled", file: file, line: line)
    }

    private func says(_ e: XCUIElement, _ words: String, file: StaticString = #filePath, line: UInt = #line) {
        let right = expectation(for: NSPredicate(format: "exists == true AND label CONTAINS %@", words), evaluatedWith: e)
        XCTAssertEqual(XCTWaiter().wait(for: [right], timeout: 8), .completed, "expected \(words): \(e.exists ? e.label : "not there")", file: file, line: line)
    }

    private func says(_ words: String) -> Bool {
        app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", words)).firstMatch.waitForExistence(timeout: 8)
    }

    /// Scrolls the page until the element can be tapped.
    private func find(_ id: String, up: Bool = false, file: StaticString = #filePath, line: UInt = #line) {
        for _ in 0..<12 {
            let e = element(id)
            if e.exists, e.isHittable, e.frame.maxY < app.frame.maxY - 40 { return }
            let from = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: up ? 0.45 : 0.75))
            from.press(forDuration: 0.05, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: up ? 0.75 : 0.45)))
        }
        XCTFail("Did not find \(id)", file: file, line: line)
    }

    private func shot(_ label: String, settle: UInt32 = 1) throws {
        guard let directory = env["CATCAFE_SCREENSHOT_DIR"] else { return }
        sleep(settle)
        try XCUIScreen.main.screenshot().pngRepresentation.write(to: URL(fileURLWithPath: directory).appendingPathComponent(label + ".png"))
    }
}

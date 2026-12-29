import XCTest

/// Those outside this home, as one line of the phone's home: who came, straight to him when only one did, unfolded in
/// place when several did, and quiet again once he has looked.
///
///   python3 DevMock/mock_gateway.py --sim <simulator udid>
///   TEST_RUNNER_CATCAFE_PAIR_LINK='catcafe://pair?...' xcodebuild test -only-testing:CatCafeUITests/PhoneOutsideUITests ...
final class PhoneOutsideUITests: XCTestCase {
    private let app = XCUIApplication()
    private var mock: MockGateway!
    private let hill = "thread_demo_hill"
    private var line: XCUIElement { element("outside-demo.friends") }

    /// The mock serves the other tests of a run, too.
    override func tearDown() { mock?.call("POST", "dev/outside", body: [:]) }

    func testOneWhoCameIsOneTapAwayAndTheLineIsQuietOnceHeLooked() throws {
        try launch(came: [hill])
        XCTAssertTrue(line.waitForExistence(timeout: 20))
        XCTAssertTrue(line.label.contains("好友") && line.label.contains("年糕来信了"), line.label)
        sleep(2) // the faces are on their way
        try shot("1-one-came")

        line.tap()
        XCTAssertTrue(app.textViews["周六来不来？"].firstMatch.waitForExistence(timeout: 10), "his conversation is open")
        app.navigationBars.buttons.element(boundBy: 0).tap()
        let quiet = XCTNSPredicateExpectation(predicate: NSPredicate(format: "NOT label CONTAINS '年糕来信了'"), object: line)
        XCTAssertEqual(XCTWaiter.wait(for: [quiet], timeout: 10), .completed)
        reveal(line)
        try shot("2-nobody-waits")
        line.tap()
        XCTAssertTrue(element("outside-talk-\(hill)").waitForExistence(timeout: 5), "nobody waits: a tap unfolds it")
        reveal(element("outside-rest-demo.friends"))
        try shot("3-unfolded-quiet")
    }

    func testSeveralWhoCameUnfoldInPlace() throws {
        try launch(came: [hill, "thread_demo_everyone", "thread_demo_bamboo"])
        XCTAssertTrue(line.waitForExistence(timeout: 20))
        XCTAssertTrue(line.label.contains("3 条要看"), line.label)
        sleep(2)
        try shot("4-several-came")
        line.tap()
        let talks = app.descendants(matching: .any).matching(NSPredicate(format: "identifier BEGINSWITH 'outside-talk-'"))
        XCTAssertTrue(element("outside-talk-\(hill)").waitForExistence(timeout: 5))
        try shot("5-unfolded")
        element("outside-rest-demo.friends").tap()
        XCTAssertTrue(element("outside-talk-thread_demo_north").waitForExistence(timeout: 5))
        XCTAssertFalse(element("outside-rest-demo.friends").exists)
        // Someone comes while it is open: he goes on top, the others stay.
        mock.call("POST", "dev/outside", body: ["came": [hill, "thread_demo_everyone", "thread_demo_bamboo", "thread_demo_roof"]])
        sleep(2)
        XCTAssertEqual(talks.firstMatch.identifier, "outside-talk-\(hill)", "all seven were there already: nobody moves")
        element("outside-fold-demo.friends").tap()
        XCTAssertTrue(line.label.contains("4 条要看"), line.label)
    }

    func testItSpeaksEnglishAndFitsLargeText() throws {
        try launch(came: [hill], language: "en", size: "UICTContentSizeCategoryAccessibilityL")
        XCTAssertTrue(line.waitForExistence(timeout: 20))
        XCTAssertTrue(line.label.contains("Friends") && line.label.contains("年糕 wrote"), line.label)
        sleep(2)
        try shot("6-large-text-en")
        element("outside-fold-demo.friends").tap()
        sleep(1)
        try shot("7-large-text-en-unfolded")
    }

    // MARK: Helpers

    private func launch(came: [String], language: String = "zh", size: String? = nil) throws {
        continueAfterFailure = false
        guard let link = ProcessInfo.processInfo.environment["CATCAFE_PAIR_LINK"], !link.isEmpty else { throw XCTSkip("Requires the local DevMock") }
        mock = try XCTUnwrap(MockGateway(link: link))
        mock.call("POST", "dev/outside", body: ["came": came])
        mock.call("POST", "dev/says", body: ["conversationId": hill, "text": "周六来不来？"])
        app.launchArguments = ["-AppleLanguages", language == "en" ? "(en)" : "(zh-Hans,en)", "-AppleLocale", language == "en" ? "en_US" : "zh_CN"]
        if let size { app.launchArguments += ["-UIPreferredContentSizeCategoryName", size] }
        app.launchEnvironment["CATCAFE_UI_LANGUAGE"] = language
        app.launch()
        let field = element("pairLinkField")
        if field.waitForExistence(timeout: 4) {
            app.open(try XCTUnwrap(URL(string: link)))
            if app.buttons["pairConnect"].waitForExistence(timeout: 5) { app.buttons["pairConnect"].tap() }
        }
    }

    private func reveal(_ item: XCUIElement) {
        for _ in 0..<8 where !item.isHittable { app.swipeUp() }
    }

    private func element(_ id: String) -> XCUIElement {
        app.descendants(matching: .any).matching(identifier: id).firstMatch
    }

    private func shot(_ name: String) throws {
        guard let directory = ProcessInfo.processInfo.environment["CATCAFE_SCREENSHOT_DIR"] else { return }
        let file = URL(fileURLWithPath: directory).appendingPathComponent("outside-\(name).png")
        try XCUIScreen.main.screenshot().pngRepresentation.write(to: file)
    }
}

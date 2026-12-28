import XCTest

/// The picture behind the pages: the desktop's by default, one he picks in Settings, and how strongly it shows. Two ways an
/// old answer once reached the screen are walked through here: a picture still on its way when he unpairs, and a kept
/// picture that is not the one chosen, which held the page blank when he chose it again.
///
///   python3 DevMock/mock_gateway.py --background <picture> --sim <simulator udid>
///   TEST_RUNNER_CATCAFE_PAIR_LINK='catcafe://pair?...' xcodebuild test -only-testing:CatCafeUITests/PhoneBackgroundUITests ...
final class PhoneBackgroundUITests: XCTestCase {
    private let app = XCUIApplication()
    private var mock: MockGateway!
    private var env: [String: String] { ProcessInfo.processInfo.environment }

    /// Until he picks one, the desktop's picture stands behind every page; None takes it away, and off the phone.
    func testTheDesktopsPictureStandsBehindThePages() throws {
        try launch(choiceFromScratch: true)
        openSettings()
        let desktop = element("backgroundChoiceDesktop")
        wait(desktop)
        XCTAssertTrue(desktop.isSelected, "the desktop's picture until he picks another")
        wait(element("backgroundChoice-familyHome"))
        wait(element("backgroundChoice-cafe"))
        // The slider is there only once a picture is on the screen.
        wait(element("backgroundOpacity"), seconds: 20)
        XCTAssertEqual(kept()["exists"] as? Bool, true, "kept, so the next launch opens with it")
        try shot("settings")
        app.buttons["settingsDone"].tap()
        sleep(1)
        try shot("home")
        element("star-thread_demo_main").tap()
        wait(element("composerField"))
        sleep(1)
        try shot("conversation")
        app.navigationBars.buttons.element(boundBy: 0).tap()

        for (row, done) in [("drawerAccounts", "accountsDone"), ("drawerMore", "moreDone")] {
            app.buttons["drawerButton"].tap()
            wait(element(row))
            element(row).tap()
            wait(app.buttons[done])
            sleep(1)
            try shot(row)
            let edge = app.buttons[done].frame
            XCTAssertLessThan(try bare(rightOf: edge.maxX, at: edge.midY), 3, "\(row): the picture reaches the page's edge")
            app.buttons[done].tap()
        }

        openSettings()
        element("backgroundChoiceNone").tap()
        gone(element("backgroundOpacity"))
        XCTAssertEqual(kept()["exists"] as? Bool, false, "nothing kept once none is chosen")
    }

    /// The family picture is kept; the café picture cannot be read. Opened again on the café choice, the kept picture is
    /// not shown, and choosing the family picture again shows it from what is kept, and the failure note goes.
    func testAKeptPictureShowsAgainWhenHeChoosesItBack() throws {
        try launch()
        openSettings()
        let family = element("backgroundChoice-familyHome")
        wait(family, seconds: 20)
        family.tap()
        wait(element("backgroundOpacity"), seconds: 20)
        mock.call("POST", "dev/background", body: ["fail": ["/backgrounds/cafe-night.jpg": 500]])
        element("backgroundChoice-cafe").tap()
        wait(element("backgroundLoadFailed"), seconds: 20)
        XCTAssertEqual(kept()["exists"] as? Bool, true, "the family picture is still kept")

        app.terminate()
        app.launch()
        wait(element("star-thread_demo_main"), seconds: 20)
        openSettings()
        wait(element("backgroundLoadFailed"), seconds: 20)
        XCTAssertFalse(element("backgroundOpacity").exists, "the kept picture is not the one chosen: nothing on the screen")

        element("backgroundChoice-familyHome").tap()
        wait(element("backgroundOpacity"), seconds: 10)
        gone(element("backgroundLoadFailed"))
        try shot("chosen-back")
    }

    /// A picture still on its way when he unpairs is not kept on the phone when it arrives.
    func testAPictureOnItsWayWhenHeUnpairsIsNotKept() throws {
        try launch()
        openSettings()
        wait(element("backgroundChoice-cafe"))
        sleep(1) // the thumbnails asked for first
        let mark = mock.lastSeq()
        // Held 7 s: inside the client's 10 s request timeout, and longer than unpairing takes.
        mock.call("POST", "dev/background", body: ["slowMs": 7000])
        element("backgroundChoice-cafe").tap()
        var asked: Date?
        for _ in 0..<25 where asked == nil {
            if mock.requests(since: mark).contains(where: { $0.path == "/v1/background/image" }) { asked = Date() } else { usleep(200_000) }
        }
        let since = try XCTUnwrap(asked, "the café picture was asked for")
        let repair = app.buttons["macRepair"]
        for _ in 0..<6 where !repair.isHittable { app.swipeUp() }
        repair.tap()
        let leave = app.buttons["断开并重新配对"]
        wait(leave)
        leave.tap()
        wait(element("pairLinkField"), seconds: 10)
        XCTAssertLessThan(Date().timeIntervalSince(since), 6, "unpaired while the café picture was still on its way")
        XCTAssertEqual(kept()["exists"] as? Bool, false, "unpairing takes his pictures off the phone")
        sleep(10) // the café picture arrives meanwhile
        XCTAssertEqual(kept()["exists"] as? Bool, false, "what arrives for the Mac he left is not kept")
    }

    // MARK: Helpers

    /// How many points of one line, from `x` to the screen's edge, show the bare page colour and no picture.
    private func bare(rightOf x: CGFloat, at y: CGFloat) throws -> Int {
        let image = try XCTUnwrap(XCUIScreen.main.screenshot().image.cgImage)
        let points = app.frame.size
        var pixels = [UInt8](repeating: 0, count: Int(points.width) * 4)
        let context = try XCTUnwrap(CGContext(data: &pixels, width: Int(points.width), height: 1, bitsPerComponent: 8,
                                              bytesPerRow: pixels.count, space: try XCTUnwrap(CGColorSpace(name: CGColorSpace.sRGB)),
                                              bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue))
        context.draw(image, in: CGRect(x: 0, y: y - points.height + 1, width: points.width, height: points.height))
        return (Int(x)..<Int(points.width)).filter { at in
            zip(pixels[at * 4 ..< at * 4 + 3], [252, 247, 240]).allSatisfy { abs(Int($0) - $1) <= 2 }
        }.count
    }

    /// A held or failing picture does not outlast this class on the same mock.
    override func tearDown() {
        mock?.call("POST", "dev/background", body: [:])
        super.tearDown()
    }

    /// `choiceFromScratch`: as on a phone that never chose, for this launch only (later launches read what he chose).
    private func launch(choiceFromScratch: Bool = false) throws {
        continueAfterFailure = false
        guard let link = env["CATCAFE_PAIR_LINK"], !link.isEmpty else { throw XCTSkip("Requires the local DevMock") }
        mock = try XCTUnwrap(MockGateway(link: link))
        mock.call("POST", "dev/background", body: [:])
        app.launchArguments = ["-AppleLanguages", "(zh-Hans,en)", "-AppleLocale", "zh_CN"]
        if choiceFromScratch { app.launchArguments += ["-background.choice", "desktop"] }
        app.launchEnvironment["CATCAFE_UI_LANGUAGE"] = "zh"
        app.launch()
        let field = element("pairLinkField")
        if field.waitForExistence(timeout: 4) {
            app.open(try XCTUnwrap(URL(string: link)))
            if app.buttons["pairConnect"].waitForExistence(timeout: 5) { app.buttons["pairConnect"].tap() }
        }
        wait(element("star-thread_demo_main"), seconds: 20)
    }

    private func kept() -> [String: Any] {
        mock.call("GET", "dev/background-kept") as? [String: Any] ?? [:]
    }

    private func openSettings() {
        app.buttons["drawerButton"].tap()
        wait(app.buttons["drawerSettings"])
        app.buttons["drawerSettings"].tap()
    }

    private func element(_ id: String) -> XCUIElement {
        app.descendants(matching: .any).matching(identifier: id).firstMatch
    }

    private func wait(_ e: XCUIElement, seconds: TimeInterval = 12, file: StaticString = #filePath, line: UInt = #line) {
        XCTAssertTrue(e.waitForExistence(timeout: seconds), "Expected \(e)", file: file, line: line)
    }

    private func gone(_ e: XCUIElement, seconds: TimeInterval = 10, file: StaticString = #filePath, line: UInt = #line) {
        let away = expectation(for: NSPredicate(format: "exists == false"), evaluatedWith: e)
        XCTAssertEqual(XCTWaiter().wait(for: [away], timeout: seconds), .completed, "Still there: \(e)", file: file, line: line)
    }

    private func shot(_ label: String) throws {
        guard let directory = env["CATCAFE_SCREENSHOT_DIR"] else { return }
        let file = URL(fileURLWithPath: directory).appendingPathComponent("background-" + label + ".png")
        try XCUIScreen.main.screenshot().pngRepresentation.write(to: file)
    }
}

import XCTest

/// What runs in the sub-threads, told apart as on Home's "Happening now" (F124): a cat at work, a command on its own, one
/// to look at — on the strip under the header, on the map and list it opens and on the slip of an approved card.
///
///   python3 DevMock/mock_gateway.py
///   TEST_RUNNER_CATCAFE_PAIR_LINK='catcafe://pair?...' xcodebuild test -only-testing:CatCafeUITests/PhoneSubThreadRunsUITests ...
final class PhoneSubThreadRunsUITests: XCTestCase {
    private let app = XCUIApplication()
    private var mock: MockGateway!
    private var env: [String: String] { ProcessInfo.processInfo.environment }

    private func element(_ id: String) -> XCUIElement {
        app.descendants(matching: .any).matching(identifier: id).firstMatch
    }

    private func waitForLabel(_ e: XCUIElement, containing words: String, file: StaticString = #filePath, line: UInt = #line) {
        let found = expectation(for: NSPredicate(format: "label CONTAINS %@", words), evaluatedWith: e)
        XCTAssertEqual(XCTWaiter().wait(for: [found], timeout: 12), .completed, "\(e.exists ? e.label : "nothing") lacks \(words)", file: file, line: line)
    }

    private func shot(_ label: String) throws {
        guard let directory = env["CATCAFE_SCREENSHOT_DIR"] else { return }
        let file = URL(fileURLWithPath: directory).appendingPathComponent(label + ".png")
        try XCUIScreen.main.screenshot().pngRepresentation.write(to: file)
    }

    /// How much of `e` is drawn in the violet of a command on its own, as the screen shows it. A label cannot tell: in
    /// plain grey the same words read as nothing running.
    private func violet(_ e: XCUIElement) throws -> Int {
        let image = try XCTUnwrap(e.screenshot().image.cgImage)
        var pixels = [UInt8](repeating: 0, count: image.width * image.height * 4)
        let context = try XCTUnwrap(CGContext(data: &pixels, width: image.width, height: image.height, bitsPerComponent: 8,
                                              bytesPerRow: image.width * 4, space: try XCTUnwrap(CGColorSpace(name: CGColorSpace.sRGB)),
                                              bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue))
        context.draw(image, in: CGRect(x: 0, y: 0, width: image.width, height: image.height))
        return stride(from: 0, to: pixels.count, by: 4).filter { at in
            zip(pixels[at ..< at + 3], [0x74, 0x57, 0xA3]).allSatisfy { abs(Int($0) - $1) <= 10 }
        }.count
    }

    private func launch(language: String) throws {
        continueAfterFailure = false
        guard let link = env["CATCAFE_PAIR_LINK"] else { throw XCTSkip("Requires the local DevMock") }
        mock = try XCTUnwrap(MockGateway(link: link))
        mock.call("POST", "dev/inbox-arrival", body: ["reset": true])
        app.launchArguments = ["-AppleLanguages", "(zh-Hans,en)", "-AppleLocale", "zh_CN"]
        app.launchEnvironment["CATCAFE_UI_LANGUAGE"] = language
        app.launchEnvironment["CATCAFE_PAIR_LINK"] = link
        app.launch()
        if element("pairLinkField").waitForExistence(timeout: 3) {
            app.open(try XCTUnwrap(URL(string: link)))
            if app.buttons["pairConnect"].waitForExistence(timeout: 4) { app.buttons["pairConnect"].tap() }
        }
        XCTAssertTrue(element("star-thread_demo_main").waitForExistence(timeout: 20))
    }

    private func check(language: String, strip: [String], rows: [String: String]) throws {
        try launch(language: language)
        element("star-thread_demo_main").tap()
        // Beside the planet: how many there are to look at. What else runs is said aloud, and above the map.
        for words in strip { waitForLabel(element("familyButton"), containing: words) }
        try shot("sub-threads-planet-\(language)")

        app.buttons["familyButton"].firstMatch.tap()
        for words in strip { waitForLabel(element("familyHeading"), containing: words) }
        let inHeading = try violet(element("familyHeading"))
        XCTAssertGreaterThan(inHeading, 20, "the heading shows that a command runs")
        // What runs is on the map first, in the same order; the rest of it is on the full list.
        let onMap = ["thread_demo_silent", "thread_demo_reconnect", "thread_demo_command", "thread_demo_avatars"].map { app.buttons["row-\($0)"] }
        XCTAssertTrue(onMap[0].waitForExistence(timeout: 12))
        sleep(1)
        XCTAssertEqual(onMap.map(\.frame.midY), onMap.map(\.frame.midY).sorted())
        XCTAssertGreaterThan(try violet(onMap[2]), 20, "its star has the colour of a command")
        try shot("sub-threads-map-\(language)")
        app.buttons["childrenAll"].tap()
        for words in strip.dropFirst() { waitForLabel(element("childrenRuns"), containing: words) }
        // The list has room for the count whole. The heading's words are a size smaller and show a half of its colour;
        // cut to "1…" they would show a fifth.
        XCTAssertGreaterThan(inHeading * 10, try violet(element("childrenRuns")) * 4, "the heading does not cut the count of commands short")
        for (id, words) in rows { waitForLabel(app.buttons["row-\(id)"], containing: words) }
        XCTAssertGreaterThan(try violet(app.buttons["row-thread_demo_command"]), 20, "so does its row")
        // What to look at comes first, then cats at work, then the command, then the rest.
        let order = ["thread_demo_silent", "thread_demo_reconnect", "thread_demo_command", "thread_demo_avatars"]
            .map { app.buttons["row-\($0)"].frame.minY }
        XCTAssertEqual(order, order.sorted())
        try shot("sub-threads-sheet-\(language)")
    }

    /// The mock's command started 52 minutes before the mock did: its minutes go on while the tests run.
    func testTheSheetTellsThemApartInChinese() throws {
        try check(language: "zh", strip: ["子对话", "2 项待看", "2 在干活", "1 后台"], rows: [
            "thread_demo_silent": "可能卡住 · 21 分钟无新输出（Bash）",
            "thread_demo_overdue": "已超时限，仍在运行",
            "thread_demo_reconnect": "在跑测试",
            "thread_demo_command": "后台在跑 · 5",
            "thread_demo_avatars": "刚回",
        ])
        XCTAssertFalse(app.buttons["row-thread_demo_command"].label.contains("奶盖 ·"), "no cat is in a turn for a command")
    }

    func testTheSheetTellsThemApartInEnglish() throws {
        try check(language: "en", strip: ["Sub-threads", "2 to look at", "2 working", "1 job"], rows: [
            "thread_demo_silent": "May be stuck · No new output for 21 min",
            "thread_demo_command": "Background job · 5",
        ])
    }

    func testASlipSaysACommandRunsAndNotACatAtWork() throws {
        try launch(language: "zh")
        _ = try XCTUnwrap(mock.call("POST", "dev/dispatch-slip", body: [:]) as? [String: Any])
        element("star-thread_demo_main").tap()
        let status = element("dispatchSlipStatus-thread_demo_slip_run")
        // A phone that kept this conversation shows it as it was first; the slips come a moment later.
        _ = status.waitForExistence(timeout: 12)
        for _ in 0..<8 where !(status.exists && status.isHittable && status.frame.minY > 220) { app.swipeDown(velocity: .slow) }
        waitForLabel(status, containing: "在做")
        XCTAssertEqual(try violet(status), 0, "a cat at work keeps its own colour")
        try shot("sub-threads-slip-working")
        mock.call("POST", "dev/dispatch-slip-job", body: ["minutes": 52])
        waitForLabel(status, containing: "后台在跑 · 52 分钟")
        XCTAssertGreaterThan(try violet(status), 20, "a command has another")
        try shot("sub-threads-slip-job")
    }
}

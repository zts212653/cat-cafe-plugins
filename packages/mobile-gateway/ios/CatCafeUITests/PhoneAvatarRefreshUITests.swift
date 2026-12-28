import XCTest

/// A cat changes its avatar on the desktop: the phone shows the new one the next time it comes back, instead of the
/// first one it ever kept. It asks again with the version it holds, so an unchanged avatar costs a 304 and no picture.
///
///   python3 DevMock/mock_gateway.py --sim <simulator udid>
///   TEST_RUNNER_CATCAFE_PAIR_LINK='catcafe://pair?...' xcodebuild test -only-testing:CatCafeUITests/PhoneAvatarRefreshUITests ...
final class PhoneAvatarRefreshUITests: XCTestCase {
    private let app = XCUIApplication()
    private var mock: MockGateway!
    private var env: [String: String] { ProcessInfo.processInfo.environment }
    private let red = [210, 50, 50]
    private let blue = [40, 90, 220]

    func testAChangedAvatarShowsWhenTheAppComesBack() throws {
        try launch()
        let first = waitForAsks(1)
        // 304 when an earlier run on this simulator already kept the red one.
        XCTAssertTrue([200, 304].contains(first.last?["status"] as? Int ?? 0), "the red avatar is on the phone")
        sleep(3) // every row and star that shows him has appeared
        XCTAssertEqual(asks().count, 1, "asked once in this launch, however many places show him")
        try shot("1-red")

        mock.call("POST", "dev/avatar", body: ["catId": "opus55", "color": blue])
        comeBack()
        let changed = waitForAsks(2)
        let held = try XCTUnwrap(changed.last?["ifNoneMatch"] as? String, "asked with the version of the red one")
        XCTAssertEqual(changed.last?["status"] as? Int, 200, "the blue one came")
        sleep(2)
        try shot("2-blue")

        comeBack()
        let unchanged = waitForAsks(3)
        XCTAssertNotEqual(unchanged.last?["ifNoneMatch"] as? String, held, "asked with the blue one's version now")
        XCTAssertEqual(unchanged.last?["status"] as? Int, 304, "unchanged: no picture sent again")
    }

    // MARK: Helpers

    private func launch() throws {
        continueAfterFailure = false
        guard let link = env["CATCAFE_PAIR_LINK"], !link.isEmpty else { throw XCTSkip("Requires the local DevMock") }
        mock = try XCTUnwrap(MockGateway(link: link))
        mock.call("POST", "dev/avatar", body: ["catId": "opus55", "color": red])
        app.launchArguments = ["-AppleLanguages", "(zh-Hans,en)", "-AppleLocale", "zh_CN"]
        app.launchEnvironment["CATCAFE_UI_LANGUAGE"] = "zh"
        app.launch()
        let field = element("pairLinkField")
        if field.waitForExistence(timeout: 4) {
            app.open(try XCTUnwrap(URL(string: link)))
            if app.buttons["pairConnect"].waitForExistence(timeout: 5) { app.buttons["pairConnect"].tap() }
        }
        XCTAssertTrue(element("star-thread_demo_main").waitForExistence(timeout: 20), "home shows")
    }

    /// To the home screen and back, as when he switches apps.
    private func comeBack() {
        XCUIDevice.shared.press(.home)
        sleep(2)
        app.activate()
        XCTAssertTrue(element("star-thread_demo_main").waitForExistence(timeout: 10), "home shows again")
    }

    /// The phone's asks for opus55's avatar, in order (DevMock `GET /dev/avatar-asks`).
    private func asks() -> [[String: Any]] {
        let all = (mock.call("GET", "dev/avatar-asks") as? [String: Any])?["asks"] as? [[String: Any]] ?? []
        return all.filter { $0["catId"] as? String == "opus55" }
    }

    /// The asks once there are `count` of them; fails (and stops the test) when they do not come.
    private func waitForAsks(_ count: Int, seconds: Int = 20, file: StaticString = #filePath, line: UInt = #line) -> [[String: Any]] {
        var now: [[String: Any]] = []
        for _ in 0..<(seconds * 5) {
            now = asks()
            if now.count >= count { return now }
            usleep(200_000)
        }
        XCTAssertGreaterThanOrEqual(now.count, count, "asked for his avatar \(now.count) time(s)", file: file, line: line)
        return now
    }

    private func element(_ id: String) -> XCUIElement {
        app.descendants(matching: .any).matching(identifier: id).firstMatch
    }

    private func shot(_ label: String) throws {
        guard let directory = env["CATCAFE_SCREENSHOT_DIR"] else { return }
        let file = URL(fileURLWithPath: directory).appendingPathComponent("avatar-" + label + ".png")
        try XCUIScreen.main.screenshot().pngRepresentation.write(to: file)
    }
}

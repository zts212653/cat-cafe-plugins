import XCTest

/// When the phone cannot reach the Mac, the bar says which stretch broke when it can tell. Here the line answers for a
/// Mac that is not connected to it, as Cloudflare does with 530 while the Mac sleeps (12-22 evening).
final class PhoneWhereItBrokeUITests: XCTestCase {
    private let app = XCUIApplication()
    private var mock: MockGateway!
    private var env: [String: String] { ProcessInfo.processInfo.environment }

    private func element(_ id: String) -> XCUIElement {
        app.descendants(matching: .any).matching(identifier: id).firstMatch
    }

    private func text(_ words: String) -> XCUIElement {
        app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", words)).firstMatch
    }

    private func shot(_ label: String) throws {
        guard let directory = env["CATCAFE_SCREENSHOT_DIR"] else { return }
        let file = URL(fileURLWithPath: directory).appendingPathComponent(label + ".png")
        try XCUIScreen.main.screenshot().pngRepresentation.write(to: file)
    }

    func testTheBarSaysTheMacDidNotAnswerWhenTheLineSaysSo() throws {
        continueAfterFailure = false
        guard let link = env["CATCAFE_PAIR_LINK"] else { throw XCTSkip("Requires the local DevMock") }
        mock = try XCTUnwrap(MockGateway(link: link))
        app.launchArguments = ["-AppleLanguages", "(zh-Hans,en)", "-AppleLocale", "zh_CN"]
        app.launch()
        if element("pairLinkField").waitForExistence(timeout: 3) {
            app.open(try XCTUnwrap(URL(string: link)))
            if app.buttons["pairConnect"].waitForExistence(timeout: 4) { app.buttons["pairConnect"].tap() }
        }
        XCTAssertTrue(element("star-thread_demo_main").waitForExistence(timeout: 20))

        mock.call("POST", "dev/no-mac", body: ["seconds": 25])
        XCTAssertTrue(element("offlineBar").waitForExistence(timeout: 20))
        sleep(1)
        try shot("offline-no-mac")
        XCTAssertTrue(text("Mac 没接上，正在重连").exists, "the bar names the Mac, not the line")
        XCTAssertTrue(text("Mac 可能睡着了、网关没在跑，或 Mac 那边断网了").exists)

        let bar = element("offlineBar")
        let gone = expectation(for: NSPredicate(format: "exists == false"), evaluatedWith: bar)
        wait(for: [gone], timeout: 60)
    }
}

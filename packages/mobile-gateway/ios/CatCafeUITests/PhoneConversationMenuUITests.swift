import XCTest

/// The `⋯` menu of a conversation stays open, and what he taps in it opens, while its cat starts, goes on with and ends
/// a run: the stop button beside the menu comes and goes with the run.
///
///   python3 DevMock/mock_gateway.py
///   TEST_RUNNER_CATCAFE_PAIR_LINK='catcafe://pair?...' xcodebuild test -only-testing:CatCafeUITests/PhoneConversationMenuUITests ...
final class PhoneConversationMenuUITests: XCTestCase {
    private let app = XCUIApplication()
    private let conversation = "thread_demo_garden"
    private var mock: MockGateway!
    private var env: [String: String] { ProcessInfo.processInfo.environment }

    func testTheMenuStaysOpenWhenARunEnds() throws { try hold(from: "replying", to: "replied") }
    func testTheMenuStaysOpenWhenARunStarts() throws { try hold(from: "replied", to: "replying") }
    func testTheMenuStaysOpenWhileARunGoesOn() throws { try hold(from: "thinking", to: "replying") }

    private func hold(from before: String, to after: String) throws {
        try launch()
        status(before)
        element("star-\(conversation)").tap()
        wait(element("composerField"))
        stopButton(shown: before != "replied")
        try shot("\(before)-to-\(after)-1-before")

        app.buttons["conversationMore"].tap()
        let tasks = app.buttons["毛线球"].firstMatch
        wait(tasks)
        status(after)
        sleep(2)
        try shot("\(before)-to-\(after)-2-menu")
        XCTAssertTrue(tasks.exists, "the menu closed by itself: \(before) to \(after)")
        tasks.tap()
        wait(app.buttons["tasksSheetDone"])

        // The run did change under the menu.
        app.buttons["tasksSheetDone"].tap()
        XCTAssertTrue(app.buttons["tasksSheetDone"].waitForNonExistence(timeout: 5))
        stopButton(shown: after != "replied")
        try shot("\(before)-to-\(after)-3-after")
    }

    private func status(_ kind: String) {
        XCTAssertNotNil(mock.call("POST", "dev/status", body: ["conversationId": conversation, "kind": kind]))
    }

    private func stopButton(shown: Bool, file: StaticString = #filePath, line: UInt = #line) {
        let button = app.buttons["stopButton"]
        XCTAssertTrue(shown ? button.waitForExistence(timeout: 8) : button.waitForNonExistence(timeout: 8),
                      "the stop button should \(shown ? "" : "not ")be there", file: file, line: line)
        XCTAssertTrue(app.buttons["conversationMore"].isHittable, file: file, line: line)
    }

    private func launch() throws {
        continueAfterFailure = false
        guard let link = env["CATCAFE_PAIR_LINK"], !link.isEmpty else { throw XCTSkip("Requires the local DevMock") }
        mock = try XCTUnwrap(MockGateway(link: link))
        app.launchArguments = ["-AppleLanguages", "(zh-Hans,en)", "-AppleLocale", "zh_CN"]
        app.launchEnvironment["CATCAFE_UI_LANGUAGE"] = "zh"
        app.launch()
        if element("pairLinkField").waitForExistence(timeout: 4) {
            app.open(try XCTUnwrap(URL(string: link)))
            if app.buttons["pairConnect"].waitForExistence(timeout: 5) { app.buttons["pairConnect"].tap() }
        }
        wait(element("star-\(conversation)"), seconds: 20)
    }

    private func element(_ id: String) -> XCUIElement {
        app.descendants(matching: .any).matching(identifier: id).firstMatch
    }

    private func wait(_ e: XCUIElement, seconds: TimeInterval = 12, file: StaticString = #filePath, line: UInt = #line) {
        XCTAssertTrue(e.waitForExistence(timeout: seconds), "Expected \(e)", file: file, line: line)
    }

    private func shot(_ label: String) throws {
        guard let directory = env["CATCAFE_SCREENSHOT_DIR"] else { return }
        try XCUIScreen.main.screenshot().pngRepresentation.write(to: URL(fileURLWithPath: directory).appendingPathComponent("menu-\(label).png"))
    }
}

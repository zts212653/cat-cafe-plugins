import XCTest

/// The page behind `⋯` stays open, and what he taps on it opens, while its cat starts, goes on with and ends a run. In the
/// composer the send button stops the cat while there is nothing to send, and sends again with the first word.
///
///   python3 DevMock/mock_gateway.py
///   TEST_RUNNER_CATCAFE_PAIR_LINK='catcafe://pair?...' xcodebuild test -only-testing:CatCafeUITests/PhoneConversationMenuUITests ...
final class PhoneConversationMenuUITests: XCTestCase {
    private let app = XCUIApplication()
    private let conversation = "thread_demo_garden"
    private var mock: MockGateway!
    private var env: [String: String] { ProcessInfo.processInfo.environment }

    func testThePageStaysOpenWhenARunEnds() throws { try hold(from: "replying", to: "replied") }
    func testThePageStaysOpenWhenARunStarts() throws { try hold(from: "replied", to: "replying") }
    func testThePageStaysOpenWhileARunGoesOn() throws { try hold(from: "thinking", to: "replying") }

    func testWithAWordToSendTheStopButtonIsTheSendButton() throws {
        try launch()
        status("replying")
        element("star-\(conversation)").tap()
        stopButton(shown: true)
        XCTAssertFalse(app.buttons["composerSend"].exists, "one button, in one place")
        let place = app.buttons["stopButton"].frame
        element("composerField").tap()
        element("composerField").typeText("one more thing")
        stopButton(shown: false)
        let send = app.buttons["composerSend"]
        wait(send)
        XCTAssertEqual(send.frame.midX, place.midX, accuracy: 2)
        try shot("stop-becomes-send")
        // With a draft waiting, the page is where the cat is stopped, and the draft stays.
        app.buttons["conversationMore"].tap()
        let stop = app.buttons["pageStop"]
        wait(stop)
        sleep(1)
        try shot("stop-on-the-page")
        let since = mock.lastSeq()
        stop.tap()
        XCTAssertTrue(stop.waitForNonExistence(timeout: 8), "nothing runs any more")
        XCTAssertTrue(mock.requests(since: since).contains { $0.method == "POST" && $0.path == "/v1/conversations/\(conversation)/stop" })
        app.buttons["conversationPageDone"].tap()
        XCTAssertTrue(element("conversationPage").waitForNonExistence(timeout: 6))
        XCTAssertEqual(element("composerField").value as? String, "one more thing")
        status("replying")
        element("composerField").tap()
        element("composerField").typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: 14))
        stopButton(shown: true)
    }

    private func hold(from before: String, to after: String) throws {
        try launch()
        status(before)
        element("star-\(conversation)").tap()
        wait(element("composerField"))
        stopButton(shown: before != "replied")
        try shot("\(before)-to-\(after)-1-before")

        app.buttons["conversationMore"].tap()
        let tasks = app.buttons["pageTasks"]
        wait(tasks)
        status(after)
        sleep(2)
        try shot("\(before)-to-\(after)-2-page")
        XCTAssertTrue(tasks.exists, "the page closed by itself: \(before) to \(after)")
        tasks.tap()
        wait(app.buttons["tasksSheetDone"])

        // The run did change under the page.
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

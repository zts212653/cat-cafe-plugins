import XCTest

/// The helpers a cat sends off: one line at the end of its reply, drawn the same for every cat; the list opens over
/// the conversation and stays open while they come back; a helper opens to its report. Never words of the cat itself.
final class PhoneSubagentsUITests: XCTestCase {
    private let app = XCUIApplication()
    private var mock: MockGateway!
    private var env: [String: String] { ProcessInfo.processInfo.environment }

    private func element(_ id: String) -> XCUIElement {
        app.descendants(matching: .any).matching(identifier: id).firstMatch
    }

    private func wait(_ e: XCUIElement, seconds: TimeInterval = 12, file: StaticString = #filePath, line: UInt = #line) {
        XCTAssertTrue(e.waitForExistence(timeout: seconds), "Expected \(e)", file: file, line: line)
    }

    private func waitForLabel(_ e: XCUIElement, containing words: String, file: StaticString = #filePath, line: UInt = #line) {
        let found = expectation(for: NSPredicate(format: "label CONTAINS %@", words), evaluatedWith: e)
        XCTAssertEqual(XCTWaiter().wait(for: [found], timeout: 12), .completed, "\(e.exists ? e.label : "nothing") lacks \(words)", file: file, line: line)
    }

    private func shot(_ label: String) throws {
        guard let directory = env["CATCAFE_SCREENSHOT_DIR"] else { return }
        try XCUIScreen.main.screenshot().pngRepresentation.write(to: URL(fileURLWithPath: directory).appendingPathComponent(label + ".png"))
    }

    @discardableResult
    private func play(_ scene: String, _ step: String? = nil, in conversation: String? = nil) throws -> [String: String] {
        var body = ["scene": scene]
        body["step"] = step
        body["conversationId"] = conversation
        return try XCTUnwrap(mock.call("POST", "dev/subagents", body: body) as? [String: String])
    }

    private func launch(language: String = "zh") throws {
        continueAfterFailure = false
        guard let link = env["CATCAFE_PAIR_LINK"] else { throw XCTSkip("Requires the local DevMock") }
        mock = try XCTUnwrap(MockGateway(link: link))
        try play("reset")
        app.launchArguments = language == "zh" ? ["-AppleLanguages", "(zh-Hans,en)", "-AppleLocale", "zh_CN"] : ["-AppleLanguages", "(en)", "-AppleLocale", "en_US"]
        app.launchEnvironment["CATCAFE_UI_LANGUAGE"] = language
        app.launch()
        if element("pairLinkField").waitForExistence(timeout: 3) {
            app.open(try XCTUnwrap(URL(string: link)))
            if app.buttons["pairConnect"].waitForExistence(timeout: 4) { app.buttons["pairConnect"].tap() }
        }
        wait(element("star-thread_demo_main"), seconds: 20)
    }

    /// The sheet's own back button: the conversation underneath has one too.
    private func backToTheList() {
        app.buttons.matching(identifier: "BackButton").allElementsBoundByIndex.last { $0.isHittable }?.tap()
        wait(element("subagentsDone"))
    }

    /// A conversation one cat leads, in the plain presentation.
    private func openPlain() {
        element("star-thread_demo_main").tap()
        wait(element("familyButton"))
        element("familyButton").tap()
        wait(app.buttons["row-thread_demo_avatars"])
        app.buttons["row-thread_demo_avatars"].tap()
        wait(element("composerField"))
    }

    func testEveryCatSaysItTheSameWayAndTheLeadingOneIsNamedAmongSeveral() throws {
        try launch()
        openPlain()
        let ids = try play("several")
        let (lead, codex, agy) = (try XCTUnwrap(ids["lead"]), try XCTUnwrap(ids["codex"]), try XCTUnwrap(ids["agy"]))
        waitForLabel(element("subagents-\(lead)"), containing: "子代理 2 · 都完成了")
        waitForLabel(element("subagents-\(codex)"), containing: "子代理 2 · 1 个失败")
        XCTAssertFalse(element("subagents-\(agy)").exists, "folded, with nothing left to know")
        XCTAssertTrue(app.staticTexts["宪宪"].exists, "the leading cat says its name when others answer too")
        sleep(1)
        try shot("subagents-several")

        app.staticTexts["奶盖"].firstMatch.tap()
        waitForLabel(element("subagents-\(agy)"), containing: "子代理 1 · 都完成了")
        try shot("subagents-several-unfolded")

        // A provider that gives no words for the work leaves its task id; the reason is whole where it opens.
        element("subagents-\(codex)").tap()
        waitForLabel(element("subagentsTitle"), containing: "小星星 · 子代理")
        waitForLabel(element("subagent-read_device_logs"), containing: "失败")
        try shot("subagents-sheet-codex")
        element("subagent-reproduce_expiry").tap()
        wait(app.staticTexts["最终回报"])
        app.buttons["之前的 2 条进展"].tap()
        wait(app.staticTexts["进展"].firstMatch)
        try shot("subagents-report-codex")
        backToTheList()
        element("subagentsDone").tap()
    }

    func testTheSheetStaysOpenWhileTheyComeBack() throws {
        try launch()
        openPlain()
        try play("live", "start")
        let line = element("subagents-msg_demo_helpers_live")
        waitForLabel(line, containing: "子代理 2 · 2 个运行中")
        try shot("subagents-live-no-words")
        line.tap()
        let clock = element("subagent-clock"), refresh = element("subagent-refresh")
        waitForLabel(clock, containing: "正在搜索 · 9 次工具调用")
        waitForLabel(refresh, containing: "正在调用 demo_trace")
        let first = clock.label
        let ticked = expectation(for: NSPredicate(format: "label != %@", first), evaluatedWith: clock)
        XCTAssertEqual(XCTWaiter().wait(for: [ticked], timeout: 5), .completed, "its time runs on")
        try shot("subagents-sheet-running")

        // The cat says something, then finishes: its row turns from helpers alone to a stream to a message.
        try play("live", "words")
        waitForLabel(clock, containing: "完成")
        XCTAssertTrue(refresh.label.contains("运行中"), refresh.label)
        try play("live", "done")
        waitForLabel(refresh, containing: "完成")
        clock.tap()
        wait(app.staticTexts["最终回报"])
        XCTAssertTrue(app.textViews.matching(NSPredicate(format: "value CONTAINS %@", "叠在一起")).firstMatch.exists
            || app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "叠在一起")).firstMatch.exists)
        sleep(1)
        try shot("subagents-report")
        backToTheList()
        element("subagentsDone").tap()
        waitForLabel(line, containing: "子代理 2 · 都完成了")
        XCTAssertEqual(app.descendants(matching: .any).matching(identifier: "subagents-msg_demo_helpers_live").count, 1, "one reply, one line")
        sleep(1)
        try shot("subagents-live-done")
    }

    func testABatchFoldsWhatIsDoneAndKeepsItsPhases() throws {
        try launch()
        openPlain()
        let batch = try XCTUnwrap(try play("batch")["batch"])
        let line = element("subagents-\(batch)")
        waitForLabel(line, containing: "子代理 11 · 1 个失败 · 1 个已中断")
        line.tap()
        wait(app.staticTexts["审一遍手机端"])
        wait(app.staticTexts["8 / 8"])
        wait(app.staticTexts["1 / 3"])
        XCTAssertFalse(element("subagent-look-0").exists, "what is done stays behind its line")
        try shot("subagents-batch")
        app.buttons["subagentsFinished"].firstMatch.tap()
        wait(element("subagent-look-0"))
    }

    func testAReplyStoppedBeforeAWordStillSaysWhoWasOut() throws {
        try launch()
        openPlain()
        let stopped = try XCTUnwrap(try play("stopped")["stopped"])
        let line = element("subagents-\(stopped)")
        waitForLabel(line, containing: "子代理 2 · 2 个已中断")
        try shot("subagents-stopped")

        // Sent out again and stopped before it was back: its first report is kept, but not as this round's answer.
        line.tap()
        wait(element("subagent-refresh"))
        element("subagent-refresh").tap()
        wait(app.staticTexts["尚无子代理消息"])
        XCTAssertFalse(app.staticTexts["最终回报"].exists)
        app.buttons["之前的 1 条进展"].tap()
        wait(app.staticTexts["最终回报"])
        sleep(1)
        try shot("subagents-report-earlier")
    }

    func testAReplyReadHalfwayDoesNotSayRunningForeverWhenItsEndNeverArrives() throws {
        try launch()
        try play("unannounced", "start")
        openPlain()
        let line = element("subagents-msg_demo_helpers_unannounced")
        waitForLabel(line, containing: "子代理 1 · 1 个运行中")
        try play("unannounced", "end")
        waitForLabel(line, containing: "子代理 1 · 1 个已中断")
    }

    func testInTheLeadPresentationAndInEnglish() throws {
        try launch(language: "en")
        element("star-thread_demo_main").tap()
        wait(element("composerField"))
        let batch = try XCTUnwrap(try play("batch", in: "thread_demo_main")["batch"])
        let line = element("subagents-\(batch)")
        waitForLabel(line, containing: "Subagents 11 · 1 failed · 1 interrupted")
        sleep(1)
        try shot("subagents-lead-en")
        line.tap()
        waitForLabel(element("subagent-judge-1"), containing: "Failed")
        try shot("subagents-sheet-en")
    }
}

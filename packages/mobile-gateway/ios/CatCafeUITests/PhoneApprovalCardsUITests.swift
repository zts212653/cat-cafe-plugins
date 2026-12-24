import XCTest

/// What he looks at before he approves: which cat, which model, how hard it thinks. It stands on the card
/// and on the folded lines of a batch before anything is opened, and an open-thread card changes the effort right there.
///
///   python3 DevMock/mock_gateway.py
///   TEST_RUNNER_CATCAFE_PAIR_LINK='catcafe://pair?...' xcodebuild test -only-testing:CatCafeUITests/PhoneApprovalCardsUITests ...
final class PhoneApprovalCardsUITests: XCTestCase {
    private let app = XCUIApplication()
    private var mock: MockGateway!
    private var env: [String: String] { ProcessInfo.processInfo.environment }
    private let first = "prop_demo_round_1", second = "prop_demo_round_2", schedule = "sched_demo_1"

    func testWhoAndHowHardStandOnTheCards() throws {
        try openInbox("zh")
        // Folded lines of the batch.
        for words in ["奶盖", "Gemini 4 Neon", "high"] {
            label(element("todoRoundWho-decision:approval:F128:\(first)"), contains: words)
        }
        label(element("todoRoundWho-decision:approval:F128:\(second)"), contains: "GPT-6.3")
        try shot("cards-zh")

        // Opened: who with the model, the settings in a line, the rest folded.
        app.staticTexts["Mobile To-do Contract Parity"].firstMatch.tap()
        let effort = app.buttons["todoF128Effort-\(first)-gemini-neon"]
        reveal(effort)
        label(element("todoF128Settings-\(first)"), contains: "只回最终结果 · Mobile Parity")
        XCTAssertFalse(element("todoF128Message-\(first)").exists)
        XCTAssertEqual(effort.value as? String, "high")
        try shot("card-thread-zh")

        // The effort changes on the card, and the approval carries it.
        effort.tap()
        wait(app.buttons["medium"])
        try shot("card-effort-menu-zh")
        app.buttons["medium"].tap()
        let changed = expectation(for: NSPredicate(format: "value == %@", "medium"), evaluatedWith: effort)
        XCTAssertEqual(XCTWaiter().wait(for: [changed], timeout: 5), .completed)
        app.buttons["todoF128More-\(first)"].tap()
        wait(element("todoF128Message-\(first)"))
        try shot("card-thread-open-zh")
        app.buttons["todoF128More-\(first)"].tap()
        let since = mock.lastSeq()
        let approve = app.buttons["todoAction-\(first)-approve"]
        reveal(approve)
        approve.tap()
        let sent = expectation(for: NSPredicate { _, _ in
            let body = self.mock.requests(since: since).first { $0.path == "/v1/proposals/\(self.first)/approve" }?.body
            return (body?["memberEfforts"] as? [String: String]) == ["gemini-neon": "medium"]
        }, evaluatedWith: nil)
        XCTAssertEqual(XCTWaiter().wait(for: [sent], timeout: 10), .completed, "approved with the effort he set")

        // A scheduled task: who runs it and how hard, and what changes, one line each.
        let runner = element("todoF139Runner-\(schedule)")
        reveal(runner)
        label(runner, contains: "小太阳")
        label(runner, contains: "high")
        try shot("card-schedule-zh")
    }

    /// 「全部同意」 makes every request at once and sends them one by one: a card that waits its turn cannot be changed any
    /// more, or it would say one effort and be approved with another. Nor can it be refused or sent back from here: the
    /// batch would go on and approve it all the same.
    func testABatchIsApprovedWithWhatItsCardsSay() throws {
        try openInbox("zh")
        app.staticTexts["Approval Card Bilingual Suite"].firstMatch.tap()
        let effort = app.buttons["todoF128Effort-\(second)-codex63-astra"]
        reveal(effort)
        XCTAssertEqual(effort.value as? String, "medium")
        effort.tap()
        wait(app.buttons["high"])
        app.buttons["high"].tap()
        let changed = expectation(for: NSPredicate(format: "value == %@", "high"), evaluatedWith: effort)
        XCTAssertEqual(XCTWaiter().wait(for: [changed], timeout: 5), .completed)
        let revise = element("todoRoundRevisionInput-round_demo_todo_1")
        XCTAssertTrue(revise.exists)
        mock.call("POST", "dev/approvals", body: ["answers": [["ms": 8000]]])
        let since = mock.lastSeq()
        let all = app.buttons["todoRoundApproveAll-round_demo_todo_1"]
        reveal(all)
        all.tap()
        let locked = expectation(for: NSPredicate(format: "exists == true AND isEnabled == false"), evaluatedWith: effort)
        XCTAssertEqual(XCTWaiter().wait(for: [locked], timeout: 6), .completed, "changed while the first card is on its way")
        for action in ["approve", "reject"] {
            let button = app.buttons["todoAction-\(second)-\(action)"]
            XCTAssertTrue(button.exists && !button.isEnabled, "\(action) while the batch is on its way")
        }
        XCTAssertFalse(revise.exists, "sent back while the batch is on its way")
        XCTAssertEqual(effort.value as? String, "high")
        try shot("batch-on-its-way-zh")
        let sent = expectation(for: NSPredicate { _, _ in
            let body = self.mock.requests(since: since).first { $0.path == "/v1/proposals/\(self.second)/approve" }?.body
            return (body?["memberEfforts"] as? [String: String])?["codex63-astra"] == "high"
        }, evaluatedWith: nil)
        XCTAssertEqual(XCTWaiter().wait(for: [sent], timeout: 20), .completed, "approved with high, as its card said")
    }

    /// Two of three fail while the third is still being sent: they are his again when the batch is through, not before.
    func testACardThatFailedWaitsForTheRestOfItsBatch() throws {
        try openInbox("zh", roundCards: 3)
        app.staticTexts["Mobile To-do Contract Parity"].firstMatch.tap()
        let approve = app.buttons["todoAction-\(first)-approve"], reject = app.buttons["todoAction-\(first)-reject"]
        reveal(approve)
        mock.call("POST", "dev/approvals", body: ["answers": [["status": 503], ["status": 503], ["ms": 12000]]])
        let since = mock.lastSeq()
        let all = app.buttons["todoRoundApproveAll-round_demo_todo_1"]
        let revise = element("todoRoundRevisionInput-round_demo_todo_1")
        reveal(all)
        all.tap()
        let third = expectation(for: NSPredicate { _, _ in
            self.mock.requests(since: since).contains { $0.path == "/v1/proposals/prop_demo_round_3/approve" }
        }, evaluatedWith: nil)
        XCTAssertEqual(XCTWaiter().wait(for: [third], timeout: 10), .completed)
        XCTAssertTrue(approve.exists && !approve.isEnabled && reject.exists && !reject.isEnabled, "his again while the third is on its way")
        XCTAssertFalse(revise.exists, "sent back while the third is on its way")
        try shot("batch-two-failed-zh")
        wait(revise, seconds: 20)
        XCTAssertTrue(approve.isEnabled && reject.isEnabled, "still locked when the batch is through")
        try shot("batch-through-zh")
    }

    func testTheCardsInEnglish() throws {
        try openInbox("en")
        app.staticTexts["Mobile To-do Contract Parity"].firstMatch.tap()
        reveal(app.buttons["todoF128Effort-\(first)-gemini-neon"])
        XCTAssertTrue(app.buttons["todoF128More-\(first)"].label.contains("First message and settings"))
        try shot("card-thread-en")
        reveal(element("todoF139Runner-\(schedule)"))
        label(element("todoF139Runner-\(schedule)"), contains: "high")
        try shot("card-schedule-en")
    }

    // MARK: Helpers

    private func openInbox(_ language: String, roundCards: Int = 2) throws {
        continueAfterFailure = false
        guard let link = env["CATCAFE_PAIR_LINK"], !link.isEmpty else { throw XCTSkip("Requires the local DevMock") }
        mock = try XCTUnwrap(MockGateway(link: link))
        mock.call("POST", "dev/todo-fixtures", body: ["roundCards": roundCards])
        app.launchArguments = ["-AppleLanguages", language == "zh" ? "(zh-Hans,en)" : "(en)", "-AppleLocale", language == "zh" ? "zh_CN" : "en_US"]
        app.launchEnvironment["CATCAFE_UI_LANGUAGE"] = language
        app.launch()
        let field = element("pairLinkField")
        if field.waitForExistence(timeout: 4) {
            field.tap()
            field.typeText(link)
            app.buttons["pairConnect"].tap()
        }
        wait(element("star-thread_demo_main"), seconds: 20)
        app.buttons["openTodoButton"].tap()
        wait(element("todoRoundCard-round_demo_todo_1"), seconds: 15)
        sleep(1) // the originals are read
    }

    /// Scrolls the sheet until `e` can be tapped.
    private func reveal(_ e: XCUIElement, file: StaticString = #filePath, line: UInt = #line) {
        for _ in 0..<12 where !(e.exists && e.isHittable) {
            let from = app.coordinate(withNormalizedOffset: CGVector(dx: 0.98, dy: 0.7))
            from.press(forDuration: 0.05, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.98, dy: 0.4)), withVelocity: .slow, thenHoldForDuration: 0.2)
        }
        XCTAssertTrue(e.exists && e.isHittable, "never came into view: \(e)", file: file, line: line)
    }

    private func label(_ e: XCUIElement, contains words: String, file: StaticString = #filePath, line: UInt = #line) {
        let found = expectation(for: NSPredicate(format: "label CONTAINS %@", words), evaluatedWith: e)
        XCTAssertEqual(XCTWaiter().wait(for: [found], timeout: 12), .completed, "\(e.exists ? e.label : "nothing") lacks \(words)", file: file, line: line)
    }

    private func element(_ id: String) -> XCUIElement {
        app.descendants(matching: .any).matching(identifier: id).firstMatch
    }

    private func wait(_ e: XCUIElement, seconds: TimeInterval = 12, file: StaticString = #filePath, line: UInt = #line) {
        XCTAssertTrue(e.waitForExistence(timeout: seconds), "Expected \(e)", file: file, line: line)
    }

    private func shot(_ label: String) throws {
        guard let directory = env["CATCAFE_SCREENSHOT_DIR"] else { return }
        let file = URL(fileURLWithPath: directory).appendingPathComponent(label + ".png")
        try XCUIScreen.main.screenshot().pngRepresentation.write(to: file)
    }
}

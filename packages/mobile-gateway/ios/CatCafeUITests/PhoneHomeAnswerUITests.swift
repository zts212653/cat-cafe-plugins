import XCTest

/// A cat answered what he said while it was at work and ended without calling him (cat-cafe 「答完就亮」, F124): Home's row
/// says which of his words it answered, a tap or the card lands on the answer, the mailbox lists it, and reading the
/// line puts it away everywhere. It asks nothing of him: no 「需要你」, no buttons to settle it.
///
///   python3 DevMock/mock_gateway.py
///   TEST_RUNNER_CATCAFE_PAIR_LINK='catcafe://pair?...' xcodebuild test -only-testing:CatCafeUITests/PhoneHomeAnswerUITests ...
final class PhoneHomeAnswerUITests: XCTestCase {
    private let app = XCUIApplication()
    private var mock: MockGateway!
    private var env: [String: String] { ProcessInfo.processInfo.environment }
    /// In the fixture: nothing waits in the garden line; a cat's @ waits in the launch check.
    private let garden = "thread_demo_garden", launchCheck = "thread_demo_launch_check", main = "thread_demo_main"
    private let asked = "示例：右边怎么 128 没了", line = "示例：在右边第二栏，被收起来了"

    func testTheRowTheCardTheAnswerAndReadingPutsItAway() throws {
        try launch()
        mock.call("POST", "dev/home-answer", body: ["conversationId": garden, "asked": asked, "line": line, "catId": "codex63-astra"])
        // Said after the answer: opening must land on the answer, not the newest.
        for n in 1...8 {
            let later = "示例：之后的第 \(n) 条\n" + (1...6).map { "- 第 \($0) 行" }.joined(separator: "\n")
            mock.call("POST", "dev/new-message", body: ["conversationId": garden, "text": later])
        }
        label(row(garden), contains: "回答了「\(asked)」")
        XCTAssertFalse(row(garden).label.contains("需要你"), "an answer asks nothing of him")
        try shot("answer-1-home-row")

        peek(garden)
        let answer = element("peekAnswer")
        wait(answer)
        // The card's face is the cat that answered: its name is not said twice.
        label(answer, contains: "回答了「\(asked)」")
        XCTAssertFalse(answer.label.contains("小星星回答了"), answer.label)
        label(answer, contains: line)
        XCTAssertFalse(element("peekIgnore").exists, "nothing to settle on an answer")
        XCTAssertFalse(element("peekDone").exists)
        try shot("answer-2-peek")

        answer.tap()
        wait(element("composerField"))
        let landed = text(line), newest = text("示例：之后的第 8 条")
        wait(landed)
        sleep(2)
        XCTAssertTrue(landed.isHittable, "at the answer")
        XCTAssertFalse(newest.exists && newest.isHittable, "not at the newest")
        try shot("answer-3-opened-at-the-answer")

        // Having it in front of him read the line: the host put the answer away, and the row says what it said before.
        XCTAssertTrue(mock.requests(since: since).contains { $0.method == "POST" && $0.path == "/v1/conversations/\(garden)/read" })
        app.navigationBars.buttons.element(boundBy: 0).tap()
        wait(row(garden))
        let away = expectation(for: NSPredicate(format: "NOT (label CONTAINS %@)", "回答了"), evaluatedWith: row(garden))
        XCTAssertEqual(XCTWaiter().wait(for: [away], timeout: 10), .completed, "still says it: \(row(garden).label)")
        try shot("answer-4-read-and-gone")
    }

    func testTheMailboxListsItAndATapGoesToTheAnswer() throws {
        try launch()
        let planted = mock.call("POST", "dev/home-answer", body: ["conversationId": garden, "asked": asked, "line": line]) as? [String: Any]
        let messageId = try XCTUnwrap(planted?["messageId"] as? String)
        app.buttons["openTodoButton"].tap()
        let answerRow = element("todoAnswer-answer:\(messageId)")
        wait(answerRow)
        label(answerRow, contains: line)
        label(answerRow, contains: "回答了「\(asked)」")
        try shot("answer-5-mailbox")
        answerRow.tap()
        wait(element("composerField"))
        wait(text(line))
        sleep(1)
        XCTAssertTrue(text(line).isHittable, "at the answer")
    }

    func testWithAnAtWaitingTheCardKeepsTheAtAndItsButtonsAndTheAnswerGoesUnderIt() throws {
        try launch()
        // The launch check's @ came before this answer: the row says the answer, the card keeps the @ above it.
        mock.call("POST", "dev/home-answer", body: ["conversationId": launchCheck, "asked": asked, "line": line, "catId": "codex63-astra"])
        label(row(launchCheck), contains: "回答了「\(asked)」")
        peek(launchCheck)
        wait(element("peekIgnore"))
        wait(element("peekDone"))
        label(element("peekBody"), contains: "@你")
        let answer = element("peekAnswer")
        wait(answer)
        label(answer, contains: "小星星回答了「\(asked)」")
        try shot("answer-6-peek-with-an-at")
        // 打开 goes where the row goes: the answer came last.
        app.buttons["peekOpen"].tap()
        wait(element("composerField"))
        wait(text(line))
        sleep(1)
        XCTAssertTrue(text(line).isHittable, "at the answer")
    }

    // MARK: Helpers

    private var since = 0

    private func launch() throws {
        continueAfterFailure = false
        guard let link = env["CATCAFE_PAIR_LINK"], !link.isEmpty else { throw XCTSkip("Requires the local DevMock") }
        mock = try XCTUnwrap(MockGateway(link: link))
        mock.call("POST", "dev/reset-home")
        app.launchArguments = ["-AppleLanguages", "(zh-Hans,en)", "-AppleLocale", "zh_CN"]
        app.launchEnvironment["CATCAFE_UI_LANGUAGE"] = "zh"
        app.launch()
        let field = element("pairLinkField")
        if field.waitForExistence(timeout: 4) {
            field.tap()
            field.typeText(link)
            app.buttons["pairConnect"].tap()
        }
        wait(row(main), seconds: 20)
        sleep(2) // the event stream settles
        since = mock.lastSeq()
    }

    private func row(_ conversationId: String) -> XCUIElement { element("star-" + conversationId) }

    /// A long press on its row opens the card.
    private func peek(_ conversationId: String, file: StaticString = #filePath, line: UInt = #line) {
        wait(row(conversationId), file: file, line: line)
        row(conversationId).press(forDuration: 0.8)
        wait(element("peekCard"), seconds: 5, file: file, line: line)
        sleep(1) // the card has settled
    }

    private func label(_ e: XCUIElement, contains words: String, file: StaticString = #filePath, line: UInt = #line) {
        let found = expectation(for: NSPredicate(format: "label CONTAINS %@", words), evaluatedWith: e)
        XCTAssertEqual(XCTWaiter().wait(for: [found], timeout: 12), .completed, "\(e.exists ? e.label : "nothing") lacks \(words)", file: file, line: line)
    }

    private func element(_ id: String) -> XCUIElement {
        app.descendants(matching: .any).matching(identifier: id).firstMatch
    }

    private func text(_ words: String) -> XCUIElement {
        app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", words)).firstMatch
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

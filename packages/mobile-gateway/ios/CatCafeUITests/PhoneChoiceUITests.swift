import XCTest

/// Choices a cat asks are answered on the phone as on the desktop: the web's words go to the asking cat as a reply to its
/// message (a whisper stays one), then the choice's answered state is saved; adjacent choices go together.
final class PhoneChoiceUITests: XCTestCase {
    private let app = XCUIApplication()
    private var mock: MockGateway!
    private var env: [String: String] { ProcessInfo.processInfo.environment }

    private func element(_ id: String) -> XCUIElement {
        app.descendants(matching: .any).matching(identifier: id).firstMatch
    }

    private func text(_ words: String) -> XCUIElement {
        app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", words)).firstMatch
    }

    private func wait(_ e: XCUIElement, seconds: TimeInterval = 12, file: StaticString = #filePath, line: UInt = #line) {
        XCTAssertTrue(e.waitForExistence(timeout: seconds), "Expected \(e)", file: file, line: line)
    }

    /// Scrolls the conversation up until `e` can be tapped.
    private func reveal(_ e: XCUIElement, file: StaticString = #filePath, line: UInt = #line) {
        for _ in 0..<8 where !(e.exists && e.isHittable) { app.swipeDown() }
        XCTAssertTrue(e.isHittable, "Could not reach \(e)", file: file, line: line)
    }

    private func shot(_ label: String) throws {
        guard let directory = env["CATCAFE_SCREENSHOT_DIR"] else { return }
        let file = URL(fileURLWithPath: directory).appendingPathComponent(label + ".png")
        try XCUIScreen.main.screenshot().pngRepresentation.write(to: file)
    }

    /// The requests the app made after `since` (DevMock `GET /dev/requests`).
    private func requests(since: Int) -> [[String: Any]] {
        let answer = mock.call("GET", "dev/requests?since=\(since)") as? [String: Any]
        return answer?["requests"] as? [[String: Any]] ?? []
    }

    private func lastSeq() -> Int { requests(since: 0).last?["seq"] as? Int ?? 0 }

    /// Waits for the send and the block-state saves that answer `messageId`, and returns their bodies.
    private func answer(of messageId: String, since: Int, saves: Int, file: StaticString = #filePath, line: UInt = #line)
        -> (send: [String: Any], saves: [[String: Any]]) {
        var send: [String: Any] = [:]
        var patched: [[String: Any]] = []
        for _ in 0..<40 {
            let made = requests(since: since)
            send = made.last { ($0["method"] as? String) == "POST" && ($0["path"] as? String) == "/v1/conversations/thread_demo_main/messages" }?["body"] as? [String: Any] ?? [:]
            patched = made.filter { ($0["path"] as? String) == "/v1/conversations/thread_demo_main/messages/\(messageId)/block-state" }
                .compactMap { $0["body"] as? [String: Any] }
            if !send.isEmpty && patched.count >= saves { break }
            Thread.sleep(forTimeInterval: 0.3)
        }
        XCTAssertFalse(send.isEmpty, "no answer was sent", file: file, line: line)
        XCTAssertEqual(patched.count, saves, "block-state saves", file: file, line: line)
        return (send, patched)
    }

    private func launch() throws -> [String: String] {
        continueAfterFailure = false
        guard let link = env["CATCAFE_PAIR_LINK"] else { throw XCTSkip("Requires the local DevMock") }
        mock = try XCTUnwrap(MockGateway(link: link))
        mock.call("POST", "dev/inbox-arrival", body: ["reset": true])
        let seeded = try XCTUnwrap(mock.call("POST", "dev/choices", body: [:]) as? [String: String])
        app.launchArguments = ["-AppleLanguages", "(zh-Hans,en)", "-AppleLocale", "zh_CN"]
        app.launchEnvironment["CATCAFE_UI_LANGUAGE"] = "zh"
        app.launch()
        if element("pairLinkField").waitForExistence(timeout: 3) {
            app.open(try XCTUnwrap(URL(string: link)))
            if app.buttons["pairConnect"].waitForExistence(timeout: 4) { app.buttons["pairConnect"].tap() }
        }
        wait(element("star-thread_demo_main"), seconds: 20)
        return seeded
    }

    func testChoicesAnswerAsTheDesktopDoes() throws {
        let seeded = try launch()
        let whisper = try XCTUnwrap(seeded["whisper"]), pair = try XCTUnwrap(seeded["pair"]), alone = try XCTUnwrap(seeded["alone"])
        element("star-thread_demo_main").tap()

        // Bound to a runtime decision: shown, not answerable here.
        wait(element("choice-choice_runtime"))
        XCTAssertFalse(element("choiceOption-choice_runtime-keep").isEnabled)
        XCTAssertTrue(text("这个选择要在电脑上回答").exists)
        wait(element("choice-choice_cards"))
        XCTAssertTrue(element("choiceRandom-choice_cards").exists)
        try shot("choices-open")

        // A whisper's choice: the answer goes to its cat only, as a whisper replying to it; then its state is saved.
        var since = lastSeq()
        let secret = element("choiceOption-choice_secret-yes")
        reveal(secret)
        secret.tap()
        element("choiceSubmit-choice_secret").tap()
        let whispered = answer(of: whisper, since: since, saves: 1)
        XCTAssertEqual(whispered.send["text"] as? String, "我选了：示例：好")
        XCTAssertEqual(whispered.send["replyTo"] as? String, whisper)
        XCTAssertEqual(whispered.send["mentions"] as? [String], ["opus55"])
        XCTAssertEqual(whispered.send["whisperTo"] as? [String], ["opus55"])
        XCTAssertEqual(whispered.saves.first?["blockId"] as? String, "choice_secret")
        XCTAssertEqual(whispered.saves.first?["selectedIds"] as? [String], ["yes"])
        let locked = expectation(for: NSPredicate(format: "isEnabled == false"), evaluatedWith: element("choiceOption-choice_secret-no"))
        wait(for: [locked], timeout: 10)

        // Two choices side by side are answered together, in one message, each state saved.
        since = lastSeq()
        let pen = element("choiceOption-choice_tools-pen")
        reveal(pen)
        pen.tap()
        element("choiceOption-choice_tools-ruler").tap()
        element("choiceOption-choice_tools-glue").tap() // over maxSelect 2: not taken
        element("choiceOption-choice_ship-__confirm__").tap()
        try shot("choices-pair-picked")
        element("choiceGroupSubmit-__auto_choice_tools").tap()
        let together = answer(of: pair, since: since, saves: 2)
        XCTAssertEqual(together.send["text"] as? String, "我选了：✏️ 示例：笔, 示例：尺（示例：用哪些工具）\n确认 — 示例：今天上线？")
        XCTAssertEqual(together.send["replyTo"] as? String, pair)
        XCTAssertNil(together.send["whisperTo"], "an ordinary message's answer is not a whisper")
        XCTAssertEqual(together.saves.map { $0["blockId"] as? String }, ["choice_tools", "choice_ship"])
        XCTAssertEqual(together.saves.first?["selectedIds"] as? [String], ["pen", "ruler"])

        // A custom answer: its words are the option's label and what the owner typed, with the choice's title.
        since = lastSeq()
        let other = element("choiceOption-choice_lunch-other")
        reveal(other)
        other.tap()
        let field = element("choiceCustom-choice_lunch")
        wait(field)
        XCTAssertFalse(element("choiceSubmit-choice_lunch").isEnabled, "nothing typed yet")
        field.tap()
        field.typeText("sushi")
        // The keyboard can cover the button; return sends the same words (web: Enter in the custom input submits).
        let submit = element("choiceSubmit-choice_lunch")
        if submit.isHittable { submit.tap() } else { field.typeText("\n") }
        let custom = answer(of: alone, since: since, saves: 1)
        XCTAssertEqual(custom.send["text"] as? String, "示例：别的：sushi（示例：午饭）")
        XCTAssertEqual(custom.saves.first?["selectedIds"] as? [String], ["other"])
        try shot("choices-answered")
    }
}

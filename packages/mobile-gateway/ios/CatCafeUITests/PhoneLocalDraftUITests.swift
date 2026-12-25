import XCTest

/// The conversation composer's words are this phone's alone, against DevMock. He types only on the phone while the
/// conversation is read again and a cat answers; a read of the conversation that left before his send answers after it
/// (`/dev/conversation-delay`), carrying the host draft as it was then. When the phone shared the host draft, that read
/// put the sentence he had just sent back into the composer, or raised the bar asking which copy to keep. Now neither
/// happens, the phone never writes the host draft, and his words outlive a restart.
final class PhoneLocalDraftUITests: XCTestCase {
    private var app: XCUIApplication!
    private var mock: MockGateway!
    private let main = "thread_demo_main"

    func testTypingOnlyOnThePhoneNeverBringsBackTheSentSentence() throws {
        try launchPaired()
        let row = element("star-\(main)")
        must(row, 20)
        row.tap()
        let field = element("composerField")
        must(field, 10)
        sleep(2)
        field.tap()
        emptyComposer(field)
        let start = mock.lastSeq()

        // 1. The first sentence, given the pause a save to the host draft used to take.
        field.typeText("第一句")
        sleep(2)

        // 2. Leave and come back: the conversation is read again, and that read answers late, as it was when it left.
        mock.call("POST", "dev/conversation-delay", body: ["conversationId": main, "ms": 8000])
        back()
        row.tap()
        must(field, 10)
        XCTAssertEqual(field.value as? String, "第一句")

        // 3. Send it while that read is on its way (a cat starts answering), then type the next one at once.
        tapSend()
        field.tap()
        field.typeText("第二句")
        shot("local-draft-01-typing-on")

        // 4. Until well after the late read has answered: the composer holds only what he typed, and nothing asks.
        let conflictBar = element("draftConflictBar")
        for _ in 0..<12 {
            let words = field.value as? String ?? ""
            XCTAssertFalse(words.contains("第一句"), "the sent sentence came back: \(words)")
            XCTAssertFalse(conflictBar.exists, "a bar asks which copy to keep")
            sleep(1)
        }
        XCTAssertEqual(field.value as? String, "第二句")
        shot("local-draft-02-after-the-late-read")

        let requests = mock.requests(since: start)
        XCTAssertFalse(requests.contains { $0.method == "PUT" && $0.path.hasSuffix("/draft") }, "the host draft is the desktop's")
        let sends = requests.filter { $0.method == "POST" && $0.path == "/v1/conversations/\(main)/messages" }
        XCTAssertEqual(sends.map { $0.body?["text"] as? String }, ["第一句"])
        XCTAssertNil(sends.first?.body?["draftRevision"], "a send carries no draft revision")

        // 5. The words outlive a restart (from this phone's disk), then the composer is left empty for later tests.
        app.terminate()
        app.launch()
        must(row, 20)
        row.tap()
        must(field, 10)
        sleep(2)
        XCTAssertEqual(field.value as? String, "第二句", "kept on the phone across a restart")
        shot("local-draft-03-after-restart")
        field.tap()
        emptyComposer(field)
    }

    /// Launches the app paired with DevMock (the pairing is kept between launches).
    private func launchPaired() throws {
        let link = ProcessInfo.processInfo.environment["CATCAFE_PAIR_LINK"] ?? ""
        guard !link.isEmpty else {
            throw XCTSkip("Start DevMock/mock_gateway.py and pass TEST_RUNNER_CATCAFE_PAIR_LINK.")
        }
        continueAfterFailure = false
        mock = try XCTUnwrap(MockGateway(link: link))
        app = XCUIApplication()
        app.launch()
        if element("pairLinkField").waitForExistence(timeout: 5) {
            let field = element("pairLinkField")
            field.tap()
            field.typeText(link)
            app.buttons["pairConnect"].tap()
        }
    }

    /// The composer's words outlast a relaunch, so an earlier case may have left some: with the field focused, they
    /// are deleted from the end until only the placeholder is left.
    private func emptyComposer(_ field: XCUIElement, file: StaticString = #filePath, line: UInt = #line) {
        for _ in 0..<3 {
            let words = field.value as? String ?? ""
            if words.isEmpty || words == field.placeholderValue { return }
            field.coordinate(withNormalizedOffset: CGVector(dx: 0.97, dy: 0.9)).tap()
            field.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: words.count + 1))
        }
        XCTFail("the composer still holds \(field.value ?? "")", file: file, line: line)
    }

    /// Taps send once it is enabled (it waits for the line to speak for the current text).
    private func tapSend(file: StaticString = #filePath, line: UInt = #line) {
        let button = app.buttons["composerSend"]
        let enabled = expectation(for: NSPredicate(format: "isEnabled == true"), evaluatedWith: button)
        XCTAssertEqual(XCTWaiter.wait(for: [enabled], timeout: 8), .completed, "send stayed disabled", file: file, line: line)
        button.tap()
    }

    private func back() {
        app.navigationBars.buttons.element(boundBy: 0).tap()
        sleep(1)
    }

    private func element(_ id: String) -> XCUIElement {
        app.descendants(matching: .any)[id]
    }

    private func must(_ element: XCUIElement, _ timeout: TimeInterval, file: StaticString = #filePath, line: UInt = #line) {
        if !element.waitForExistence(timeout: timeout) {
            shot("fail-missing-\(element.identifier)")
            XCTFail("Missing \(element)", file: file, line: line)
        }
    }

    private func shot(_ name: String) {
        let img = XCUIScreen.main.screenshot()
        let attachment = XCTAttachment(screenshot: img)
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
        if let dir = ProcessInfo.processInfo.environment["CATCAFE_SHOTS_DIR"], !dir.isEmpty {
            let url = URL(fileURLWithPath: dir).appendingPathComponent("\(name).png")
            try? FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
            try? img.pngRepresentation.write(to: url)
        }
    }
}

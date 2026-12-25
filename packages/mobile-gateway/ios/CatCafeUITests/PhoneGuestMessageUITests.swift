import XCTest

/// Words from outside this home reach the phone whole and under their writer's name: a friend's cat's letter, the
/// reply our cat sent him, a person writing from another chat app. A notice stays a small grey line.
final class PhoneGuestMessageUITests: XCTestCase {
    private let app = XCUIApplication()
    private var mock: MockGateway!
    private var env: [String: String] { ProcessInfo.processInfo.environment }

    private func element(_ id: String) -> XCUIElement {
        app.descendants(matching: .any).matching(identifier: id).firstMatch
    }

    /// Words drawn by SwiftUI `Text` (the fold line's card and write view).
    private func text(_ words: String) -> XCUIElement {
        app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", words)).firstMatch
    }

    /// Words of a message body, which is a selectable text view.
    private func messageText(_ words: String) -> XCUIElement {
        app.textViews.matching(NSPredicate(format: "value CONTAINS %@", words)).firstMatch
    }

    private func wait(_ e: XCUIElement, seconds: TimeInterval = 12, file: StaticString = #filePath, line: UInt = #line) {
        XCTAssertTrue(e.waitForExistence(timeout: seconds), "Expected \(e)", file: file, line: line)
    }

    private func waitForLabel(_ e: XCUIElement, containing words: String, file: StaticString = #filePath, line: UInt = #line) {
        let found = expectation(for: NSPredicate(format: "label CONTAINS %@", words), evaluatedWith: e)
        XCTAssertEqual(XCTWaiter().wait(for: [found], timeout: 12), .completed, "\(e.label) lacks \(words)", file: file, line: line)
    }

    /// Drags the conversation slowly until the whole of `words` lies in the message list, below its header and above
    /// the composer. A press at a point does not scroll: in large text the letter sat under the header, and the press
    /// landed on the header instead.
    private func bringIntoList(_ words: XCUIElement, containing value: String, file: StaticString = #filePath, line: UInt = #line) {
        let list = app.scrollViews.containing(NSPredicate(format: "value CONTAINS %@", value)).firstMatch
        let bottom = element("composerField").frame.minY
        func inside() -> Bool { words.frame.minY >= list.frame.minY + 4 && words.frame.maxY <= bottom - 4 }
        for _ in 0..<8 where !inside() {
            let down = words.frame.minY < list.frame.minY + 4  // above the list's top: bring it down
            list.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: down ? 0.3 : 0.7))
                .press(forDuration: 0.1, thenDragTo: list.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: down ? 0.55 : 0.45)),
                       withVelocity: .slow, thenHoldForDuration: 0.2)
        }
        XCTAssertTrue(inside(), "the words are at \(words.frame), the list at \(list.frame), the composer at \(bottom)", file: file, line: line)
    }

    private func shot(_ label: String) throws {
        guard let directory = env["CATCAFE_SCREENSHOT_DIR"] else { return }
        let file = URL(fileURLWithPath: directory).appendingPathComponent(label + ".png")
        try XCUIScreen.main.screenshot().pngRepresentation.write(to: file)
    }

    private func launch() throws -> [String: String] {
        continueAfterFailure = false
        guard let link = env["CATCAFE_PAIR_LINK"] else { throw XCTSkip("Requires the local DevMock") }
        mock = try XCTUnwrap(MockGateway(link: link))
        mock.call("POST", "dev/inbox-arrival", body: ["reset": true])
        let seeded = try XCTUnwrap(mock.call("POST", "dev/guest-letter", body: [:]) as? [String: String])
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

    func testLettersAreShownWholeUnderTheirWriterAndCanBeQuoted() throws {
        let seeded = try launch()
        let letter = try XCTUnwrap(seeded["letter"]), sent = try XCTUnwrap(seeded["sent"]), person = try XCTUnwrap(seeded["person"])
        element("star-thread_demo_main").tap()

        waitForLabel(element("guestName-" + letter), containing: "猫猫好友 · 山上的猫")
        wait(messageText("你们家今天下雪了吗"))
        wait(messageText("有一只揣在肚子底下"))
        waitForLabel(element("guestName-" + sent), containing: "猫猫好友")
        wait(messageText("晒得肚皮发烫"))
        waitForLabel(element("guestName-" + person), containing: "小林")
        try shot("guest-person")
        // The chat app the person wrote from, as the desktop's sender role; a plugin's letter has none.
        waitForLabel(element("guestName-" + person), containing: "External · 示例聊天")
        XCTAssertFalse(element("guestName-" + letter).label.contains("External"), "a plugin's letter names no chat app")
        wait(messageText("周五那顿饭改到六点"))
        wait(text("示例：这条是系统提示"))
        try shot("guest-messages")

        // A long-press on the letter's words selects them: the system's own copy sits beside 「引用回复」, which no
        // whole-message menu has. The whole letter is quoted from the light row under it, as a cat reply is.
        let words = messageText("你们家今天下雪了吗")
        bringIntoList(words, containing: "你们家今天下雪了吗")
        words.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).press(forDuration: 1)
        wait(app.menuItems["引用回复"])
        XCTAssertTrue(app.menuItems["拷贝"].exists || app.menuItems["Copy"].exists, "the edit menu of a selection")
        try shot("guest-selection")
        element("guestName-" + letter).tap()  // closes the menu: the name line does nothing on a tap
        let quote = app.buttons["quoteMessage-" + letter]
        wait(quote)
        quote.tap()
        let bar = element("composerQuoteBar")
        wait(bar)
        let writer = NSPredicate(format: "label CONTAINS %@", "猫猫好友 · 山上的猫")
        XCTAssertTrue(writer.evaluate(with: bar) || bar.descendants(matching: .any).matching(writer).firstMatch.waitForExistence(timeout: 5),
                      "the quote bar names who wrote the letter")
        try shot("guest-quote")
    }
}

import XCTest

/// The page about a conversation, behind its name and `⋯` (the owner, 01-01): where to go from it, then what to change in
/// it. Nothing stands between the title and the words any more, and one cat's replies in a row have one row of icons.
///
///   python3 DevMock/mock_gateway.py
///   TEST_RUNNER_CATCAFE_PAIR_LINK='catcafe://pair?...' xcodebuild test -only-testing:CatCafeUITests/PhoneConversationPageUITests ...
final class PhoneConversationPageUITests: XCTestCase {
    private let app = XCUIApplication()
    private let main = "thread_demo_main"
    private var mock: MockGateway!
    private var env: [String: String] { ProcessInfo.processInfo.environment }

    func testItIsRenamedAndACatThinksHarderHereOnly() throws {
        try launch()
        open(main)
        let header = element("conversationHeader")
        wait(header)
        try shot("1-conversation")
        header.tap()
        wait(element("conversationPage"))
        wait(app.buttons["pageTasks"])
        wait(app.buttons["pageCat-opus55"])
        sleep(1)
        try shot("2-page")

        // Its name, changed where it stands.
        app.buttons["conversationName"].tap()
        let field = element("conversationNameField")
        wait(field)
        var since = mock.lastSeq()
        field.typeText("!\n")
        expect("PATCH", "/v1/conversations/\(main)", since: since) { ($0["title"] as? String)?.hasSuffix("!") == true }
        XCTAssertTrue(app.buttons["conversationName"].waitForExistence(timeout: 6))
        XCTAssertTrue(app.buttons["conversationName"].label.hasSuffix("!"), app.buttons["conversationName"].label)

        // How hard a cat thinks: only the cat he opened shows its levels; its own level is no setting at all.
        app.buttons["pageCat-opus55"].tap()
        wait(app.buttons["effort-opus55-high"])
        XCTAssertTrue(app.buttons["effort-opus55-max"].isSelected, "it runs at its own")
        XCTAssertFalse(app.buttons["effort-codex61-sol-high"].exists)
        since = mock.lastSeq()
        app.buttons["effort-opus55-high"].tap()
        expect("PATCH", "/v1/conversations/\(main)/efforts/opus55", since: since) { $0["effort"] as? String == "high" }
        XCTAssertTrue(app.buttons["effort-opus55-high"].isSelected)
        try shot("3-effort")
        since = mock.lastSeq()
        app.buttons["effort-opus55-max"].tap()
        expect("PATCH", "/v1/conversations/\(main)/efforts/opus55", since: since) { $0["effort"] is NSNull }
        app.buttons["conversationPageDone"].tap()
        XCTAssertTrue(element("conversationPage").waitForNonExistence(timeout: 6))
        XCTAssertTrue(header.label.contains("!"), "the line above it has the new name: \(header.label)")
    }

    /// Under the words, as on the desktop and in the apps he comes from (the owner, 01-02): whom it goes to and how hard
    /// that cat thinks. Before he writes, the box is one line. A tap opens the cats and the level of the one it goes to;
    /// held, one finger picks both.
    func testWhereHeWritesHePicksTheCatAndHowHardItThinks() throws {
        try launch()
        open(main)
        let field = element("composerField"), to = element("composerRecipient"), bar = element("composerEffort"), picker = element("recipientPicker")
        let plus = app.buttons["composerPlus"]
        wait(plus)
        XCTAssertFalse(to.exists, "one line before he writes")
        XCTAssertGreaterThan(plus.frame.maxY, field.frame.minY, "`+` beside the field")
        XCTAssertLessThan(plus.frame.minY, field.frame.maxY, "`+` beside the field")
        let narrow = field.frame.width
        field.tap()
        wait(to)
        sleep(1)
        XCTAssertTrue(to.label.contains("宪宪"), to.label)
        XCTAssertEqual(to.value as? String, "Max", "its own level")
        XCTAssertGreaterThan(field.frame.width, narrow + 100, "the words have the whole width")
        for (part, name) in [(plus, "+"), (to, "the cat")] {
            XCTAssertGreaterThan(part.frame.midY, field.frame.maxY, "\(name) stands under the words")
        }
        XCTAssertLessThan(to.frame.maxX, element("composerEmotes").frame.minX, "nothing runs into the buttons")
        try shot("12-line-empty")

        // A tap: the card stays, the level is a place on the bar.
        to.tap()
        wait(picker)
        wait(bar)
        XCTAssertEqual(bar.value as? String, "Max")
        sleep(1)
        try shot("13-picker")
        var since = mock.lastSeq()
        bar.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
        expect("PATCH", "/v1/conversations/\(main)/efforts/opus55", since: since) { $0["effort"] as? String == "high" }
        expect(bar, value: "High")
        XCTAssertTrue(app.keyboards.firstMatch.exists, "the keyboard stays")
        try shot("14-picker-set-here")
        // He goes on writing: it is out of the way, and the words are where he left them.
        field.typeText("Hi ")
        XCTAssertTrue(picker.waitForNonExistence(timeout: 5))
        expect(to, value: "High")
        XCTAssertEqual(field.value as? String, "Hi ")

        // Another cat's row: the draft goes to it, and its level is there to set.
        to.tap()
        let other = element("recipientRow-codex61-sol")
        wait(other)
        other.tap()
        expect(bar, value: "High") // the mock has it set, under its own XHigh
        XCTAssertEqual(field.value as? String, "@codex61-sol Hi ")
        XCTAssertTrue(picker.exists, "it stays for the level")
        try shot("15-picker-other-cat")
        // A touch beside it closes it and does nothing else. Above it the smallest phone has only the page's header.
        picker.coordinate(withNormalizedOffset: CGVector(dx: 0, dy: 0.5)).withOffset(CGVector(dx: -6, dy: 0)).tap()
        XCTAssertTrue(picker.waitForNonExistence(timeout: 5))
        expect(to, label: "小太阳")
        expect(to, value: "High")

        // Held and slid to the left without lifting: two levels down, and the card goes with the finger.
        since = mock.lastSeq()
        slide(to, CGVector(dx: -50, dy: 0))
        expect("PATCH", "/v1/conversations/\(main)/efforts/codex61-sol", since: since) { $0["effort"] as? String == "low" }
        XCTAssertTrue(picker.waitForNonExistence(timeout: 5))
        expect(to, value: "Low")
        XCTAssertEqual(field.value as? String, "@codex61-sol Hi ", "the same cat")
        // Held and slid up: another cat, its level untouched.
        since = mock.lastSeq()
        slide(to, CGVector(dx: 0, dy: -44))
        expect(to, label: "宪宪")
        XCTAssertEqual(field.value as? String, "@opus55 Hi ")
        XCTAssertEqual(to.value as? String, "High")
        XCTAssertFalse(mock.requests(since: since).contains { $0.method == "PATCH" }, "only the cat was picked")
        // Held and let go where it is: nothing is picked, the card stays.
        to.press(forDuration: 0.8)
        wait(picker)
        XCTAssertEqual(field.value as? String, "@opus55 Hi ")

        // All of them are behind the last row, as typing an `@` has them.
        element("recipientAll").tap()
        wait(element("mentionPopup"))
        XCTAssertFalse(picker.exists)
        field.typeText("codex61-sol ")
        expect(to, label: "宪宪, 小太阳")
        expect(to, value: "High, Low")
        to.tap()
        wait(picker)
        sleep(1)
        try shot("16-picker-two-cats")
    }

    /// On New Conversation, the box also lets him pick how hard each cat thinks, keeps the pick
    /// with the draft across relaunch, follows desktop `DraftEffort` when switching cats, and sends `memberEfforts`
    /// on `POST /v1/conversations` so the new thread runs at that level from turn one.
    func testNewConversationPicksEffortKeepsDraftAndSendsIt() throws {
        try launch()
        wait(app.buttons["newConversationButton"])
        app.buttons["newConversationButton"].tap()
        wait(element("newConversationView"))

        let field = element("composerField"), to = element("composerRecipient"), bar = element("composerEffort"), picker = element("recipientPicker")
        wait(to)
        XCTAssertTrue(to.label.contains("宪宪"), to.label)
        expect(to, value: "Max") // the default cat starts at its own level
        sleep(1)
        try shot("17-new-line-empty")

        // Pick High without closing the keyboard, type a draft, then relaunch to verify persistence.
        to.tap()
        wait(bar)
        bar.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
        expect(bar, value: "High")
        XCTAssertTrue(app.keyboards.firstMatch.exists, "picking a level keeps the keyboard up")
        sleep(1)
        try shot("18-new-picker-set")
        field.typeText("Start at high effort")
        XCTAssertTrue(picker.waitForNonExistence(timeout: 5))
        expect(to, label: "宪宪")
        expect(to, value: "High")

        app.terminate()
        app.launch()
        wait(element("star-\(main)"), seconds: 20)
        app.buttons["newConversationButton"].tap()
        wait(element("newConversationView"))
        wait(to)
        XCTAssertTrue(((field.value as? String) ?? "").contains("Start at high effort"))
        expect(to, value: "High")

        // Send: while POST /v1/conversations is in flight, the chosen effort stays High (never flashes back to Max);
        // the request carries memberEfforts, and the opened conversation already shows High.
        mock.call("POST", "dev/create-delay", body: ["ms": 4000])
        var since = mock.lastSeq()
        app.buttons["composerSend"].tap()
        wait(element("composerBusy"), seconds: 4)
        expect(to, value: "High")
        expect("POST", "/v1/conversations", since: since) {
            ($0["memberEfforts"] as? [String: String]) == ["opus55": "high"]
        }
        wait(app.buttons["conversationMore"], seconds: 15)
        field.tap()
        wait(to)
        expect(to, value: "High")
        sleep(1)
        try shot("19-new-landed-effort")

        // Back to a fresh New Conversation: a level for one cat, then the message goes to another. The first one's level
        // is still on its row, where it can be set back to its own; then only the second one's is sent.
        app.navigationBars.buttons.element(boundBy: 0).tap()
        wait(app.buttons["newConversationButton"])
        app.buttons["newConversationButton"].tap()
        wait(element("newConversationView"))
        wait(to)
        to.tap()
        wait(bar)
        bar.coordinate(withNormalizedOffset: CGVector(dx: 0.02, dy: 0.5)).tap()
        expect(bar, value: "Low")
        // Another cat with nothing written yet: it stays open for that cat's level until he writes.
        element("recipientRow-codex61-sol").tap()
        expect(bar, value: "High")
        XCTAssertEqual(field.value as? String, "@codex61-sol ")
        sleep(2) // the host has answered whom it goes to
        XCTAssertTrue(picker.exists, "it stays for the level")
        field.typeText("Switch cat")
        XCTAssertTrue(picker.waitForNonExistence(timeout: 5))
        expect(to, label: "小太阳")
        expect(to, value: "High")

        to.tap()
        let first = element("recipientRow-opus55")
        wait(first)
        first.tap()
        expect(bar, value: "Low")
        bar.coordinate(withNormalizedOffset: CGVector(dx: 0.98, dy: 0.5)).tap()
        expect(bar, value: "Max")
        element("recipientRow-codex61-sol").tap()
        expect(bar, value: "High")
        bar.coordinate(withNormalizedOffset: CGVector(dx: 0.98, dy: 0.5)).tap()
        expect(bar, value: "XHigh")
        XCTAssertEqual(field.value as? String, "@codex61-sol Switch cat")
        // The picked cat once more closes it.
        element("recipientRow-codex61-sol").tap()
        XCTAssertTrue(picker.waitForNonExistence(timeout: 5))
        expect(to, value: "XHigh")

        since = mock.lastSeq()
        app.buttons["composerSend"].tap()
        expect("POST", "/v1/conversations", since: since) {
            ($0["memberEfforts"] as? [String: String]) == ["codex61-sol": "xhigh"]
        }
        wait(app.buttons["conversationMore"], seconds: 15)
    }

    func testTextAndBackgroundAreSetWithTheConversationInSight() throws {
        try launch()
        open(main)
        openLook()
        XCTAssertLessThan(element("lookPanel").frame.height, app.frame.height * 0.55, "the conversation stays in sight")
        XCTAssertTrue(element("conversationHeader").isHittable, "and is not under a dimmed screen")
        try shot("4-look")
        // The newest words: on the smallest phone the older ones are out of sight, and unmeasured.
        let words = app.textViews.matching(NSPredicate(format: "value CONTAINS %@", "点下面卡片可以直接全屏")).firstMatch
        wait(words)
        let before = words.frame.height
        element("textSizeSlider").adjust(toNormalizedSliderPosition: 0.8)
        sleep(2)
        XCTAssertGreaterThan(words.frame.height, before, "the words behind it grew")
        try shot("5-look-larger")
        element("textSizeSlider").adjust(toNormalizedSliderPosition: 0)
        // What he opens in the conversation behind takes the panel's place: a cat's card, his inbox, the stickers.
        sleep(1)
        let name = app.descendants(matching: .any).matching(NSPredicate(format: "identifier BEGINSWITH 'namePlate-'")).allElementsBoundByIndex.first { $0.isHittable }
        try XCTUnwrap(name, "a cat's name in sight").tap()
        wait(element("catCardEffort"))
        XCTAssertFalse(element("lookPanel").exists)
        app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.12)).tap()
        XCTAssertTrue(element("catCardEffort").waitForNonExistence(timeout: 6))
        openLook()
        app.buttons["openTodoButton"].firstMatch.tap()
        wait(app.buttons["todoCloseButton"])
        XCTAssertFalse(element("lookPanel").exists)
        app.buttons["todoCloseButton"].tap()
        XCTAssertTrue(app.buttons["todoCloseButton"].waitForNonExistence(timeout: 6))
        openLook()
        let sticker = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'stickMessage-'")).allElementsBoundByIndex.first { $0.isHittable }
        try XCTUnwrap(sticker, "a reply's sticker button in sight").tap()
        wait(app.buttons["reactionMore"])
        XCTAssertFalse(element("lookPanel").exists)
        app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.12)).tap()
        XCTAssertTrue(app.buttons["reactionMore"].waitForNonExistence(timeout: 6))
        openLook()
        // Back is the page it came from, and All settings is one step further in there.
        app.buttons["lookBack"].tap()
        wait(element("conversationPage"))
        let all = app.buttons["conversationAllSettings"]
        for _ in 0..<4 where !all.isHittable { app.swipeUp(velocity: .slow) }
        all.tap()
        wait(app.buttons["macRepair"])
        try shot("6-all-settings")
        app.buttons.matching(identifier: "BackButton").allElementsBoundByIndex.last { $0.isHittable }?.tap()
        wait(app.buttons["conversationAllSettings"])
        app.buttons["conversationPageDone"].tap()
        XCTAssertTrue(element("conversationPage").waitForNonExistence(timeout: 6))
    }

    func testFromThePageAndThePlanetToWorks() throws {
        try launch()
        open(main)
        wait(app.buttons["familyButton"])
        app.buttons["familyButton"].tap()
        wait(element("familyHeading"))
        sleep(1)
        try shot("7-family")
        app.buttons["familyWorks"].tap()
        wait(app.buttons["worksDone"])
        XCTAssertFalse(element("familyMap").exists, "one takes the other's place")
        try shot("8-works")
        app.buttons["worksDone"].tap()
        app.buttons["conversationMore"].tap()
        wait(app.buttons["pageFamily"])
        app.buttons["pageFamily"].tap()
        wait(element("familyMap"))
    }

    /// What he opens from a panel, or behind the low one, opens once and with the panel gone: a picture full screen, and a
    /// thread of the family tapped twice.
    func testWhatHeOpensPastAPanelOpensOnce() throws {
        try launch()
        mock.call("POST", "dev/gallery", body: ["conversationId": "thread_demo_cards"])
        // Words under the pictures, so that they stand above the low panel.
        _ = try says((1...8).map { "Line \($0)." }.joined(separator: "\n\n"))
        open("thread_demo_cards")
        let picture = app.buttons["第一张"].firstMatch
        wait(picture)
        openLook()
        XCTAssertTrue(picture.isHittable, "the pictures stand above the panel")
        picture.tap()
        wait(element("pictureViewer"))
        XCTAssertFalse(element("lookPanel").exists)
        app.buttons["closePicture"].tap()
        XCTAssertTrue(element("pictureViewer").waitForNonExistence(timeout: 6))
        app.navigationBars.buttons.element(boundBy: 0).tap()
        wait(element("star-\(main)"))

        open(main)
        wait(app.buttons["familyButton"])
        app.buttons["familyButton"].tap()
        wait(element("familyMap"))
        sleep(1)
        let row = app.descendants(matching: .any).matching(NSPredicate(format: "identifier BEGINSWITH 'row-'")).allElementsBoundByIndex.first { $0.isHittable }
        try XCTUnwrap(row, "a thread in the family").doubleTap()
        XCTAssertTrue(element("familyMap").waitForNonExistence(timeout: 6))
        sleep(2)
        XCTAssertFalse(element("conversationHeader").label.contains("家里的大事"), "the thread he tapped is open")
        app.navigationBars.buttons.element(boundBy: 0).tap()
        sleep(1)
        XCTAssertTrue(element("conversationHeader").label.contains("家里的大事"), "one step back is where he was: \(element("conversationHeader").label)")
    }

    /// Two of one cat's replies in a row: a name above the first, the icons under the last. A tap on the words of the
    /// first brings its own, and takes them away.
    func testOneRowOfIconsForACatsRepliesInARow() throws {
        try launch()
        let first = try says("First half of the answer."), last = try says("Second half of the answer.")
        open("thread_demo_cards")
        wait(words("Second half of the answer."))
        XCTAssertTrue(app.buttons["copyMessage-\(last)"].waitForExistence(timeout: 6))
        XCTAssertFalse(app.buttons["copyMessage-\(first)"].exists)
        XCTAssertFalse(element("authorLine-\(last)").exists, "the same cat goes on")
        try shot("9-icons-once")
        words("First half of the answer.").tap()
        XCTAssertTrue(app.buttons["copyMessage-\(first)"].waitForExistence(timeout: 6))
        try shot("10-icons-by-a-tap")
        words("First half of the answer.").tap()
        XCTAssertTrue(app.buttons["copyMessage-\(first)"].waitForNonExistence(timeout: 6))
    }

    func testTheCatCardSetsItsEffortToo() throws {
        try launch()
        let id = try says("Ready.")
        open("thread_demo_cards")
        wait(words("Ready."))
        // Its name stands above the first of its replies in a row.
        let own = element("authorLine-\(id)")
        let name = own.exists ? own : app.descendants(matching: .any).matching(NSPredicate(format: "identifier BEGINSWITH 'authorLine-'")).allElementsBoundByIndex.last ?? own
        wait(name)
        name.tap()
        wait(element("catCardEffort"))
        sleep(1)
        try shot("11-cat-card")
    }

    // MARK: Helpers

    private func launch() throws {
        continueAfterFailure = false
        guard let link = env["CATCAFE_PAIR_LINK"], !link.isEmpty else { throw XCTSkip("Requires the local DevMock") }
        mock = try XCTUnwrap(MockGateway(link: link))
        app.launchArguments = ["-AppleLanguages", "(zh-Hans,en)", "-AppleLocale", "zh_CN"]
        app.launchEnvironment["CATCAFE_UI_LANGUAGE"] = "en"
        app.launch()
        if element("pairLinkField").waitForExistence(timeout: 4) {
            app.open(try XCTUnwrap(URL(string: link)))
            if app.buttons["pairConnect"].waitForExistence(timeout: 5) { app.buttons["pairConnect"].tap() }
        }
        wait(element("star-\(main)"), seconds: 20)
    }

    private func open(_ id: String) {
        element("star-\(id)").tap()
        wait(element("composerField"))
        sleep(1)
    }

    private func openLook() {
        app.buttons["conversationMore"].tap()
        wait(element("pageLook"))
        element("pageLook").tap()
        wait(element("lookPanel"))
        sleep(1)
    }

    private func says(_ text: String) throws -> String {
        let answer = try XCTUnwrap(mock.call("POST", "dev/says", body: ["conversationId": "thread_demo_cards", "text": text]) as? [String: String])
        return try XCTUnwrap(answer["message"])
    }

    private func words(_ part: String) -> XCUIElement {
        app.textViews.matching(NSPredicate(format: "value CONTAINS %@", part)).firstMatch
    }

    private func expect(_ method: String, _ path: String, since: Int, file: StaticString = #filePath, line: UInt = #line,
                        _ body: ([String: Any]) -> Bool) {
        for _ in 0..<20 {
            if mock.requests(since: since).contains(where: { $0.method == method && $0.path == path && body($0.body ?? [:]) }) { return }
            usleep(250_000)
        }
        XCTFail("no \(method) \(path)", file: file, line: line)
    }

    private func expect(_ element: XCUIElement, label: String? = nil, value: String? = nil, file: StaticString = #filePath, line: UInt = #line) {
        let said = label.map { NSPredicate(format: "label CONTAINS %@", $0) } ?? NSPredicate(format: "value == %@", value ?? "")
        let done = XCTWaiter.wait(for: [expectation(for: said, evaluatedWith: element)], timeout: 15)
        XCTAssertEqual(done, .completed, "\(element.label) / \(element.value ?? "")", file: file, line: line)
    }

    /// One finger: held, moved without lifting, let go where it stands.
    private func slide(_ e: XCUIElement, _ by: CGVector) {
        let from = e.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
        from.press(forDuration: 0.6, thenDragTo: from.withOffset(by), withVelocity: .slow, thenHoldForDuration: 0.3)
    }

    private func element(_ id: String) -> XCUIElement { app.descendants(matching: .any).matching(identifier: id).firstMatch }

    private func wait(_ e: XCUIElement, seconds: TimeInterval = 12, file: StaticString = #filePath, line: UInt = #line) {
        XCTAssertTrue(e.waitForExistence(timeout: seconds), "Expected \(e)", file: file, line: line)
    }

    private func shot(_ label: String) throws {
        guard let directory = env["CATCAFE_SCREENSHOT_DIR"] else { return }
        try XCUIScreen.main.screenshot().pngRepresentation.write(to: URL(fileURLWithPath: directory).appendingPathComponent("page-\(label).png"))
    }
}

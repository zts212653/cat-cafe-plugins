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
    /// that cat thinks, each changed where he writes. Before he writes, the box is one line.
    func testWhereHeWritesHePicksTheCatAndHowHardItThinks() throws {
        try launch()
        open(main)
        let field = element("composerField"), to = element("composerRecipient"), effort = element("composerEffort")
        let plus = app.buttons["composerPlus"]
        wait(plus)
        XCTAssertFalse(to.exists, "one line before he writes")
        XCTAssertGreaterThan(plus.frame.maxY, field.frame.minY, "`+` beside the field")
        XCTAssertLessThan(plus.frame.minY, field.frame.maxY, "`+` beside the field")
        let narrow = field.frame.width
        field.tap()
        wait(to)
        wait(effort)
        sleep(1)
        XCTAssertGreaterThan(field.frame.width, narrow + 100, "the words have the whole width")
        for (part, name) in [(plus, "+"), (to, "the cat"), (effort, "its level")] {
            XCTAssertGreaterThan(part.frame.midY, field.frame.maxY, "\(name) stands under the words")
        }
        XCTAssertLessThan(effort.frame.maxX, element("composerEmotes").frame.minX, "nothing runs into the buttons")
        XCTAssertTrue(to.label.contains("宪宪"), to.label)
        XCTAssertEqual(effort.value as? String, "Max", "its own level")
        try shot("12-line-empty")
        effort.tap()
        wait(app.buttons["High"])
        sleep(1)
        try shot("13-line-levels")
        var since = mock.lastSeq()
        app.buttons["High"].tap()
        expect("PATCH", "/v1/conversations/\(main)/efforts/opus55", since: since) { $0["effort"] as? String == "high" }
        expect(effort, value: "High")
        XCTAssertTrue(app.keyboards.firstMatch.exists, "the keyboard stays")
        field.typeText("Hi ")
        expect(to, label: "宪宪")
        XCTAssertEqual(effort.value as? String, "High")
        try shot("14-line-set-here")

        // The name opens the cats to choose from; the one he picks is whom it goes to.
        to.tap()
        wait(element("mentionPopup"))
        XCTAssertEqual(field.value as? String, "Hi @")
        try shot("15-line-cats")
        field.typeText("codex61-sol ")
        expect(to, label: "小太阳")
        expect(effort, value: "High") // the mock has it set, under its own XHigh
        // Two cats: both levels in sight, each with its own list.
        field.typeText("@opus55 ")
        expect(to, label: "小太阳, 宪宪")
        expect(effort, value: "High, High")
        effort.tap()
        sleep(2)
        try shot("16-line-two-cats")
        let second = app.buttons.matching(NSPredicate(format: "label BEGINSWITH '宪宪'")).allElementsBoundByIndex.last { $0.isHittable && $0.identifier.isEmpty }
        try XCTUnwrap(second, "the second cat's list").tap()
        since = mock.lastSeq()
        let own = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Max'")).firstMatch
        wait(own)
        own.tap()
        expect("PATCH", "/v1/conversations/\(main)/efforts/opus55", since: since) { $0["effort"] is NSNull }
        expect(effort, value: "High, Max")
    }

    /// On New Conversation, the box also lets him pick how hard each cat thinks, keeps the pick
    /// with the draft across relaunch, follows desktop `DraftEffort` when switching cats, and sends `memberEfforts`
    /// on `POST /v1/conversations` so the new thread runs at that level from turn one.
    func testNewConversationPicksEffortKeepsDraftAndSendsIt() throws {
        try launch()
        wait(app.buttons["newConversationButton"])
        app.buttons["newConversationButton"].tap()
        wait(element("newConversationView"))

        let field = element("composerField"), to = element("composerRecipient"), effort = element("composerEffort")
        wait(to)
        wait(effort)
        XCTAssertTrue(to.label.contains("宪宪"), to.label)
        XCTAssertEqual(effort.value as? String, "Max", "default cat starts at its own level")
        sleep(1)
        try shot("17-new-line-empty")

        // Pick High without closing the keyboard, type a draft, then relaunch to verify persistence.
        effort.tap()
        wait(app.buttons["High"])
        app.buttons["High"].tap()
        expect(effort, value: "High")
        XCTAssertTrue(app.keyboards.firstMatch.exists, "picking a level keeps the keyboard up")
        sleep(1)
        try shot("18-new-line-set")
        field.typeText("Start at high effort")
        expect(to, label: "宪宪")

        app.terminate()
        app.launch()
        wait(element("star-\(main)"), seconds: 20)
        app.buttons["newConversationButton"].tap()
        wait(element("newConversationView"))
        wait(effort)
        XCTAssertTrue(((field.value as? String) ?? "").contains("Start at high effort"))
        expect(effort, value: "High")

        // Send: while POST /v1/conversations is in flight, the chosen effort stays High (never flashes back to Max);
        // the request carries memberEfforts, and the opened conversation already shows High.
        mock.call("POST", "dev/create-delay", body: ["ms": 4000])
        var since = mock.lastSeq()
        app.buttons["composerSend"].tap()
        wait(element("composerBusy"), seconds: 4)
        expect(effort, value: "High")
        expect("POST", "/v1/conversations", since: since) {
            ($0["memberEfforts"] as? [String: String]) == ["opus55": "high"]
        }
        wait(app.buttons["conversationMore"], seconds: 15)
        field.tap()
        wait(effort)
        expect(effort, value: "High")
        sleep(1)
        try shot("19-new-landed-effort")

        // Back to a fresh New Conversation: pick a level on opus55, switch to @codex61-sol, verify DraftEffort
        // keeps opus55 in the menu so it can be reset to Default, pick XHigh for codex61-sol, and send.
        app.navigationBars.buttons.element(boundBy: 0).tap()
        wait(app.buttons["newConversationButton"])
        app.buttons["newConversationButton"].tap()
        wait(element("newConversationView"))
        wait(effort)
        effort.tap()
        wait(app.buttons["Low"])
        app.buttons["Low"].tap()
        expect(effort, value: "Low")

        to.tap()
        wait(element("mentionPopup"))
        field.typeText("codex61-sol Switch cat")
        expect(to, label: "小太阳")
        expect(effort, value: "High")

        // Open menu: both current recipient (小太阳) and previously overridden cat (宪宪) are listed.
        effort.tap()
        let priorMenu = app.buttons.matching(NSPredicate(format: "label BEGINSWITH '宪宪'")).firstMatch
        wait(priorMenu)
        let priorCat = app.buttons.matching(NSPredicate(format: "label BEGINSWITH '宪宪'")).allElementsBoundByIndex.last { $0.isHittable && $0.identifier.isEmpty }
        try XCTUnwrap(priorCat, "draft override for earlier cat stays visible in menu").tap()
        let own = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Max'")).firstMatch
        wait(own)
        own.tap()
        XCTAssertTrue(own.waitForNonExistence(timeout: 5))

        // Now only 小太阳 remains in the menu; pick XHigh and send.
        effort.tap()
        wait(app.buttons["XHigh"])
        app.buttons["XHigh"].tap()
        expect(effort, value: "XHigh")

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

    private func element(_ id: String) -> XCUIElement { app.descendants(matching: .any).matching(identifier: id).firstMatch }

    private func wait(_ e: XCUIElement, seconds: TimeInterval = 12, file: StaticString = #filePath, line: UInt = #line) {
        XCTAssertTrue(e.waitForExistence(timeout: seconds), "Expected \(e)", file: file, line: line)
    }

    private func shot(_ label: String) throws {
        guard let directory = env["CATCAFE_SCREENSHOT_DIR"] else { return }
        try XCUIScreen.main.screenshot().pngRepresentation.write(to: URL(fileURLWithPath: directory).appendingPathComponent("page-\(label).png"))
    }
}

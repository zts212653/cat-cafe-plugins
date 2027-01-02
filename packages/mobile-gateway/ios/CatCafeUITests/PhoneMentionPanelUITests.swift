import XCTest

/// The `@` panel in a conversation against DevMock, as he uses it: type `@` (本对话 on top, the families, 快捷), type two
/// letters to filter, long-press for the introduction, insert, send. Start the mock with `MOCK_MENTION_CATALOG` (a local
/// `{cats, catOrder, targets, main}` taken from the host) to shoot the panel on the desktop's own data;
/// `CATCAFE_MENTION_QUERY` sets the two letters (default `ng`, 奶盖 in the mock).
final class PhoneMentionPanelUITests: XCTestCase {
    private var app: XCUIApplication!
    private var mock: MockGateway!

    func testMentionPanelBrowseFilterIntroInsertAndSend() throws {
        let env = ProcessInfo.processInfo.environment
        try launchPaired()

        let mainRow = element("star-thread_demo_main")
        must(mainRow, 20)
        mainRow.tap()
        let field = element("composerField")
        must(field, 10)
        sleep(2)

        // Browse: the families, each with its color bar, and the cats who wrote here on top.
        field.tap()
        XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 5), "the keyboard is up before the composer is measured")
        emptyComposer(field)
        sleep(1)
        let composerWithoutPanel = composerBottom()
        field.typeText("@")
        must(element("mentionPopup"), 5)
        must(matching("mentionFamily-").firstMatch, 5)
        XCTAssertTrue(app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'mentionOption-'")).count > 0)
        sleep(1)
        expectComposerStays(at: composerWithoutPanel)
        shot("mention-01-browse")

        // Two letters filter into the desktop's ranked list.
        let query = env["CATCAFE_MENTION_QUERY"].flatMap { $0.isEmpty ? nil : $0 } ?? "ng"
        field.typeText(query)
        let first = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'mentionOption-'")).firstMatch
        must(first, 5)
        XCTAssertFalse(matching("mentionFamily-").firstMatch.exists, "a filter shows the list, not the families")
        let handle = String(first.identifier.dropFirst("mentionOption-".count))
        sleep(1)
        shot("mention-02-filter-\(query)")

        // A long press shows the introduction; its 插入 inserts the handle in place of `@<query>`.
        first.press(forDuration: 1.2)
        let insert = app.buttons.matching(NSPredicate(format: "label BEGINSWITH '插入'")).firstMatch
        must(insert, 5)
        sleep(1)
        shot("mention-03-intro")
        insert.tap()
        XCTAssertTrue(waitForDisappearance(element("mentionPopup"), timeout: 5))
        let text = field.value as? String ?? ""
        XCTAssertEqual(text, "\(handle) ", "the handle replaces @\(query)")

        field.typeText("看一下这个")
        // Send waits while the host's routing preview for the new words is out (the button is disabled meanwhile).
        let send = app.buttons["composerSend"]
        XCTAssertEqual(XCTWaiter.wait(for: [expectation(for: NSPredicate(format: "isEnabled == true"), evaluatedWith: send)],
                                      timeout: 10), .completed, "send becomes available once the routing preview is back")
        let seq = mock.lastSeq()
        send.tap()
        var sent: MockGateway.Request?
        for _ in 0..<16 where sent == nil {
            sent = mock.requests(since: seq).first { $0.method == "POST" && $0.path.hasSuffix("/messages") }
            if sent == nil { usleep(500_000) }
        }
        XCTAssertEqual(sent?.body?["text"] as? String, "\(handle) 看一下这个")
        shot("mention-04-sent")
    }

    /// A six-line draft on New Conversation (as tall as the field grows), then `@`: the panel covers the greeting and
    /// still shows a row, and the composer stays where it was. Keeping the greeting in sight left the panel almost
    /// nothing here. Pictures would make the composer taller still; DevMock cannot attach one from a UI test.
    func testMentionPanelOverASixLineDraftOnNewConversation() throws {
        try launchPaired()
        // On the home page, or on the conversation the previous test left open: both carry the button.
        let newButton = app.buttons["newConversationButton"].firstMatch
        must(newButton, 20)
        newButton.tap()
        must(element("newConversationView"), 10)
        let field = element("composerField")
        must(field, 5)
        // The draft is kept on disk; leave New Conversation empty for the tests after this one, pass or fail.
        let draft = String(repeating: "请帮我看一下这个排版对不对，", count: 9) + " "
        // No tap: when the panel pushed the field under the keyboard, a tap lands on a key. It still has the focus.
        addTeardownBlock { [self] in
            let field = element("composerField")
            guard field.exists, app.keyboards.firstMatch.exists else { return }
            field.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: draft.count + 4))
        }

        field.tap()
        XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 5), "the keyboard is up before the composer is measured")
        field.typeText(draft)
        sleep(1)
        let composerWithoutPanel = composerBottom()
        field.typeText("@")
        must(element("mentionPopup"), 5)
        sleep(1)
        expectComposerStays(at: composerWithoutPanel)
        let panel = element("mentionPopup").frame.height
        print("panel over a six-line draft — \(panel) high")
        XCTAssertGreaterThanOrEqual(panel, 88, "the panel shows at least a row over a six-line draft")
        shot("mention-05-six-line-draft")

        // Searching adds the header above the results; it shares the same height.
        field.typeText("ng")
        must(app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'mentionOption-'")).firstMatch, 5)
        sleep(1)
        expectComposerStays(at: composerWithoutPanel)
        shot("mention-05b-six-line-draft-search")
    }

    /// The panel never grows past what it is given, the search header included. `CATCAFE_TEST_PANEL_ROOM` squeezes it
    /// on a simulator that has room to spare: at 120 the header stays over the results, at 60 it gives way to them, at
    /// 12 there is less than a row, so no panel at all. The composer keeps its place every time.
    func testMentionSearchStaysWithinASqueezedPanel() throws {
        for room in [120, 60, 12] {
            try checkSqueezedSearch(room: CGFloat(room))
        }
    }

    private func checkSqueezedSearch(room: CGFloat) throws {
        try launchPaired(environment: ["CATCAFE_TEST_PANEL_ROOM": "\(Int(room))"])
        let mainRow = element("star-thread_demo_main")
        must(mainRow, 20)
        mainRow.tap()
        let field = element("composerField")
        must(field, 10)
        sleep(2)
        field.tap()
        XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 5), "the keyboard is up before the composer is measured")
        // The composer's words stay on the phone and outlast a relaunch: an earlier case or round may have left `@` in it.
        emptyComposer(field)
        sleep(1)
        let composerWithoutPanel = composerBottom()
        field.typeText("@ng")
        sleep(1)
        expectComposerStays(at: composerWithoutPanel)
        let panel = element("mentionPopup")
        if room < 44 {
            XCTAssertFalse(panel.exists, "no panel when \(room) is less than a row")
        } else {
            must(panel, 5)
            print("squeezed search — \(panel.frame.height) high in \(room)")
            XCTAssertLessThanOrEqual(panel.frame.height, room + 1, "the panel stays within \(room), search header included")
            XCTAssertEqual(element("mentionSearchHeader").exists, room >= 120, "the search header shows at 120, not at 60")
            let option = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'mentionOption-'")).firstMatch
            must(option, 5)
            XCTAssertTrue(option.isHittable, "a result row is in sight at \(room)")
        }
        shot("mention-06-squeezed-\(Int(room))")
    }

    /// Launches the app paired with DevMock (the pairing is kept between launches).
    private func launchPaired(environment: [String: String] = [:]) throws {
        let link = ProcessInfo.processInfo.environment["CATCAFE_PAIR_LINK"] ?? ""
        guard !link.isEmpty else {
            throw XCTSkip("Start DevMock/mock_gateway.py and pass TEST_RUNNER_CATCAFE_PAIR_LINK.")
        }
        continueAfterFailure = false
        mock = try XCTUnwrap(MockGateway(link: link))
        app = XCUIApplication()
        app.launchEnvironment = environment.merging(["CATCAFE_UI_LANGUAGE": "zh"]) { given, _ in given } // its words are asserted in Chinese
        app.launch()
        if element("pairLinkField").waitForExistence(timeout: 5) {
            let field = element("pairLinkField")
            field.tap()
            field.typeText(link)
            app.buttons["pairConnect"].tap()
        }
    }

    /// Where the composer's field ends right now.
    private func composerBottom() -> CGFloat { element("composerField").frame.maxY }

    /// Opening the `@` panel must not push the composer down: a tall panel used to push the field under the keyboard.
    /// Measured against where the field sat with the keyboard up and no panel, because the keyboard's own frame, as UI
    /// tests see it, did not show the overlap.
    private func expectComposerStays(at before: CGFloat, file: StaticString = #filePath, line: UInt = #line) {
        let after = composerBottom()
        print("composer check — field ends at \(before) without the panel, \(after) with it; keyboard \(app.keyboards.firstMatch.frame)")
        XCTAssertLessThanOrEqual(after, before + 1, "the composer ends at \(after) with the panel open, \(before) without", file: file, line: line)
    }

    private func element(_ id: String) -> XCUIElement {
        app.descendants(matching: .any)[id]
    }

    private func matching(_ prefix: String) -> XCUIElementQuery {
        app.descendants(matching: .any).matching(NSPredicate(format: "identifier BEGINSWITH %@", prefix))
    }

    private func must(_ element: XCUIElement, _ timeout: TimeInterval, file: StaticString = #filePath, line: UInt = #line) {
        if !element.waitForExistence(timeout: timeout) {
            shot("fail-missing-\(element.identifier)")
            XCTFail("Missing \(element)", file: file, line: line)
        }
    }

    private func waitForDisappearance(_ element: XCUIElement, timeout: TimeInterval) -> Bool {
        let pred = NSPredicate(format: "exists == false")
        return XCTWaiter.wait(for: [expectation(for: pred, evaluatedWith: element)], timeout: timeout) == .completed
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

extension XCTestCase {
    /// The composer's words are this phone's and outlast a relaunch, so an earlier case may have left some: with the
    /// field focused, they are deleted from the end until only the placeholder is left.
    func emptyComposer(_ field: XCUIElement, file: StaticString = #filePath, line: UInt = #line) {
        for _ in 0..<3 {
            let words = field.value as? String ?? ""
            if words.isEmpty || words == field.placeholderValue { return }
            field.coordinate(withNormalizedOffset: CGVector(dx: 0.97, dy: 0.9)).tap()
            field.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: words.count + 1))
        }
        XCTFail("the composer still holds \(field.value ?? "")", file: file, line: line)
    }
}

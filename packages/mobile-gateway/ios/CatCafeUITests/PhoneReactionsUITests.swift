import XCTest

/// Stickers on a cat's reply, as the desktop sticks them: the fourth icon under the reply opens six quick ones and a
/// "+" for the household cats and the cat faces; one tap sticks it through the Mac and puts the picker away, and a tap
/// on the stuck one peels it. What the desktop sticks or peels follows live, a desktop sticker drawn as its picture;
/// a sticker the Mac did not take is never left looking stuck, and a reply still being written takes none. (The order
/// of answers, events and pages is ReactionLedgerTests.)
final class PhoneReactionsUITests: XCTestCase {
    private let app = XCUIApplication()
    private var mock: MockGateway!
    private var env: [String: String] { ProcessInfo.processInfo.environment }
    /// Its own conversation: other suites read `thread_demo_main` and find their messages by where they sit.
    private static let conversation = "thread_demo_reading"

    func testAHeartIsStuckAndPeeled() throws {
        try launch()
        let id = try plant("Stick a heart on this one.")
        open(Self.conversation)

        let button = app.buttons["stickMessage-\(id)"]
        wait(button)
        XCTAssertEqual(button.label, "Add sticker")
        button.tap()
        let heart = app.buttons["reactionQuick-❤️"]
        wait(heart)
        for emoji in ["👍", "😹", "👀", "🎉", "🐾"] {
            XCTAssertTrue(app.buttons["reactionQuick-\(emoji)"].exists, "\(emoji) is in the quick row")
        }
        XCTAssertEqual(app.buttons["reactionMore"].label, "More stickers")
        try shot("reactions-quick")

        var before = mock.lastSeq()
        heart.tap()
        waitGone(element("reactionPicker"), "picking one puts the picker away")
        let stuck = element("reaction-\(id)-❤️")
        wait(stuck)
        var asked = try toggle(since: before, on: id)
        XCTAssertEqual(asked["key"] as? String, "❤️")
        XCTAssertEqual(asked["active"] as? Bool, true, "a stick says so, so a resend cannot peel it")
        XCTAssertEqual(stuck.label, "❤️, tap to remove")

        before = mock.lastSeq()
        stuck.tap()
        waitGone(stuck, "a tap on the stuck one peels it")
        asked = try toggle(since: before, on: id)
        XCTAssertEqual(asked["active"] as? Bool, false)
        XCTAssertFalse(element("reactions-\(id)").exists, "no stickers, no strip")
    }

    /// The "+" shows the household cats (the composer's cells) and the cat faces. What the desktop sticks shows without
    /// a refresh, a desktop sticker as its picture and never its code, and what the desktop peels goes.
    func testMoreStickersAndTheDesktopsStickersFollowLive() throws {
        try launch()
        let id = try plant("Home cats and the desktop's stickers.")
        open(Self.conversation)

        app.buttons["stickMessage-\(id)"].tap()
        let more = app.buttons["reactionMore"]
        wait(more)
        more.tap()
        let facepalm = app.buttons["reactionEmote-facepalm"]
        wait(facepalm)
        XCTAssertFalse(app.buttons["reactionEmote-iced-coffee"].exists, "the hidden one is not offered")
        XCTAssertEqual(more.label, "Fewer stickers")
        Thread.sleep(forTimeInterval: 2) // the pictures arrive from the gateway: the shot shows them, not blanks
        try shot("reactions-expanded")
        facepalm.tap()
        waitGone(element("reactionPicker"), "picking one puts the picker away")
        let emote = element("reaction-\(id)-emote:facepalm")
        wait(emote)

        // The cat faces come after the household's cats, as on the desktop: further down the panel.
        app.buttons["stickMessage-\(id)"].tap()
        wait(more)
        more.tap()
        let face = app.buttons["reactionCat-😺"]
        let panel = element("reactionMorePanel")
        wait(panel)
        // Dragged from the app's corner: one of the popover's wrappers reports no size, so a swipe on the panel itself
        // finds no visible frame (it is on screen: the buttons in it take taps).
        let origin = app.coordinate(withNormalizedOffset: .zero)
        for _ in 0..<8 where !face.isHittable {
            let frame = panel.frame
            origin.withOffset(CGVector(dx: frame.midX, dy: frame.maxY - 24))
                .press(forDuration: 0.05, thenDragTo: origin.withOffset(CGVector(dx: frame.midX, dy: frame.minY + 24)))
        }
        face.tap()
        waitGone(element("reactionPicker"), "picking one puts the picker away")
        wait(element("reaction-\(id)-😺"))

        desktop(id, "❤️")
        desktop(id, "sticker:opus55-action")
        let sticker = element("reaction-\(id)-sticker:opus55-action")
        wait(sticker)
        wait(element("reaction-\(id)-❤️"))
        XCTAssertEqual(sticker.label, "Sticker, tap to remove")
        let code = app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", "opus55-action"))
        XCTAssertEqual(code.count, 0, "a desktop sticker is drawn, never shown as its code")
        Thread.sleep(forTimeInterval: 2) // the sticker's picture arrives from the gateway
        try shot("reactions-stuck")

        desktop(id, "sticker:opus55-action", active: false)
        waitGone(sticker, "what the desktop peels goes without a refresh")
        XCTAssertTrue(emote.exists, "the others stay")
    }

    /// With the Mac's tunnel down a tap cannot stick: the sticker does not stay, and a notice says it was not stuck.
    func testAStickerTheMacDidNotTakeDoesNotLookStuck() throws {
        try launch()
        let id = try plant("Stick this while the Mac is away.")
        open(Self.conversation)
        let button = app.buttons["stickMessage-\(id)"]
        wait(button)
        mock.call("POST", "dev/no-mac", body: ["seconds": 6])
        button.tap()
        let thumbs = app.buttons["reactionQuick-👍"]
        wait(thumbs)
        thumbs.tap()
        let notice = app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", "Not stuck")).firstMatch
        wait(notice, seconds: 20)
        XCTAssertFalse(element("reaction-\(id)-👍").exists, "what the Mac did not take is not shown stuck")
        try shot("reactions-not-stuck")

        // Back online, the same tap sticks it.
        Thread.sleep(forTimeInterval: 7)
        let before = mock.lastSeq()
        for _ in 0..<10 where !button.isHittable { Thread.sleep(forTimeInterval: 1) }
        button.tap()
        wait(thumbs)
        thumbs.tap()
        wait(element("reaction-\(id)-👍"), seconds: 15)
        XCTAssertEqual(try toggle(since: before, on: id)["active"] as? Bool, true)
    }

    /// A reply the host is still writing, opened halfway, takes no sticker; the finished message, taking its place,
    /// has the button.
    func testAReplyStillBeingWrittenGetsItsButtonWhenItIsDone() throws {
        try launch()
        let id = try plant("Still writing this one.", unfinished: true)
        open(Self.conversation)
        wait(app.buttons["copyMessage-\(id)"])
        XCTAssertFalse(app.buttons["stickMessage-\(id)"].exists, "nothing is stuck on a reply still being written")
        mock.call("POST", "dev/finish-message", body: ["conversationId": Self.conversation, "messageId": id])
        wait(app.buttons["stickMessage-\(id)"])
    }

    // MARK: Helpers

    /// A cat's reply arriving live in the conversation (or, `unfinished`, one still being written); its id.
    private func plant(_ text: String, unfinished: Bool = false) throws -> String {
        var body: [String: Any] = ["conversationId": Self.conversation, "text": text]
        if unfinished { body["unfinished"] = true }
        let planted = mock.call("POST", "dev/new-message", body: body) as? [String: String]
        return try XCTUnwrap(planted?["id"])
    }

    /// Sticks (or peels) `key` as the desktop does, which reaches the phone only as the Mac's event.
    private func desktop(_ id: String, _ key: String, active: Bool = true) {
        mock.call("POST", "dev/reactions", body: ["conversationId": Self.conversation, "messageId": id, "key": key, "active": active])
    }

    /// The body of the phone's toggle on `id` after `since`.
    private func toggle(since: Int, on id: String) throws -> [String: Any] {
        let path = "v1/conversations/\(Self.conversation)/messages/\(id)/reactions"
        var body: [String: Any]?
        for _ in 0..<20 where body == nil {
            body = mock.requests(since: since).last { $0.method == "POST" && $0.path.hasSuffix(path) }?.body
            if body == nil { Thread.sleep(forTimeInterval: 0.5) }
        }
        return try XCTUnwrap(body, "the phone asked the Mac at \(path)")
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
        wait(element("star-thread_demo_main"), seconds: 20)
    }

    /// Opens a conversation from its star on home.
    private func open(_ id: String) {
        let star = element("star-\(id)")
        wait(star)
        for _ in 0..<6 where !star.isHittable { app.swipeUp() }
        star.tap()
        wait(element("composerField"))
    }

    private func element(_ id: String) -> XCUIElement {
        app.descendants(matching: .any).matching(identifier: id).firstMatch
    }

    private func wait(_ e: XCUIElement, seconds: TimeInterval = 12, file: StaticString = #filePath, line: UInt = #line) {
        XCTAssertTrue(e.waitForExistence(timeout: seconds), "Expected \(e)", file: file, line: line)
    }

    private func waitGone(_ element: XCUIElement, _ message: String, file: StaticString = #filePath, line: UInt = #line) {
        let gone = expectation(for: NSPredicate(format: "exists == false"), evaluatedWith: element)
        XCTAssertEqual(XCTWaiter().wait(for: [gone], timeout: 8), .completed, message, file: file, line: line)
    }

    private func shot(_ label: String) throws {
        guard let directory = env["CATCAFE_SCREENSHOT_DIR"] else { return }
        let file = URL(fileURLWithPath: directory).appendingPathComponent(label + ".png")
        try XCUIScreen.main.screenshot().pngRepresentation.write(to: file)
    }
}

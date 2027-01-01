import XCTest

/// The household cat emotes: a message's `[捂脸]` is drawn as the small cat the desktop shows, in a cat's reply and in
/// his own bubble, and the composer's panel writes them. Code keeps its codes, an unknown bracket stays words, and a word selected after emotes is quoted
/// at its place in the message, each emote counted as its code. (A selection spanning an emote, and its copy, are
/// HomeEmotesTests: a UI test cannot drag a selection reliably.)
final class PhoneEmotesUITests: XCTestCase {
    private let app = XCUIApplication()
    private var mock: MockGateway!
    private var env: [String: String] { ProcessInfo.processInfo.environment }

    /// A quote with two emotes on its first line and three words on its second: a word after the emotes is selected
    /// the way the owner selects one, and its place in the reply must count each emote as its code, not as one
    /// character. Then a paragraph with emotes, an unknown bracket, inline code and a code block.
    private static let reply = "> [捂脸][贴贴]\n> Select these words\n\n示例：这一句里有[捂脸]和[贴贴]，还有不认识的[不认识]。\n\n代码里不画：`[捂脸]`\n\n```\n[贴贴] 在代码块里\n```"
    /// The paragraph's words as the phone draws them: each emote one attachment character.
    private static let drawn = "示例：这一句里有\u{FFFC}和\u{FFFC}，还有不认识的[不认识]。"
    /// Its own conversation: other suites read `thread_demo_main` and find their messages by where they sit.
    private static let conversation = "thread_demo_reading"

    func testEmotesAreDrawnAndAQuoteAfterThemKeepsItsPlace() throws {
        try launch()
        let planted = mock.call("POST", "dev/new-message", body: ["conversationId": Self.conversation, "text": Self.reply]) as? [String: String]
        let id = try XCTUnwrap(planted?["id"])
        open(Self.conversation)

        waitForValue(messageText("示例：这一句里有"), containing: Self.drawn)
        waitForValue(messageText("代码里不画："), containing: "代码里不画：[捂脸]")
        wait(messageText("[贴贴] 在代码块里"))
        let quoted = messageText("Select these words")
        waitForValue(quoted, containing: "\u{FFFC}\u{FFFC}\nSelect these words")
        try shot("emotes-reply")

        // As PhoneLearningUITests selects a word: a double tap on the second line.
        for _ in 0..<4 where !quoted.isHittable {
            app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.35))
                .press(forDuration: 0.05, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.6)))
        }
        quoted.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.75)).doubleTap()
        let menu = app.menuItems["引用回复"]
        if !menu.waitForExistence(timeout: 5) { try? shot("emotes-select-missed") }
        wait(menu)
        try shot("emotes-selection")
        menu.tap()
        wait(element("composerQuoteBar"))
        try shot("emotes-quote-bar")

        let field = element("composerField")
        field.tap()
        let tip = app.buttons["Continue"]
        if tip.waitForExistence(timeout: 2) { tip.tap() }
        field.typeText("表情收到了[贴贴]")
        let before = mock.lastSeq()
        app.buttons["composerSend"].tap()
        var quote: [String: Any]?
        for _ in 0..<20 where quote == nil {
            quote = mock.requests(since: before).first { $0.method == "POST" && $0.path.hasSuffix("/messages") }?.body?["quote"] as? [String: Any]
            if quote == nil { Thread.sleep(forTimeInterval: 0.5) }
        }
        XCTAssertEqual(quote?["messageId"] as? String, id)
        // Whichever word the double tap chose (it chose `words` on iOS 27.2), its place in the reply holds that word:
        // counted with each emote as one character, it would land three characters early per emote, or nowhere.
        let word = try XCTUnwrap(quote?["text"] as? String)
        XCTAssertTrue(["Select", "these", "words"].contains(word), "a word of the second line, saw \(word)")
        let start = try XCTUnwrap(quote?["selectionStart"] as? Int, "the quote has its place"), end = try XCTUnwrap(quote?["selectionEnd"] as? Int)
        XCTAssertGreaterThanOrEqual(start, ("> [捂脸][贴贴]\n> ").utf16.count)
        XCTAssertEqual((Self.reply as NSString).substring(with: NSRange(location: start, length: end - start)), word,
                       "the quote's place counts each emote as its code")

        // His own bubble draws them too.
        waitForValue(messageText("表情收到了"), containing: "表情收到了\u{FFFC}")
        try shot("emotes-own-bubble")
    }

    func testEmotesGrowWithLargeText() throws {
        try launch(size: "UICTContentSizeCategoryAccessibilityL")
        mock.call("POST", "dev/new-message", body: ["conversationId": Self.conversation, "text": Self.reply])
        open(Self.conversation)
        let words = messageText("示例：这一句里有")
        waitForValue(words, containing: Self.drawn)
        try shot("emotes-large-text")
    }

    /// Words shown without a text view of their own, here an @'s original words opened in the inbox, draw their emotes
    /// too, and inline code keeps its code. Until its picture is drawn an emote is its code in the words. The row opens
    /// from a tap anywhere on it, not only on its letters.
    func testATodosOriginalWordsDrawTheirEmotes() throws {
        try launch()
        let id = "msg_emote_todo"
        let content = "@you 这句有[捂脸]，代码里不画：`[贴贴]`，链接留字：[[猫笑]](/thread/thread_demo_main)\n\n| 画 | 不画 |\n|---|---|\n| [点赞] | `[点赞]` |"
        mock.call("POST", "dev/inbox-arrival", body: ["id": id, "threadTitle": "Emotes", "content": content])
        app.buttons["openTodoButton"].tap()
        let toggle = element("todoMentionToggle-mention:\(id)")
        wait(toggle)
        // Its ask is short: the tap lands right of the letters, where the row must still open.
        toggle.tap()
        let words = app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "这句有")).firstMatch
        wait(words)
        let drawn = expectation(for: NSPredicate(format: "NOT (label CONTAINS %@)", "[捂脸]"), evaluatedWith: words)
        XCTAssertEqual(XCTWaiter().wait(for: [drawn], timeout: 15), .completed, "\(words.label) still has the code as words")
        XCTAssertTrue(words.label.contains("[贴贴]"), "inline code keeps its code: \(words.label)")
        XCTAssertTrue(words.label.contains("[猫笑]"), "a linked code keeps its words, which hold the link: \(words.label)")
        // The table has no 「引用回复」 here: its cells are SwiftUI words, and draw as the paragraphs do.
        wait(element("markdownTable"))
        let codes = app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "[点赞]"))
        let one = XCTNSPredicateExpectation(predicate: NSPredicate(format: "count == 1"), object: codes)
        XCTAssertEqual(XCTWaiter().wait(for: [one], timeout: 15), .completed, "only the code cell keeps [点赞]: \(codes.count)")
        try shot("emotes-todo-original")
    }

    /// While an `@` is being typed the cat button still switches to its panel, and is on only while that panel shows;
    /// closing it gives the `@` panel back, and a new `@` takes the place from the emotes.
    func testTheCatButtonAndTheAtPanelTakeTurns() throws {
        try launch()
        open("thread_demo_main")
        let field = element("composerField")
        field.tap()
        let tip = app.buttons["Continue"]
        if tip.waitForExistence(timeout: 2) { tip.tap() }
        let cat = app.buttons["composerEmotes"]
        field.typeText("@")
        wait(element("mentionPopup"))
        cat.tap()
        wait(element("composerEmotePanel"))
        waitGone(element("mentionPopup"), "the cat button's panel takes the @ panel's place")
        XCTAssertTrue(cat.isSelected, "the button is on while its panel shows")
        cat.tap()
        waitGone(element("composerEmotePanel"), "the cat button closes its panel")
        wait(element("mentionPopup"))
        XCTAssertFalse(cat.isSelected, "the button is off while the @ panel shows")

        field.typeText(" ")
        waitGone(element("mentionPopup"), "a space ends the @")
        cat.tap()
        wait(element("composerEmotePanel"))
        field.typeText("@")
        wait(element("mentionPopup"))
        waitGone(element("composerEmotePanel"), "a new @ gets the @ panel")
        XCTAssertFalse(cat.isSelected, "the button is off once its panel steps aside")
        field.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: 3))
    }

    /// The composer's cat button opens the household's emotes above the field, the hidden one left out. A tap writes
    /// the code at the caret and the panel stays for the next one; the message goes out with the codes as written,
    /// and his bubble draws them. The cat button closes the panel.
    func testThePickerWritesEmotesAtTheCaret() throws {
        try launch()
        open(Self.conversation)
        let field = element("composerField")
        field.tap()
        let tip = app.buttons["Continue"]
        if tip.waitForExistence(timeout: 2) { tip.tap() }
        field.typeText("选好了")
        try shot("emotes-button")
        app.buttons["composerEmotes"].tap()
        let facepalm = app.buttons["composerEmote-facepalm"]
        wait(facepalm)
        XCTAssertFalse(app.buttons["composerEmote-iced-coffee"].exists, "the hidden one is not offered")
        Thread.sleep(forTimeInterval: 2) // the pictures arrive from the gateway: the shot shows them, not blanks
        try shot("emotes-picker")
        facepalm.tap()
        app.buttons["composerEmote-smile"].tap()
        XCTAssertEqual(field.value as? String, "选好了[捂脸][猫笑]")
        XCTAssertTrue(element("composerEmotePanel").exists, "the panel stays open for the next one")

        let before = mock.lastSeq()
        app.buttons["composerSend"].tap()
        var sent: String?
        for _ in 0..<20 where sent == nil {
            sent = mock.requests(since: before).first { $0.method == "POST" && $0.path.hasSuffix("/messages") }?.body?["text"] as? String
            if sent == nil { Thread.sleep(forTimeInterval: 0.5) }
        }
        XCTAssertEqual(sent, "选好了[捂脸][猫笑]")
        waitForValue(messageText("选好了"), containing: "选好了\u{FFFC}\u{FFFC}")
        waitGone(element("composerEmotePanel"), "sending puts the panel away so the reply shows")
        XCTAssertTrue(app.keyboards.firstMatch.exists, "the keyboard stays up after sending")
        try shot("emotes-picker-sent")

        app.buttons["composerEmotes"].tap()
        wait(element("composerEmotePanel"))
        app.buttons["composerEmotes"].tap()
        waitGone(element("composerEmotePanel"), "the cat button closes the panel")
    }

    /// A quote with a comment sent from the desktop (the owner's words answering a passage): the comment is his bubble,
    /// and the quoted passage above it draws its emotes too, as his messages do: a code in backticks stays words.
    func testAQuoteWithACommentDrawsItsEmotes() throws {
        try launch()
        mock.call("POST", "dev/new-message", body: [
            "conversationId": Self.conversation, "owner": true, "text": "评论也要[猫笑]",
            "quote": ["text": "这一句[捂脸]好笑 `[猫笑]`", "sourceMessageId": "msg_demo_quoted"],
        ])
        open(Self.conversation)
        waitForValue(messageText("评论也要"), containing: "评论也要\u{FFFC}")
        let quote = app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "这一句")).firstMatch
        wait(quote)
        let drawn = expectation(for: NSPredicate(format: "NOT (label CONTAINS %@)", "[捂脸]"), evaluatedWith: quote)
        XCTAssertEqual(XCTWaiter().wait(for: [drawn], timeout: 15), .completed, "\(quote.label) still has the code as words")
        XCTAssertTrue(quote.label.contains("`[猫笑]`"), "a code in backticks stays words: \(quote.label)")
        try shot("comment-emotes-quote")
    }

    /// An @ folded with the emote panel open and nothing written is not kept once the desktop settles it; one folded
    /// with words in its reply is (the mailbox keeps a reply being written).
    func testAnEmptyReplyFoldedWithThePanelOpenLetsTheItemGo() throws {
        try launch()
        mock.call("POST", "dev/inbox-arrival", body: ["reset": true])
        let empty = "msg_emote_fold_empty", written = "msg_emote_fold_written"
        mock.call("POST", "dev/inbox-arrival", body: ["id": empty, "threadTitle": "Folded empty", "content": "@you 先看看"])
        mock.call("POST", "dev/inbox-arrival", body: ["id": written, "threadTitle": "Folded written", "content": "@you 回一句"])
        app.buttons["openTodoButton"].tap()
        let emptyRow = element("todoMentionToggle-mention:\(empty)")
        let writtenRow = element("todoMentionToggle-mention:\(written)")
        wait(emptyRow)
        wait(writtenRow)

        emptyRow.tap()
        let button = app.buttons["todoMentionReplyEmotes-mention:\(empty)"]
        wait(button)
        button.tap()
        wait(element("todoReplyEmotePanel"))
        emptyRow.tap()
        waitGone(element("todoReplyEmotePanel"), "folding takes the panel with it")

        writtenRow.tap()
        let field = element("todoMentionReplyInput-mention:\(written)")
        wait(field)
        field.tap()
        field.typeText("留着")
        writtenRow.tap()
        waitGone(field, "the row folds")

        mock.call("POST", "dev/inbox-arrival", body: ["reset": true]) // the desktop settled both
        let gone = expectation(for: NSPredicate(format: "exists == false"), evaluatedWith: emptyRow)
        XCTAssertEqual(XCTWaiter().wait(for: [gone], timeout: 10), .completed, "an @ folded with an empty reply goes")
        XCTAssertTrue(writtenRow.exists, "an @ with words in its reply stays")
    }

    /// The inbox's quick reply has the cat button too: the panel takes the keyboard's place, a tap writes the code at
    /// the caret and the panel stays for the next one; a tap on the field gives the keyboard back, and the reply goes
    /// out with the codes as written.
    func testTheInboxReplyWritesEmotesAtTheCaret() throws {
        try launch()
        let id = "msg_emote_reply"
        mock.call("POST", "dev/inbox-arrival", body: ["id": id, "threadTitle": "Emotes", "content": "@you 评论能发表情吗"])
        app.buttons["openTodoButton"].tap()
        let toggle = element("todoMentionToggle-mention:\(id)")
        wait(toggle)
        toggle.tap()
        let field = element("todoMentionReplyInput-mention:\(id)")
        wait(field)
        field.tap()
        field.typeText("可以")
        let button = app.buttons["todoMentionReplyEmotes-mention:\(id)"]
        wait(button)
        button.tap()
        let facepalm = app.buttons["todoReplyEmote-facepalm"]
        wait(facepalm)
        waitGone(app.keyboards.firstMatch, "the panel takes the keyboard's place")
        Thread.sleep(forTimeInterval: 2) // the pictures arrive from the gateway: the shot shows them, not blanks
        try shot("comment-emotes-inbox-panel")
        facepalm.tap()
        app.buttons["todoReplyEmote-smile"].tap()
        XCTAssertEqual(field.value as? String, "可以[捂脸][猫笑]")
        XCTAssertTrue(element("todoReplyEmotePanel").exists, "the panel stays open for the next one")

        field.tap()
        waitGone(element("todoReplyEmotePanel"), "the keyboard coming back puts the panel away")
        let before = mock.lastSeq()
        app.buttons["todoMentionReplySend-mention:\(id)"].tap()
        var sent: String?
        for _ in 0..<20 where sent == nil {
            sent = mock.requests(since: before).first { $0.method == "POST" && $0.path.hasSuffix("/messages") }?.body?["text"] as? String
            if sent == nil { Thread.sleep(forTimeInterval: 0.5) }
        }
        XCTAssertEqual(sent, "可以[捂脸][猫笑]")
    }

    private func waitGone(_ element: XCUIElement, _ message: String) {
        let gone = expectation(for: NSPredicate(format: "exists == false"), evaluatedWith: element)
        XCTAssertEqual(XCTWaiter().wait(for: [gone], timeout: 5), .completed, message)
    }

    // MARK: Helpers

    private func launch(size: String? = nil) throws {
        continueAfterFailure = false
        guard let link = env["CATCAFE_PAIR_LINK"], !link.isEmpty else { throw XCTSkip("Requires the local DevMock") }
        mock = try XCTUnwrap(MockGateway(link: link))
        app.launchArguments = ["-AppleLanguages", "(zh-Hans,en)", "-AppleLocale", "zh_CN"]
        if let size { app.launchArguments += ["-UIPreferredContentSizeCategoryName", size] }
        app.launchEnvironment["CATCAFE_UI_LANGUAGE"] = "zh"
        app.launch()
        if element("pairLinkField").waitForExistence(timeout: 4) {
            app.open(try XCTUnwrap(URL(string: link)))
            if app.buttons["pairConnect"].waitForExistence(timeout: 5) { app.buttons["pairConnect"].tap() }
        }
        wait(element("star-thread_demo_main"), seconds: 20)
    }

    /// Opens a conversation from its star on home, scrolling to it in large text.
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

    /// Words of a message body, which is a selectable text view.
    private func messageText(_ words: String) -> XCUIElement {
        app.textViews.matching(NSPredicate(format: "value CONTAINS %@", words)).firstMatch
    }

    private func wait(_ e: XCUIElement, seconds: TimeInterval = 12, file: StaticString = #filePath, line: UInt = #line) {
        XCTAssertTrue(e.waitForExistence(timeout: seconds), "Expected \(e)", file: file, line: line)
    }

    private func waitForValue(_ e: XCUIElement, containing words: String, file: StaticString = #filePath, line: UInt = #line) {
        let found = expectation(for: NSPredicate(format: "value CONTAINS %@", words), evaluatedWith: e)
        XCTAssertEqual(XCTWaiter().wait(for: [found], timeout: 15), .completed,
                       "\(String(describing: e.value)) lacks \(words)", file: file, line: line)
    }

    private func shot(_ label: String) throws {
        guard let directory = env["CATCAFE_SCREENSHOT_DIR"] else { return }
        let file = URL(fileURLWithPath: directory).appendingPathComponent(label + ".png")
        try XCUIScreen.main.screenshot().pngRepresentation.write(to: file)
    }
}

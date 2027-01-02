import XCTest

/// Long replies, quotes and the offline bar drawn as the desktop draws them (Task 640): a reply over 20 lines folds to
/// 320 points under 「Show more (+N lines)」, a quote draws what is inside it, and the offline bar keeps its dot and
/// Retry on the first line. Pictures are taken before each check, so a run on the old app gives the before pictures.
final class PhoneReplyFoldUITests: XCTestCase {
    private let app = XCUIApplication()
    private var mock: MockGateway!
    private var env: [String: String] { ProcessInfo.processInfo.environment }

    private func element(_ id: String) -> XCUIElement {
        app.descendants(matching: .any).matching(identifier: id).firstMatch
    }

    /// Words of a message body: a selectable text view, or plain text where the body cannot be selected.
    private func messageText(_ words: String) -> XCUIElement {
        let types = [XCUIElement.ElementType.textView.rawValue, XCUIElement.ElementType.staticText.rawValue]
        return app.descendants(matching: .any)
            .matching(NSPredicate(format: "elementType IN %@ AND (value CONTAINS %@ OR label CONTAINS %@)", types, words, words))
            .firstMatch
    }

    private func wait(_ e: XCUIElement, seconds: TimeInterval = 12, file: StaticString = #filePath, line: UInt = #line) {
        XCTAssertTrue(e.waitForExistence(timeout: seconds), "Expected \(e)", file: file, line: line)
    }

    private func shot(_ label: String) throws {
        guard let directory = env["CATCAFE_SCREENSHOT_DIR"] else { return }
        let file = URL(fileURLWithPath: directory).appendingPathComponent(label + ".png")
        try XCUIScreen.main.screenshot().pngRepresentation.write(to: file)
    }

    private func launch(textSize: String? = nil, calm: Bool = false) throws {
        continueAfterFailure = false
        guard let link = env["CATCAFE_PAIR_LINK"] else { throw XCTSkip("Requires the local DevMock") }
        mock = try XCTUnwrap(MockGateway(link: link))
        // The recorded reply in 家里的大事 finishes a few seconds after the first connection, moving that list under a tap.
        if calm { mock.call("POST", "dev/calm") }
        app.launchArguments = ["-AppleLanguages", "(en)", "-AppleLocale", "en_US"]
            + (textSize.map { ["-UIPreferredContentSizeCategoryName", $0] } ?? [])
        app.launchEnvironment["CATCAFE_UI_LANGUAGE"] = "en"
        app.launch()
        if element("pairLinkField").waitForExistence(timeout: 3) {
            app.open(try XCTUnwrap(URL(string: link)))
            if app.buttons["pairConnect"].waitForExistence(timeout: 4) { app.buttons["pairConnect"].tap() }
        }
        wait(element("star-thread_demo_main"), seconds: 20)
    }

    private func says(_ conversationId: String, _ text: String, owner: Bool = false) throws -> String {
        let answer = try XCTUnwrap(mock.call("POST", "dev/says", body: ["conversationId": conversationId, "text": text, "owner": owner]) as? [String: String])
        return try XCTUnwrap(answer["message"])
    }

    /// 30 lines, each its own paragraph-free line, so the desktop counts 30 and hides 10.
    private let thirtyLines = (1...30).map { "Line \($0) of a long made-up reply." }.joined(separator: "\n")

    func testALongReplyFoldsUnderShowMoreInTheLeadPresentation() throws {
        try launch()
        let id = try says("thread_demo_main", thirtyLines)
        element("star-thread_demo_main").tap()
        wait(messageText("Line 1 of a long"))
        let fold = element("bodyFold-" + id)
        _ = fold.waitForExistence(timeout: 8)
        try shot("640A-fold-lead-closed")
        wait(fold)
        XCTAssertEqual(fold.label, "Show more (+10 lines)")
        fold.tap()
        XCTAssertEqual(fold.label, "Show less")
        try shot("640A-fold-lead-open")
        fold.tap()
        XCTAssertEqual(fold.label, "Show more (+10 lines)")
    }

    func testALongReplyFoldsInThePlainPresentationAndAShortOneDoesNot() throws {
        try launch()
        let long = try says("thread_demo_cards", thirtyLines)
        let short = try says("thread_demo_cards", (1...20).map { "Short line \($0)." }.joined(separator: "\n"))
        element("star-thread_demo_cards").tap()
        wait(messageText("Line 1 of a long"))
        _ = element("bodyFold-" + long).waitForExistence(timeout: 8)
        try shot("640A-fold-plain-closed")
        wait(element("bodyFold-" + long))
        XCTAssertFalse(element("bodyFold-" + short).exists, "20 lines stay whole, as on the desktop")
    }

    /// 120 lines: opened, the body runs several screens. Each test's lines carry its own tag, as the tests share
    /// conversations and an earlier test's long body must not be the one measured.
    private func longLines(_ tag: String) -> String {
        (1...120).map { "Line \($0) of a very long made-up reply (\(tag))." }.joined(separator: "\n")
    }

    // 01-01: a tap on 「Show more」 sent the list down into blank space, and he had to scroll back up to find the words.
    // Opening keeps the lines he was reading where they were and the rest comes in under them; closing keeps the message
    // in sight. Five cases: a cat's reply in the lead presentation, one in the plain presentation at a large text size,
    // his own long message, a reply that is the newest message (the list keeps to its bottom), and a reply opened while
    // a cat writes below it.
    func testShowMoreKeepsALeadReplyWhereItWas() throws {
        try keepsItsPlace(in: "thread_demo_main", owner: false, picture: "fold-place-lead")
    }

    func testShowMoreKeepsAPlainReplyWhereItWasInLargeText() throws {
        try keepsItsPlace(in: "thread_demo_cards", owner: false, textSize: "UICTContentSizeCategoryAccessibilityM", picture: "fold-place-plain-large")
    }

    func testShowMoreKeepsHisOwnLongMessageWhereItWas() throws {
        try keepsItsPlace(in: "thread_demo_cards", owner: true, picture: "fold-place-owner")
    }

    func testShowMoreKeepsTheNewestReplyWhereItWas() throws {
        try keepsItsPlace(in: "thread_demo_cards", owner: false, last: true, picture: "fold-place-newest")
    }

    /// A cat writes under the long reply while he opens it, and its reply lands while he reads.
    func testShowMoreKeepsItsPlaceWhileACatWritesBelow() throws {
        try keepsItsPlace(in: "thread_demo_main", owner: false, writing: true, picture: "fold-place-writing")
    }

    /// A long body after a message (and before one, unless it is the newest), its button brought well on screen; open
    /// it, then close it. With `writing`, a cat writes below from the moment the conversation opens, and goes on
    /// writing through the tap.
    private func keepsItsPlace(in conversation: String, owner: Bool, textSize: String? = nil, last: Bool = false,
                               writing: Bool = false, picture: String) throws {
        try launch(textSize: textSize, calm: true)
        _ = try says(conversation, "Just before the long one.")
        let long = try says(conversation, longLines(picture), owner: owner)
        if !last { _ = try says(conversation, "Just after the long one.") }
        element("star-" + conversation).tap()
        // The newest message while a cat writes: its reply being written, then the reply once it has landed. Both sit at
        // the bottom of the list, so they are in sight exactly when the list is at its newest message.
        let newest = app.descendants(matching: .any)
            .matching(NSPredicate(format: "identifier BEGINSWITH 'bodyFold-stream:' OR identifier BEGINSWITH 'bodyFold-msg_demo_wrote_'"))
            .firstMatch
        if writing {
            // Long enough to outlast a slow run: the stop below checks it was still writing. A test that fails first
            // stops it too, or the next test in this conversation would open onto a cat still writing.
            mock.call("POST", "dev/cat-writes", body: ["conversationId": conversation, "seconds": 300])
            let gateway = mock!
            addTeardownBlock { _ = gateway.call("POST", "dev/cat-writes", body: ["conversationId": conversation, "stop": true]) }
            // Until it folds at 20 lines the reply being written grows a line a second, and the list, at its newest
            // message, goes up with it: the words would move between measuring them and the tap. Folded, it keeps its
            // height while the cat goes on writing.
            wait(newest, seconds: 40)
        }
        // His own message's row is keyed as a message row (its client id once it has one); a cat's by its id.
        let fold = element("bodyFold-" + (owner ? "message:" : "") + long)
        wait(fold)
        let body = messageText("Line 1 of a very long made-up reply (\(picture))")
        wait(body)
        let height = app.windows.firstMatch.frame.height
        // It opens at the newest message. Drag the list a little at a time until the button is well on screen: too low,
        // the words go up; out of sight above, they come down. The newest message's button may stay low, as the list
        // cannot go past its end: stop once a drag no longer moves it.
        var lastY = CGFloat.nan
        for _ in 0..<12 {
            let y = fold.frame.midY
            // Measured cases also need the first line's top on screen (see below); a cat writing keeps the list at its newest message.
            let measurable = writing || body.frame.minY > 0
            if fold.isHittable && measurable && (y > height * 0.25 && y < height * 0.8 || abs(y - lastY) < 2) { break }
            lastY = y
            let up = fold.exists && y > height * 0.8
            app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: up ? 0.6 : 0.4))
                .press(forDuration: 0.05, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: up ? 0.48 : 0.52)))
            sleep(1)
        }
        XCTAssertTrue(fold.isHittable, "the button is on screen before the tap")
        // A row the lazy list dropped off screen reads as a zero frame, and any comparison of two zeros passes.
        XCTAssertTrue(body.exists && body.frame.height > 0, "the first line is laid out before the tap")
        let top = body.frame.minY
        // A text above the screen reports its frame from the screen's top, so there the top reads 0 before and after the
        // tap and comparing them proves nothing. With a cat writing the list stays at its newest message and the first
        // line is under the header: that case is checked by whether the newest message comes back into sight instead.
        if writing {
            XCTAssertTrue(newest.isHittable, "the list is at its newest message when he taps")
        } else {
            XCTAssertGreaterThan(top, 0, "the first line's top is on screen before the tap")
        }
        let button = fold.frame.minY
        try shot(picture + "-1-before")

        fold.tap()
        sleep(2) // the text is measured over a few frames, and any scroll of the list's own is over by now
        try shot(picture + "-2-open")
        XCTAssertEqual(fold.label, "Show less")
        XCTAssertTrue(body.exists && body.frame.height > 0, "the first line is still laid out")
        if !writing { XCTAssertEqual(body.frame.minY, top, accuracy: 4, "the lines he was reading stay where they were") }
        XCTAssertLessThan(body.frame.minY, height * 0.9, "the words are on screen, not blank space")
        XCTAssertGreaterThan(body.frame.maxY, height * 0.9, "the rest comes in under them, past the bottom of the screen")
        XCTAssertTrue(!fold.isHittable || fold.frame.minY > button + 200, "the button went down with the opened words")
        if writing {
            sleep(3)
            XCTAssertFalse(newest.exists && newest.isHittable, "a cat writing below does not take the list back to its newest message")
            let stopped = mock.call("POST", "dev/cat-writes", body: ["conversationId": conversation, "stop": true]) as? [String: Bool]
            XCTAssertEqual(stopped?["writing"], true, "the cat was still writing through the tap")
            sleep(3)
            try shot(picture + "-2b-landed")
            XCTAssertFalse(newest.exists && newest.isHittable, "its reply landing does not either")
        }

        // Down to 「Show less」, far below now, and close it: the message is still in sight.
        // Far: at a large text size each of the 120 lines wraps, and 30 drags did not reach the end.
        for _ in 0..<80 {
            if fold.isHittable && fold.frame.midY <= height * 0.85 { break }
            app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.7))
                .press(forDuration: 0.05, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.25)))
            sleep(1)
        }
        XCTAssertTrue(fold.isHittable, "「Show less」 reached")
        fold.tap()
        sleep(2)
        try shot(picture + "-3-closed")
        XCTAssertTrue(fold.isHittable, "closed, the message's button is still on screen")
        XCTAssertEqual(fold.label, "Show more (+100 lines)")
        XCTAssertLessThan(body.frame.minY, height, "the folded words are in sight")
        XCTAssertGreaterThan(body.frame.maxY, 0, "the folded words are in sight")
    }

    func testAQuoteDrawsItsListInside() throws {
        try launch()
        _ = try says("thread_demo_main", "Before the quote.\n\n> The quoted sentence.\n>\n> - first quoted item\n> - second quoted item\n\nAfter the quote.")
        element("star-thread_demo_main").tap()
        wait(messageText("first quoted item"))
        try shot("640A-quote")
        // The list inside is drawn as a list, not as one run of text with its dashes in it.
        XCTAssertFalse(messageText("- first quoted item").exists)
        XCTAssertFalse(messageText("> The quoted").exists)
    }

    func testTheOfflineBarKeepsItsDotAndRetryOnTheFirstLine() throws {
        try launch(textSize: "UICTContentSizeCategoryAccessibilityM")
        element("star-thread_demo_main").tap()
        mock.call("POST", "dev/no-mac", body: ["seconds": 40])
        let gateway = mock!
        addTeardownBlock { _ = gateway.call("POST", "dev/no-mac", body: ["seconds": 0]) } // the next test needs its Mac
        let bar = element("offlineBar")
        wait(bar, seconds: 20)
        try shot("640A-offline-two-lines")
        let retry = bar.buttons.firstMatch
        wait(retry)
        // With the second line (why the Mac is not answering), 「Retry」 stays by the first line: its middle above where
        // that line starts, not halfway down the bar. (The bar's own frame read back narrower than the bar on iOS 27.2.)
        let why = app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", "The Mac may be asleep")).firstMatch
        wait(why)
        XCTAssertLessThan(retry.frame.midY, why.frame.minY, "retry \(retry.frame) why \(why.frame)")
    }
}

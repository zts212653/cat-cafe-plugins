import XCTest

/// Tapping a cat's avatar or name in a conversation opens the Cat Profile Card bottom sheet;
///「@ 它」appends its mention handle to the composer and focuses input;「只看它的回话」filters
/// the conversation locally with a narrow top banner, and「全部显示」restores all messages.
///
///   python3 DevMock/mock_gateway.py
///   TEST_RUNNER_CATCAFE_PAIR_LINK='catcafe://pair?...' xcodebuild test -only-testing:CatCafeUITests/PhoneCatProfileCardUITests ...
final class PhoneCatProfileCardUITests: XCTestCase {
    private let app = XCUIApplication()
    private var mock: MockGateway!
    private var env: [String: String] { ProcessInfo.processInfo.environment }
    /// One no other case writes in: the phone keeps what it read, and the two cats would scroll away above it.
    private static let conversation = "thread_demo_trip"

    func testTapCatAvatarOpensCardMentionsAndFiltersSingleCat() throws {
        try openTwoCatConversation()

        let opusMessage = messageText(containing: "设计稿和验收清单都已经齐了")
        let neonMessage = messageText(containing: "猫卡和单猫筛选都接好了")
        wait(opusMessage, seconds: 15)
        wait(neonMessage, seconds: 15)

        // 1. Tap gemini-neon's name -> Cat Profile Card opens with name, identity, model, personality, no Settings.
        let neonName = element("authorLine-msg_card_neon")
        wait(neonName, seconds: 10)
        neonName.tap()

        let card = element("catProfileCard-gemini-neon")
        XCTAssertTrue(
            card.waitForExistence(timeout: 6),
            "Tapping a cat nameplate in a conversation must open the Cat Profile Card"
        )
        XCTAssertEqual(element("catCardName").label, "奶盖")
        XCTAssertTrue(element("catCardIdentity").label.contains("暹罗猫"), "Identity should show breed: \(element("catCardIdentity").label)")
        XCTAssertTrue(element("catCardIdentity").label.contains("@gemini-neon"), "Identity should show handle: \(element("catCardIdentity").label)")
        XCTAssertTrue(element("catCardModel").label.contains("Gemini 4 Neon"), "Model should show variantLabel: \(element("catCardModel").label)")
        XCTAssertTrue(element("catCardPersonality").exists, "Personality quote should show when present")
        XCTAssertFalse(card.buttons.matching(NSPredicate(format: "label CONTAINS %@ OR label CONTAINS %@", "设置", "Settings")).firstMatch.exists,
                       "Phone cat card must not show a Settings button")

        sleep(1) // let avatar image settle before screenshot
        try shot("cat-card-open")

        // 2. Tap「@ 它」-> card closes and composer draft contains "@gemini-neon ".
        let mentionBtn = app.buttons["catCardMention"]
        wait(mentionBtn, seconds: 5)
        XCTAssertTrue(mentionBtn.isEnabled, "Cat with unique mention handle must have enabled @ Mention button")
        mentionBtn.tap()

        waitGone(card, seconds: 8)
        let composer = element("composerField")
        wait(composer, seconds: 8)
        let hasMention = expectation(for: NSPredicate { _, _ in
            ((composer.value as? String) ?? "").contains("@gemini-neon ")
        }, evaluatedWith: nil)
        XCTAssertEqual(XCTWaiter().wait(for: [hasMention], timeout: 8), .completed,
                       "Composer should receive @gemini-neon ; saw: \(String(describing: composer.value))")

        // Dismiss keyboard if covering the message plate, then reopen the card.
        if !neonName.isHittable {
            app.coordinate(withNormalizedOffset: CGVector(dx: 0.92, dy: 0.25)).tap()
            sleep(1)
        }
        wait(neonName, seconds: 8)
        neonName.tap()
        wait(card, seconds: 8)

        // 3. Tap「只看它的回话」-> other cat's message disappears and narrow top banner shows.
        let onlyCatBtn = app.buttons["catCardOnlyCat"]
        wait(onlyCatBtn, seconds: 5)
        onlyCatBtn.tap()

        waitGone(card, seconds: 8)
        let banner = element("catFilterBanner")
        wait(banner, seconds: 8)
        XCTAssertTrue(
            app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "只看奶盖的回话")).firstMatch.exists,
            "Filter banner must name the selected cat"
        )
        let showAllBtn = app.buttons["catFilterShowAll"]
        wait(showAllBtn, seconds: 5)
        wait(neonMessage, seconds: 8)
        waitGone(opusMessage, seconds: 8)

        sleep(1)
        try shot("cat-card-only-cat")

        // 4. Tap「全部显示」-> banner disappears and the other cat's message returns.
        showAllBtn.tap()
        waitGone(banner, seconds: 8)
        wait(opusMessage, seconds: 10)
        wait(neonMessage, seconds: 8)

        // 5. Coming back to the draft with the `@` in it does not open the cat picker over the conversation.
        app.terminate()
        app.launch()
        let star = element("star-" + Self.conversation)
        wait(star, seconds: 20)
        star.tap()
        wait(neonMessage)
        sleep(2)
        XCTAssertTrue(((composer.value as? String) ?? "").contains("@gemini-neon"), "the draft is kept")
        XCTAssertFalse(element("mentionPopup").exists, "no picker until he is in the field")
        // An emote picked without going into the field goes last, not inside the cat's name.
        app.buttons["composerEmotes"].tap()
        let emote = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'composerEmote-'")).firstMatch
        wait(emote)
        emote.tap()
        let after = (composer.value as? String) ?? ""
        XCTAssertTrue(after.hasPrefix("@gemini-neon") && after.hasSuffix("]"), "saw \(after)")
        app.buttons["composerEmotes"].tap()
        try shot("cat-card-draft-kept")
        // Nor does All cats, under the field, put its `@` inside that name: it goes last, and the cats open on it. Started
        // again first: the emote set the caret, and here it has to be where the system puts it in a kept draft.
        sleep(1)
        app.terminate()
        app.launch()
        wait(star, seconds: 20)
        star.tap()
        wait(element("composerRecipient"))
        sleep(2)
        XCTAssertEqual(composer.value as? String, after, "the draft is kept")
        element("composerRecipient").tap()
        wait(element("recipientAll"))
        element("recipientAll").tap()
        wait(element("mentionPopup"))
        XCTAssertEqual(composer.value as? String, after + " @")
        composer.typeText("opus55 ")
        XCTAssertEqual(composer.value as? String, after + " @opus55 ", "he goes on writing after it")
        // The draft is not left for the next test either.
        emptyComposer(composer)
    }

    // MARK: Helpers

    private func openTwoCatConversation() throws {
        continueAfterFailure = false
        guard let link = env["CATCAFE_PAIR_LINK"], !link.isEmpty else { throw XCTSkip("Requires the local DevMock") }
        mock = try XCTUnwrap(MockGateway(link: link))
        mock.call("POST", "dev/cat-card-conversation", body: ["conversationId": Self.conversation])
        app.launchArguments = ["-AppleLanguages", "(zh-Hans,en)", "-AppleLocale", "zh_CN"]
        app.launchEnvironment["CATCAFE_UI_LANGUAGE"] = "zh"
        app.launch()
        let field = element("pairLinkField")
        if field.waitForExistence(timeout: 4) {
            app.open(try XCTUnwrap(URL(string: link)))
            if app.buttons["pairConnect"].waitForExistence(timeout: 5) { app.buttons["pairConnect"].tap() }
        }
        let star = element("star-" + Self.conversation)
        wait(star, seconds: 20)
        star.tap()
    }

    private func element(_ id: String) -> XCUIElement {
        app.descendants(matching: .any).matching(identifier: id).firstMatch
    }

    private func messageText(containing words: String) -> XCUIElement {
        app.descendants(matching: .any)
            .matching(NSPredicate(format: "label CONTAINS %@ OR value CONTAINS %@", words, words))
            .firstMatch
    }

    private func wait(_ e: XCUIElement, seconds: TimeInterval = 12, file: StaticString = #filePath, line: UInt = #line) {
        XCTAssertTrue(e.waitForExistence(timeout: seconds), "Expected \(e)", file: file, line: line)
    }

    private func waitGone(_ e: XCUIElement, seconds: TimeInterval = 8, file: StaticString = #filePath, line: UInt = #line) {
        let gone = expectation(for: NSPredicate(format: "exists == false"), evaluatedWith: e)
        XCTAssertEqual(XCTWaiter().wait(for: [gone], timeout: seconds), .completed, "Expected \(e) to disappear", file: file, line: line)
    }

    private func shot(_ label: String) throws {
        guard let directory = env["CATCAFE_SCREENSHOT_DIR"] else { return }
        let file = URL(fileURLWithPath: directory).appendingPathComponent(label + ".png")
        try XCUIScreen.main.screenshot().pngRepresentation.write(to: file)
    }
}

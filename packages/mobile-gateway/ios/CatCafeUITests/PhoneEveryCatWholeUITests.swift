import XCTest

/// In a conversation shown with its lead cat, a cat other than that one is shown whole, with its face and name,
/// drawn like the lead cat: no one-line fold to tap open one by one.
///
///   python3 DevMock/mock_gateway.py
///   TEST_RUNNER_CATCAFE_PAIR_LINK='catcafe://pair?...' xcodebuild test -only-testing:CatCafeUITests/PhoneEveryCatWholeUITests ...
final class PhoneEveryCatWholeUITests: XCTestCase {
    private let app = XCUIApplication()
    private var env: [String: String] { ProcessInfo.processInfo.environment }

    func testAnotherCatsReplyIsShownWholeWithItsName() throws {
        continueAfterFailure = false
        guard let link = env["CATCAFE_PAIR_LINK"], !link.isEmpty else { throw XCTSkip("Requires the local DevMock") }
        let mock = try XCTUnwrap(MockGateway(link: link))
        // opus55 leads; gemini-neon answers with two paragraphs. In a lead conversation no long case writes in: the
        // phone keeps what it read, and the two would scroll away above it.
        let conversation = "thread_demo_lead_old"
        mock.call("POST", "dev/cat-card-conversation", body: ["conversationId": conversation, "lead": true])
        app.launchArguments = ["-AppleLanguages", "(zh-Hans,en)", "-AppleLocale", "zh_CN"]
        app.launchEnvironment["CATCAFE_UI_LANGUAGE"] = "zh"
        app.launch()
        let field = element("pairLinkField")
        if field.waitForExistence(timeout: 4) {
            app.open(try XCTUnwrap(URL(string: link)))
            if app.buttons["pairConnect"].waitForExistence(timeout: 5) { app.buttons["pairConnect"].tap() }
        }
        let star = element("star-" + conversation)
        XCTAssertTrue(star.waitForExistence(timeout: 20))
        star.tap()

        // The other cat's second paragraph is on screen without a tap: nothing is folded.
        XCTAssertTrue(text("这一段在折叠时是看不见的").waitForExistence(timeout: 15),
                      "a cat other than the lead must be shown whole")
        XCTAssertTrue(text("猫卡和单猫筛选都接好了").exists)
        // Its face and name, as the lead cat's replies have them.
        XCTAssertTrue(element("namePlate-msg_card_neon").waitForExistence(timeout: 5), "the other cat says who it is")
        // The lead cat's own reply is whole too.
        XCTAssertTrue(text("设计稿和验收清单都已经齐了").exists)
        sleep(1)
        try shot("every-cat-whole")
    }

    private func element(_ id: String) -> XCUIElement {
        app.descendants(matching: .any).matching(identifier: id).firstMatch
    }

    private func text(_ words: String) -> XCUIElement {
        app.descendants(matching: .any)
            .matching(NSPredicate(format: "label CONTAINS %@ OR value CONTAINS %@", words, words))
            .firstMatch
    }

    private func shot(_ label: String) throws {
        guard let directory = env["CATCAFE_SCREENSHOT_DIR"] else { return }
        let file = URL(fileURLWithPath: directory).appendingPathComponent(label + ".png")
        try XCUIScreen.main.screenshot().pngRepresentation.write(to: file)
    }
}

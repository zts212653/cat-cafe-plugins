import XCTest

/// An open conversation resting at its newest message stays there as more arrive, however long; a reader who scrolled
/// up is left where they are.
final class PhoneFollowNewestUITests: XCTestCase {
    private let app = XCUIApplication()
    private var mock: MockGateway!
    private var env: [String: String] { ProcessInfo.processInfo.environment }
    private let conversation = "thread_demo_avatars"

    private func element(_ id: String) -> XCUIElement {
        app.descendants(matching: .any).matching(identifier: id).firstMatch
    }

    private func words(_ words: String) -> XCUIElement {
        app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@ OR value CONTAINS %@", words, words)).firstMatch
    }

    private func onScreen(_ e: XCUIElement) -> Bool {
        guard e.exists else { return false }
        let top = element("composerField").frame.minY
        return e.frame.maxY > app.frame.minY + 60 && e.frame.minY < top
    }

    private func say(_ text: String, owner: Bool = false) {
        mock.call("POST", "dev/says", body: ["conversationId": conversation, "text": text, "owner": owner])
    }

    private func long(_ mark: String) -> String {
        (1...40).map { "\(mark) 第 \($0) 行：从电脑上贴过来的一大段话。" }.joined(separator: "\n")
    }

    private func shot(_ label: String) throws {
        guard let directory = env["CATCAFE_SCREENSHOT_DIR"] else { return }
        try XCUIScreen.main.screenshot().pngRepresentation.write(to: URL(fileURLWithPath: directory).appendingPathComponent(label + ".png"))
    }

    private func open() throws {
        continueAfterFailure = false
        guard let link = env["CATCAFE_PAIR_LINK"] else { throw XCTSkip("Requires the local DevMock") }
        mock = try XCTUnwrap(MockGateway(link: link))
        app.launchArguments = ["-AppleLanguages", "(zh-Hans,en)", "-AppleLocale", "zh_CN"]
        app.launchEnvironment["CATCAFE_UI_LANGUAGE"] = "zh"
        app.launch()
        if element("pairLinkField").waitForExistence(timeout: 3) {
            app.open(try XCTUnwrap(URL(string: link)))
            if app.buttons["pairConnect"].waitForExistence(timeout: 4) { app.buttons["pairConnect"].tap() }
        }
        XCTAssertTrue(element("star-thread_demo_main").waitForExistence(timeout: 20))
        element("star-thread_demo_main").tap()
        XCTAssertTrue(element("childrenRow").waitForExistence(timeout: 12))
        element("childrenRow").tap()
        XCTAssertTrue(app.buttons["row-\(conversation)"].waitForExistence(timeout: 12))
        app.buttons["row-\(conversation)"].tap()
        XCTAssertTrue(element("composerField").waitForExistence(timeout: 12))
        sleep(2)
    }

    func testALongMessageFromAnotherDeviceIsFollowedAndSoIsTheReplyToIt() throws {
        try open()
        for round in 1...3 {
            let mark = "长\(round)-\(Int.random(in: 1000...9999))"
            say(long(mark), owner: true)
            sleep(2)
            try shot("follow-\(round)-long")
            let answer = "看完了 \(mark)"
            say(answer)
            XCTAssertTrue(words(answer).waitForExistence(timeout: 8), "round \(round): the reply is off the screen")
            sleep(1)
            XCTAssertTrue(onScreen(words(answer)), "round \(round): the reply is off the screen")
        }
        try shot("follow-reply")
    }

    func testAReaderWhoScrolledUpIsLeftWhereTheyAre() throws {
        try open()
        let mark = "旧-\(Int.random(in: 1000...9999))"
        for part in 1...3 { say("\(mark) 第 \(part) 段\n" + long("\(mark)-\(part)")) }
        sleep(3)
        app.swipeDown()
        app.swipeDown()
        sleep(2)
        let newest = "新到的 \(mark)"
        say(long(newest), owner: true)
        say(newest + " 收尾")
        sleep(3)
        try shot("follow-left-alone")
        XCTAssertFalse(onScreen(words(newest + " 收尾")), "the reader was pulled down")
    }
}

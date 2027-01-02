import XCTest

/// A conversation opens at its newest message and stays there as more arrive, however long; a reader who scrolled up is
/// left where they are, also as older messages load above.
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

    /// The words are part of one long message: its end, not just some of it, is above the composer.
    private func endIsOnScreen(_ e: XCUIElement) -> Bool {
        e.exists && e.frame.maxY > app.frame.minY + 60 && e.frame.maxY < element("composerField").frame.minY + 20
    }

    /// The messages on screen that hold these words, from the top, and where each starts.
    private func shown(_ holding: String) throws -> [(words: String, y: CGFloat)] {
        let top = app.frame.minY + 120, bottom = element("composerField").frame.minY
        var found: [(words: String, y: CGFloat)] = []
        func look(_ e: XCUIElementSnapshot) {
            if e.elementType == .textView, let words = e.value as? String, words.contains(holding),
               e.frame.minY > top, e.frame.minY < bottom { found.append((words, e.frame.minY)) }
            e.children.forEach(look)
        }
        look(try app.snapshot())
        return found.sorted { $0.y < $1.y }
    }

    private func drag(from: CGFloat, to: CGFloat, hold: TimeInterval = 0) {
        app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: from))
            .press(forDuration: 0.05, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: to)),
                   withVelocity: .slow, thenHoldForDuration: hold)
    }

    /// One short message after another, as a reply being written brings them, while the test goes on.
    private func keepSaying(_ mark: String, in conversation: String, times: Int) -> XCTestExpectation {
        let said = expectation(description: "said \(mark)")
        let mock = mock!
        DispatchQueue.global().async {
            for n in 1...times {
                mock.call("POST", "dev/says", body: ["conversationId": conversation, "text": "\(mark) 第 \(n) 句"])
                Thread.sleep(forTimeInterval: 0.1)
            }
            said.fulfill()
        }
        return said
    }

    /// Taller than the screen and still whole: past 20 lines a message folds under 「展开」, as on the desktop (Task 640),
    /// so 19 lines, each long enough to wrap, leave room for one more line in front.
    private func long(_ mark: String) -> String {
        (1...19).map { "\(mark) 第 \($0) 行：从电脑上贴过来的一大段话。" }.joined(separator: "\n")
    }

    private func shot(_ label: String) throws {
        guard let directory = env["CATCAFE_SCREENSHOT_DIR"] else { return }
        try XCUIScreen.main.screenshot().pngRepresentation.write(to: URL(fileURLWithPath: directory).appendingPathComponent(label + ".png"))
    }

    /// So many short messages, there before the conversation is opened.
    private func seed(_ mark: String, _ count: Int, tall: Bool = false) throws {
        mock = try XCTUnwrap(MockGateway(link: try pairLink()))
        for n in 1...count { say("\(mark) 第 \(n) 句" + (tall ? Self.moreLines : "")) }
    }

    /// Makes a message tall enough that the twelve of one page do not fit a screen: the older page is then asked for by
    /// a drag, not as the conversation opens. No 0-9 in them: `goUp` reads a message's number from its digits.
    private static let moreLines = "\n示例：第二行。\n示例：第三行。"

    private func pairLink() throws -> String {
        guard let link = env["CATCAFE_PAIR_LINK"] else { throw XCTSkip("Requires the local DevMock") }
        return link
    }

    private func open() throws {
        continueAfterFailure = false
        let link = try pairLink()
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
        XCTAssertTrue(element("familyButton").waitForExistence(timeout: 12))
        element("familyButton").tap()
        XCTAssertTrue(app.buttons["row-\(conversation)"].waitForExistence(timeout: 12))
        app.buttons["row-\(conversation)"].tap()
        XCTAssertTrue(element("composerField").waitForExistence(timeout: 12))
        sleep(2)
    }

    /// The second time, the list first shows what the phone kept of the conversation, and an older page is there to load.
    func testItOpensAtTheNewestMessageEveryTime() throws {
        for round in 1...4 {
            let mark = "种\(round)-\(Int.random(in: 1000...9999))"
            try seed(mark, 45)
            try open()
            try shot("follow-open-\(round)")
            XCTAssertTrue(onScreen(words("\(mark) 第 45 句")), "round \(round): opened somewhere else")
            let more = long("开\(round)-\(mark)")
            say(more)
            sleep(4)
            XCTAssertTrue(endIsOnScreen(words("开\(round)-\(mark) 第 19 行")), "round \(round): what came next was not followed")
            app.terminate()
        }
    }

    /// Drags up through the messages that hold `mark`, from what is on screen (`start`: the one before must be) to its
    /// first ones, and fails where one was skipped.
    private func goUp(through mark: String, from start: Int? = nil, label: String) throws {
        var reached = start
        for step in 1...60 where (reached ?? .max) > 12 {
            let numbers = try shown(mark).compactMap { Int($0.words.filter { $0.isASCII && $0.isNumber }.dropFirst(4)) }
            guard let first = numbers.min(), let last = numbers.max(), last >= (reached ?? 1) - 1 else {
                try shot("\(label)-skipped")
                return XCTFail("step \(step): from \(reached ?? 0) it went on at \(numbers)")
            }
            reached = min(reached ?? first, first)
            drag(from: 0.32, to: 0.7, hold: 0.1)
            sleep(1)
        }
        try shot(label)
        XCTAssertLessThanOrEqual(reached ?? .max, 12, "never got to the older pages")
    }

    func testScrollingUpThroughOlderPagesSkipsNothing() throws {
        let mark = "页-\(Int.random(in: 1000...9999))"
        try seed(mark, 180)
        try open()
        try goUp(through: mark, from: 181, label: "follow-pages")
    }

    /// The gateway starts again under a finger that holds the list at its top, and the list with it: the older page that
    /// waited belongs to messages no longer there, and the reader, still at the top, gets the one before the new list.
    func testAnOlderPageForAListThatStartedOverIsAskedForAnew() throws {
        let held = "前-\(Int.random(in: 1000...9999))"
        try seed(held, 60, tall: true)
        try open()
        // With an event's id in hand, the phone asks to go on from there and is told that it cannot.
        say("\(held) 第 61 句")
        XCTAssertTrue(words("\(held) 第 61 句").waitForExistence(timeout: 8))
        // Part of the way first: one drag is shorter than what is above, and where this one ends no page is due yet.
        drag(from: 0.4, to: 0.62, hold: 0.1)
        let mark = "后-\(Int.random(in: 1000...9999))"
        let mock = mock!, conversation = conversation
        let before = mock.lastSeq()
        let away = expectation(description: "the gateway was away")
        DispatchQueue.global().async {
            Thread.sleep(forTimeInterval: 10) // the drag is at the top by then, on a busy Mac too
            mock.call("POST", "dev/offline", body: ["seconds": 3])
            for n in 1...45 { mock.call("POST", "dev/says", body: ["conversationId": conversation, "text": "\(mark) 第 \(n) 句" + Self.moreLines]) }
            mock.call("POST", "dev/restart", body: ["forget": true])
            away.fulfill()
        }
        drag(from: 0.2, to: 0.82, hold: 20) // and on to the top
        wait(for: [away], timeout: 30)
        sleep(2)
        try shot("follow-started-over")
        let list = "/v1/conversations/\(conversation)"
        let asked = mock.requests(since: before).filter { $0.method == "GET" && [list, list + "/messages"].contains($0.path) }.map(\.path)
        let page = try XCTUnwrap(asked.firstIndex(of: list + "/messages"), "no older page was asked for: \(asked)")
        let anew = try XCTUnwrap(asked.lastIndex(of: list), "the list was not read again: \(asked)")
        XCTAssertLessThan(page, anew, "the page did not wait through it: \(asked)")
        XCTAssertEqual(asked.last, list + "/messages", "the reader is stuck at the top: \(asked)")
        try goUp(through: mark, label: "follow-started-over-up")
    }

    func testALongMessageFromAnotherDeviceIsFollowedAndSoIsTheReplyToIt() throws {
        try open()
        for round in 1...3 {
            let mark = "长\(round)-\(Int.random(in: 1000...9999))"
            say(long(mark), owner: true)
            sleep(4)
            try shot("follow-\(round)-long")
            XCTAssertTrue(endIsOnScreen(words("\(mark) 第 19 行")), "round \(round): stopped short of the end of the long message")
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

    /// More than once: it matters where the list was as each message came in.
    func testADragFromTheBottomIsNotPulledBackByWhatComesInDuringIt() throws {
        try open()
        let mark = "底-\(Int.random(in: 1000...9999))"
        say(long(mark))
        sleep(4)
        XCTAssertTrue(endIsOnScreen(words("\(mark) 第 19 行")))
        for round in 1...3 {
            let said = keepSaying("\(mark) 边写边来\(round)", in: conversation, times: 45)
            Thread.sleep(forTimeInterval: 0.6)
            drag(from: 0.35, to: 0.75, hold: 0.1)
            let letGo = try shown("边写边来")
            try shot("follow-drag-\(round)-let-go")
            wait(for: [said], timeout: 60)
            sleep(1)
            let after = try shown("边写边来")
            try shot("follow-drag-\(round)")
            let one = try XCTUnwrap(letGo.first, "round \(round): nothing to go by")
            let same = try XCTUnwrap(after.first { $0.words == one.words }, "round \(round): the reader was taken away from \(one.words)")
            XCTAssertEqual(same.y, one.y, accuracy: 4, "round \(round): \(one.words) moved")
            let last = words("\(mark) 边写边来\(round) 第 45 句")
            XCTAssertFalse(onScreen(last), "round \(round): the reader was pulled down")
            for _ in 1...8 where !onScreen(last) { app.swipeUp(velocity: .fast) }
            XCTAssertTrue(onScreen(last), "round \(round): never got back to the newest message")
            sleep(1)
        }
    }

    func testOpeningAtAnOlderMessageStaysThereWhileOthersComeIn() throws {
        try open()
        say("[去看那条旧消息](/thread/thread_demo_main?message=msg_demo_0003x)")
        // A message that is only a link reads as a link within a link.
        let link = app.links["去看那条旧消息"].firstMatch
        XCTAssertTrue(link.waitForExistence(timeout: 8))
        sleep(1)
        let mark = "同时来-\(Int.random(in: 1000...9999))"
        let said = keepSaying(mark, in: "thread_demo_main", times: 30)
        link.tap()
        wait(for: [said], timeout: 60)
        sleep(2)
        try shot("follow-older")
        XCTAssertTrue(onScreen(words("示例旧消息 4：")), "taken away from the message it was opened at")
        sleep(4)
        mock.call("POST", "dev/says", body: ["conversationId": "thread_demo_main", "text": mark + " 最后一句"])
        sleep(2)
        XCTAssertTrue(onScreen(words("示例旧消息 4：")), "taken away from the message it was opened at")
    }
}

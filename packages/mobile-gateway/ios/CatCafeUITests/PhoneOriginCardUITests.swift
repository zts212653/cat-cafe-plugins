import XCTest

/// F342 AC-A2: a run approval (F306) is answered on its origin card, a clash on an entity proposal (F260) is settled on
/// its card (`POST /dev/runtime-decisions`). Each case starts the app afresh: what one case leaves on the phone (a
/// decided card, a notice) is not the next case's starting point.
///
/// What the server answers is played by the mock as the server judges it (the card asked from, the revision read, a
/// live waiter, one terminal CAS). These cases check the phone's half: what it sends, that it reads back before it says
/// anything, and that it never sends an answer twice by itself.
final class PhoneOriginCardUITests: XCTestCase {
    private var app: XCUIApplication!
    private var mock: MockGateway!
    private var screenshotDir: String?

    private let run = "example-f306"
    private let clash = "example-f260"

    /// The whole request and every decision it lists, none picked; the one tapped goes with the card and revision read.
    func testARunApprovalIsAnsweredOnItsOriginCard() throws {
        try start(picture: "origin-00-cards")
        let card = try openRunCard()
        XCTAssertTrue(label("Command: pnpm test").exists, "the request's own description, in full")
        XCTAssertTrue(label("Working directory: /example/repo").exists, "the description is not cut to one line")
        XCTAssertTrue(label("Adds the rule `pnpm test` to the command rules.").exists, "a decision's own description")
        for (id, text) in [("accept", "允许一次"), ("acceptForSession", "本次会话允许"),
                           ("acceptWithExecpolicyAmendment", "允许并应用命令规则"), ("decline", "拒绝"),
                           ("cancel", "拒绝并停止本轮")] {
            let button = decision(id)
            must(button, 3, tag: "decision \(id)")
            XCTAssertEqual(button.label, text, "the card's own label for \(id)")
            XCTAssertFalse(button.isSelected, "nothing is picked for him")
        }
        shot("origin-01-open")

        decision("acceptForSession").tap()
        let posts = try waitForPosts(count: 1)
        let body = try XCTUnwrap(posts.first?["body"] as? [String: Any])
        XCTAssertEqual((body["response"] as? [String: Any])?["decisionId"] as? String, "acceptForSession")
        XCTAssertEqual(body["expectedRevision"] as? Int, 2, "the revision he was shown")
        XCTAssertEqual((body["cardRef"] as? [String: Any])?["blockId"] as? String, "example-runtime-block",
                       "the card he was shown, as read")
        XCTAssertEqual(posts.first?["result"] as? String, "answered")
        waitForGone(decision("accept"), message: "a decided card offers nothing more to press")
        must(label("Answered"), 8, tag: "the result read back from the host, in the desktop mailbox's word")
        XCTAssertFalse(label("Request handled.").exists, "the result line says it once, not the card again")
        sleep(1)
        shot("origin-02-answered")
        XCTAssertTrue(card.exists)
    }

    /// The desktop approves first; he then taps Decline on the phone. The phone's answer is refused, it reads back and
    /// shows what the host settled (Answered), never what he tapped; it does not send again.
    func testAnAnswerFromTheDesktopFirstIsReadBackNotResent() throws {
        try start()
        _ = try openRunCard()
        mock.call("POST", "dev/runtime-decisions/elsewhere", body: ["id": run])
        decision("decline").tap()
        must(label("Answered"), 8, tag: "the result the host settled")
        XCTAssertFalse(label("Declined").exists, "not the decision he tapped")
        XCTAssertFalse(label("Request handled.").exists, "the result line says it once")
        waitForGone(label("still waiting for you"), timeout: 3, message: "no line that contradicts the result")
        sleep(2)
        shot("origin-03-answered-elsewhere")
        let posts = try waitForPosts(count: 2)
        XCTAssertEqual(posts.map { $0["from"] as? String }, ["desktop", "phone"], "the phone sent once")
        XCTAssertEqual(posts.map { $0["result"] as? String }, ["answered", "stale"], "only the desktop's answer landed")
    }

    /// A 409 from a passing failure to verify the card leaves it waiting: the phone says it did not go through, and
    /// only his second tap sends again.
    func testAPassingVerificationFailureLeavesItWaiting() throws {
        try start(faults: ["unavailable": 1])
        _ = try openRunCard()
        decision("accept").tap()
        must(label("That did not go through; it is still waiting for you."), 8, tag: "still waiting, read back")
        waitUntilEnabled(decision("accept"), timeout: 5, message: "he can decide again")
        shot("origin-04-unavailable")
        sleep(2)
        XCTAssertEqual(try waitForPosts(count: 1).count, 1, "nothing is sent again by itself")
        decision("accept").tap()
        let posts = try waitForPosts(count: 2)
        XCTAssertEqual(posts.map { $0["result"] as? String }, ["unavailable", "answered"])
        waitForGone(decision("accept"), message: "the second answer landed")
    }

    /// The run stopped waiting: the card read again says the request expired; nothing says it still waits.
    func testTheRunStoppingWaitingIsReadBack() throws {
        try start(faults: ["waiterGone": true])
        _ = try openRunCard()
        decision("decline").tap()
        must(label("This request expired after the connection was lost."), 8, tag: "the card read again")
        must(label("Withdrawn"), 5, tag: "the item the host no longer lists, as the desktop mailbox says it")
        waitForGone(label("still waiting for you"), timeout: 3, message: "no line that contradicts the card")
        sleep(1)
        shot("origin-05-waiter-gone")
        XCTAssertEqual(try waitForPosts(count: 1).map { $0["result"] as? String }, ["transport_lost"])
    }

    /// The answer lands but its reply is lost: the phone reads back where it stands and does not send again.
    func testALostReplyIsReadBackNotResent() throws {
        try start(faults: ["loseReply": true])
        _ = try openRunCard()
        decision("cancel").tap()
        waitForGone(decision("cancel"), message: "read back as decided")
        must(label("Withdrawn"), 8, tag: "the item read back from the host, as the desktop mailbox says it")
        XCTAssertTrue(label("You cancelled this request.").exists, "the card says why it closed")
        sleep(3)
        shot("origin-06-reply-lost")
        let posts = try waitForPosts(count: 1)
        XCTAssertEqual(posts.count, 1, "sent once")
        XCTAssertEqual(posts.first?["result"] as? String, "cancelled_reply_lost")
    }

    /// A clash shows both sides; moving a name waits for a new main name, and the name goes as typed, trimmed.
    func testAClashIsSettledOnItsCard() throws {
        try start(picture: "conflict-00-cards")
        let card = element("todoNativeCard-F260-\(clash)")
        must(card, 15, tag: "F260 native card")
        XCTAssertTrue(label("This name already belongs to another entity").exists, "what kind of clash")
        XCTAssertTrue(label("Registered now").exists && label("Proposed").exists, "both sides")
        XCTAssertTrue(label("Aliases: Old Alias").exists, "the older entity's aliases")
        let correct = app.buttons["todoAction-\(clash)-resolve:correct"]
        let polysemy = app.buttons["todoAction-\(clash)-resolve:polysemy"]
        must(correct, 5, tag: "correct")
        waitUntilEnabled(polysemy, timeout: 8, message: "keeping both meanings needs no new name")
        XCTAssertFalse(correct.isEnabled, "moving the name waits for a new main name")
        shot("conflict-01-open")

        let field = app.textFields["conflictRename-\(clash)-concept:example-old"]
        must(field, 5, tag: "new main name")
        field.tap()
        field.typeText("  Example Name (old)  ")
        waitUntilEnabled(correct, timeout: 5, message: "a typed name opens it")
        shot("conflict-02-renamed")
        correct.tap()
        let post = try XCTUnwrap(try waitForPosts(count: 1).first)
        let body = try XCTUnwrap(post["body"] as? [String: Any])
        XCTAssertEqual(body["action"] as? String, "correct")
        XCTAssertEqual(body["fingerprint"] as? String, "example-fingerprint", "the clash he was shown")
        XCTAssertEqual((body["replacementCanonicalNames"] as? [String: String])?["concept:example-old"], "Example Name (old)")
        XCTAssertEqual(post["result"] as? String, "resolved")
        waitForGone(correct, message: "a settled clash offers nothing more to press")
    }

    // MARK: - Steps

    /// Starts the app paired, seeds the two cards and opens To-do. `picture` is taken once either card is drawn, before
    /// any check that needs this change: on a phone without it, that is the picture of how these cards looked.
    private func start(faults: [String: Any] = [:], picture: String? = nil) throws {
        let env = ProcessInfo.processInfo.environment
        guard let link = env["CATCAFE_PAIR_LINK"], !link.isEmpty else {
            throw XCTSkip("Start DevMock/mock_gateway.py and pass TEST_RUNNER_CATCAFE_PAIR_LINK.")
        }
        screenshotDir = env["CATCAFE_SCREENSHOT_DIR"]
        continueAfterFailure = false
        mock = try XCTUnwrap(MockGateway(link: link))
        app = XCUIApplication()
        app.launchEnvironment["CATCAFE_UI_LANGUAGE"] = "en"
        app.launch()
        if element("pairLinkField").waitForExistence(timeout: 5) { pair(with: link) }
        must(element("star-thread_demo_main"), 20, tag: "home")
        mock.call("POST", "dev/runtime-decisions", body: ["faults": faults])
        let openTodo = app.buttons["openTodoButton"]
        must(openTodo, 10, tag: "openTodoButton")
        openTodo.tap()
        must(element("todoTitle"), 10, tag: "todoTitle")
        guard let picture else { return }
        let drawn = ["todoNativeCard-F306-\(run)", "todoFallbackCard-\(run)", "todoNativeCard-F260-\(clash)",
                     "todoFallbackCard-\(clash)"].map(element)
        let deadline = Date().addingTimeInterval(15)
        while Date() < deadline && !drawn.contains(where: \.exists) { usleep(200_000) }
        sleep(2)
        shot(picture)
    }

    private func openRunCard() throws -> XCUIElement {
        let card = element("todoNativeCard-F306-\(run)")
        must(card, 15, tag: "F306 native card")
        waitUntilEnabled(decision("accept"), timeout: 8, message: "the card opens once the interaction is read")
        return card
    }

    private func decision(_ id: String) -> XCUIElement {
        app.buttons["todoAction-\(run)-decision:\(id)"]
    }

    /// What reached the gateway, once at least `count` posts have.
    private func waitForPosts(count: Int, timeout: TimeInterval = 8) throws -> [[String: Any]] {
        let deadline = Date().addingTimeInterval(timeout)
        var posts: [[String: Any]] = []
        while Date() < deadline {
            posts = (mock.call("GET", "dev/decision-ways") as? [String: Any])?["posts"] as? [[String: Any]] ?? []
            if posts.count >= count { return posts }
            usleep(200_000)
        }
        XCTFail("expected \(count) posts, got \(posts.count)")
        return posts
    }

    private func label(_ text: String) -> XCUIElement {
        app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", text)).firstMatch
    }

    private func pair(with link: String) {
        guard let url = URL(string: link) else { return }
        app.open(url)
        let connect = app.buttons["pairConnect"]
        let deadline = Date().addingTimeInterval(6)
        while Date() < deadline {
            if element("star-thread_demo_main").exists { return }
            if connect.exists && connect.isEnabled {
                connect.tap()
                return
            }
            usleep(200_000)
        }
    }

    private func element(_ id: String) -> XCUIElement {
        app.descendants(matching: .any).matching(identifier: id).firstMatch
    }

    private func must(_ el: XCUIElement, _ timeout: TimeInterval, tag: String, file: StaticString = #filePath, line: UInt = #line) {
        XCTAssertTrue(el.waitForExistence(timeout: timeout), "Expected \(tag) within \(timeout)s", file: file, line: line)
    }

    private func waitUntilEnabled(_ el: XCUIElement, timeout: TimeInterval, message: String, file: StaticString = #filePath, line: UInt = #line) {
        let deadline = Date().addingTimeInterval(timeout)
        while Date() < deadline {
            if el.exists && el.isEnabled { return }
            usleep(150_000)
        }
        XCTAssertTrue(el.isEnabled, message, file: file, line: line)
    }

    private func waitForGone(_ el: XCUIElement, timeout: TimeInterval = 8, message: String, file: StaticString = #filePath, line: UInt = #line) {
        let deadline = Date().addingTimeInterval(timeout)
        while Date() < deadline {
            if !el.exists { return }
            usleep(150_000)
        }
        XCTAssertFalse(el.exists, message, file: file, line: line)
    }

    private func shot(_ name: String) {
        guard let dir = screenshotDir, !dir.isEmpty else { return }
        let url = URL(fileURLWithPath: dir).appendingPathComponent("\(name).png")
        try? FileManager.default.createDirectory(atPath: dir, withIntermediateDirectories: true)
        try? XCUIScreen.main.screenshot().pngRepresentation.write(to: url)
    }
}

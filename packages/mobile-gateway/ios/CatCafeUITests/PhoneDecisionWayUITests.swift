import XCTest

/// F342 AC-A2: kinds the phone has no card of its own for are decided by their way (`POST /dev/decision-ways`).
/// A thread handover shows its original card's full text and the other threads' tasks it can bring, none picked; the
/// approve sends exactly the picked ones. An F321 correction is approved or rejected as listed.
final class PhoneDecisionWayUITests: XCTestCase {
    private var app: XCUIApplication!
    private var mock: MockGateway!
    private var screenshotDir: String?

    private let handover = "example-thread-handover"
    private let correction = "example-f321"

    func testKindsWithoutTheirOwnCardAreDecidedByTheirWay() throws {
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

        mock.call("POST", "dev/decision-ways")
        let openTodo = app.buttons["openTodoButton"]
        must(openTodo, 10, tag: "openTodoButton")
        openTodo.tap()
        must(element("todoTitle"), 10, tag: "todoTitle")

        let handoverCard = element("todoNativeCard-thread-handover-\(handover)")
        let fallback = element("todoFallbackCard-\(handover)")
        _ = handoverCard.waitForExistence(timeout: 15) || fallback.waitForExistence(timeout: 2)
        sleep(1)
        shot("decision-way-01-cards")
        must(handoverCard, 2, tag: "handover native card")

        // The full text is the original card's, as the desktop mailbox shows it.
        XCTAssertTrue(label("Hand this conversation to example-new-cat").exists, "title from the original card")
        XCTAssertTrue(label("The example cat is stepping back from this conversation.").exists, "body from the original card")

        // The group counts what still waits, as the desktop mailbox does.
        let waitingCount = element("todoGroupCount-decisions")
        must(waitingCount, 5, tag: "decisions count")
        XCTAssertEqual(waitingCount.label, "2", "both cards wait")

        let approve = app.buttons["todoAction-\(handover)-approve"]
        must(approve, 5, tag: "handover approve")
        waitUntilEnabled(approve, timeout: 8, message: "approve opens once the status read names this proposal")

        // Other threads' tasks start folded and unpicked; pick one.
        let tasks = element("otherThreadTasks-\(handover)")
        must(tasks, 5, tag: "other threads' tasks")
        tasks.tap()
        let taskB = element("otherThreadTask-example-task-b")
        must(taskB, 5, tag: "task B row")
        XCTAssertTrue(label("Example task A").exists, "every task the read lists is offered")
        XCTAssertTrue(
            label("example-new-cat will need to re-register it").exists,
            "a task with an entrusted deployment wait says the new cat registers it again, as on the desktop"
        )
        taskB.tap()
        sleep(1)
        shot("decision-way-02-handover-picked")

        // Show only this kind, then decide its last waiting card: the menu has to stay so the other kinds come back.
        let kindFilter = app.buttons["todoKindFilter"]
        must(kindFilter, 5, tag: "kind filter")
        kindFilter.tap()
        let handoverKind = app.buttons["New owner (1)"]
        must(handoverKind, 5, tag: "handover kind in the menu")
        handoverKind.tap()

        approve.tap()
        let handoverPost = try waitForPost(producer: "thread-handover", id: handover)
        XCTAssertEqual(handoverPost["verb"] as? String, "approve")
        XCTAssertEqual(
            (handoverPost["body"] as? [String: Any])?["includeTaskIds"] as? [String], ["example-task-b"],
            "exactly the picked task comes along"
        )
        waitForLabel(waitingCount, "1", message: "the approved card keeps its place with its result line but no longer waits")
        XCTAssertTrue(kindFilter.waitForExistence(timeout: 3), "the kind menu stays while a kind is chosen, as the way back")
        kindFilter.tap()
        let allKinds = app.buttons["All kinds"]
        must(allKinds, 5, tag: "all kinds in the menu")
        allKinds.tap()

        let correctionCard = element("todoNativeCard-F321-\(correction)")
        must(correctionCard, 10, tag: "F321 native card")
        XCTAssertTrue(label("The date in the summary is a day late.").exists, "the proposal's own reason")
        let reject = app.buttons["todoAction-\(correction)-reject"]
        must(reject, 5, tag: "F321 reject")
        waitUntilEnabled(reject, timeout: 8, message: "a verdict kind needs no read to decide")
        shot("decision-way-03-correction")
        reject.tap()
        let correctionPost = try waitForPost(producer: "F321", id: correction)
        XCTAssertEqual(correctionPost["verb"] as? String, "reject")
    }

    private func waitForPost(producer: String, id: String, timeout: TimeInterval = 8) throws -> [String: Any] {
        let deadline = Date().addingTimeInterval(timeout)
        while Date() < deadline {
            let posts = (mock.call("GET", "dev/decision-ways") as? [String: Any])?["posts"] as? [[String: Any]] ?? []
            if let post = posts.first(where: { $0["producer"] as? String == producer && $0["id"] as? String == id }) {
                return post
            }
            usleep(200_000)
        }
        return try XCTUnwrap(nil as [String: Any]?, "no decision reached the gateway for \(producer)/\(id)")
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

    private func waitForLabel(_ el: XCUIElement, _ text: String, timeout: TimeInterval = 5, message: String, file: StaticString = #filePath, line: UInt = #line) {
        let deadline = Date().addingTimeInterval(timeout)
        while Date() < deadline {
            if el.exists && el.label == text { return }
            usleep(150_000)
        }
        XCTAssertEqual(el.label, text, message, file: file, line: line)
    }

    private func shot(_ name: String) {
        guard let dir = screenshotDir, !dir.isEmpty else { return }
        let url = URL(fileURLWithPath: dir).appendingPathComponent("\(name).png")
        try? FileManager.default.createDirectory(atPath: dir, withIntermediateDirectories: true)
        try? XCUIScreen.main.screenshot().pngRepresentation.write(to: url)
    }
}

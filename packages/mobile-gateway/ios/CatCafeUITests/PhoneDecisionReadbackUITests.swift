import XCTest

/// After a decision is sent, the phone confirms it with two reads: the original record (for the card's proof) and the
/// item by id (the judge of the outcome). On the phone each round trip to the Mac takes most of a second, so the two
/// go out together. Here the original record answers 3 s late; the by-id read must not wait for it.
final class PhoneDecisionReadbackUITests: XCTestCase {
    private var app: XCUIApplication!
    private var mock: MockGateway!

    private let handover = "example-thread-handover"
    private let originalDelayMs = 3000

    func testBothConfirmReadsGoOutTogether() throws {
        let env = ProcessInfo.processInfo.environment
        guard let link = env["CATCAFE_PAIR_LINK"], !link.isEmpty else {
            throw XCTSkip("Start DevMock/mock_gateway.py and pass TEST_RUNNER_CATCAFE_PAIR_LINK.")
        }
        continueAfterFailure = false
        let mock = try XCTUnwrap(MockGateway(link: link))
        self.mock = mock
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
        must(element("todoNativeCard-thread-handover-\(handover)"), 15, tag: "handover native card")
        let approve = app.buttons["todoAction-\(handover)-approve"]
        must(approve, 5, tag: "handover approve")
        waitUntilEnabled(approve, timeout: 8, message: "approve opens once the status read names this proposal")
        let waitingCount = element("todoGroupCount-decisions")
        must(waitingCount, 5, tag: "decisions count")
        XCTAssertEqual(waitingCount.label, "2", "both cards wait")

        addTeardownBlock { _ = mock.call("POST", "dev/approval-read-delay", body: ["ms": 0]) }
        mock.call("POST", "dev/approval-read-delay", body: ["ms": originalDelayMs])
        let since = lastSeq()
        approve.tap()

        let (original, byId) = try waitForConfirmReads(since: since, timeout: 15)
        let originalAt = try XCTUnwrap(original["at"] as? Double)
        let byIdAt = try XCTUnwrap(byId["at"] as? Double)
        // One after the other, the by-id read comes only once the original record has answered, 3 s later.
        XCTAssertLessThan(
            abs(byIdAt - originalAt), 1.5,
            "the by-id read goes out while the original record is still being read (it answers \(originalDelayMs) ms late)"
        )
        waitForLabel(waitingCount, "1", timeout: 10, message: "the by-id read still settles the card")
    }

    /// The first original-record read and the first by-id read of the handover after the tap. DevMock's request log
    /// does not list the approve itself; only a decision's confirmation reads this item by id.
    private func waitForConfirmReads(since: Int, timeout: TimeInterval) throws -> ([String: Any], [String: Any]) {
        let originalPath = "/v1/approvals/thread-handover/\(handover)"
        let byIdPath = "/v1/todo/items/decision:approval:thread-handover:\(handover)"
        let deadline = Date().addingTimeInterval(timeout)
        while Date() < deadline {
            let gets = requests(since: since).filter { $0["method"] as? String == "GET" }
            if let original = gets.first(where: { path($0) == originalPath }),
               let byId = gets.first(where: { path($0) == byIdPath }) {
                return (original, byId)
            }
            usleep(200_000)
        }
        return try XCTUnwrap(nil as ([String: Any], [String: Any])?, "the phone did not make both confirm reads")
    }

    private func requests(since: Int) -> [[String: Any]] {
        (mock.call("GET", "dev/requests?since=\(since)") as? [String: Any])?["requests"] as? [[String: Any]] ?? []
    }

    private func lastSeq() -> Int {
        requests(since: 0).compactMap { $0["seq"] as? Int }.max() ?? 0
    }

    private func path(_ request: [String: Any]) -> String {
        let raw = request["path"] as? String ?? ""
        return raw.removingPercentEncoding ?? raw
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
}

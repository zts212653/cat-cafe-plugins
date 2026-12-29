import XCTest

/// When an approved taste card fails to save in the background and returns to To-do, it explains why in red above the
/// action buttons (in English even on the Chinese UI), while a clean taste card renders no extra line.
///
///   python3 DevMock/mock_gateway.py
///   TEST_RUNNER_CATCAFE_PAIR_LINK='catcafe://pair?...' xcodebuild test -only-testing:CatCafeUITests/PhoneTasteWriteFailureUITests ...
final class PhoneTasteWriteFailureUITests: XCTestCase {
    private let app = XCUIApplication()
    private var mock: MockGateway!
    private var env: [String: String] { ProcessInfo.processInfo.environment }

    private let notSavedId = "taste_demo_not_saved"
    private let cleanId = "taste_demo_clean"
    private let sourceChangedId = "taste_demo_source_changed"

    func testFailedTasteShowsRedReasonAboveButtonsAndCleanTasteDoesNot() throws {
        try openTasteInbox()

        // 1. Returned taste card with `not_saved`: English explanation above the Approve button even in Chinese UI.
        let notSavedCard = element("todoNativeCard-F221-\(notSavedId)")
        let notSavedApprove = app.buttons["todoAction-\(notSavedId)-approve"]
        wait(notSavedCard, seconds: 15)
        wait(notSavedApprove, seconds: 15)
        waitEnabled(notSavedApprove, seconds: 10)

        let notSavedFailure = element("todoF221WriteFailure-\(notSavedId)")
        XCTAssertTrue(
            notSavedFailure.waitForExistence(timeout: 6),
            "Returned F221 card with writeFailure.not_saved must show the red explanation line"
        )
        XCTAssertEqual(
            notSavedFailure.label,
            "You approved this, but it couldn't be saved. Approve again to retry."
        )
        XCTAssertLessThanOrEqual(
            notSavedFailure.frame.maxY,
            notSavedApprove.frame.minY + 1,
            "Write-failure explanation must sit above the action buttons"
        )

        // 2. Clean taste card without `writeFailure`: no failure line and no blank row.
        let cleanCard = element("todoNativeCard-F221-\(cleanId)")
        let cleanApprove = app.buttons["todoAction-\(cleanId)-approve"]
        wait(cleanCard, seconds: 10)
        wait(cleanApprove, seconds: 10)
        XCTAssertFalse(
            element("todoF221WriteFailure-\(cleanId)").exists,
            "Clean F221 card without writeFailure must not render a write-failure line"
        )
        let cleanTexts = cleanCard.staticTexts.allElementsBoundByIndex.map(\.label)
        XCTAssertFalse(cleanTexts.contains(where: { $0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }),
                       "Clean F221 card must not render an empty text row")

        try shot("taste-write-failure-zh")

        // 3. Returned taste card with `source_changed`: shows its English explanation above its buttons.
        let sourceApprove = app.buttons["todoAction-\(sourceChangedId)-approve"]
        reveal(sourceApprove)
        let sourceFailure = element("todoF221WriteFailure-\(sourceChangedId)")
        XCTAssertTrue(
            sourceFailure.waitForExistence(timeout: 6),
            "Returned F221 card with writeFailure.source_changed must show the red explanation line"
        )
        XCTAssertEqual(
            sourceFailure.label,
            "You approved this, but the taste it corrects has changed since, so nothing was saved. Reject it, or ask for a new one."
        )
        XCTAssertLessThanOrEqual(
            sourceFailure.frame.maxY,
            sourceApprove.frame.minY + 1,
            "source_changed explanation must sit above the action buttons"
        )

        // 4. Approving the returned card again succeeds and clears the stale red failure line in place.
        revealUp(notSavedApprove)
        let seqBefore = mock.lastSeq()
        notSavedApprove.tap()
        let approved = expectation(for: NSPredicate { _, _ in
            self.mock.requests(since: seqBefore).contains {
                $0.method == "POST"
                    && $0.path == "/v1/taste-proposals/\(self.notSavedId)/approve"
                    && ($0.body?["decisionDigest"] as? String) == "sha256:demo_taste_not_saved"
            }
        }, evaluatedWith: nil)
        XCTAssertEqual(XCTWaiter().wait(for: [approved], timeout: 10), .completed, "Returned F221 card must remain approvable")
        let cleared = expectation(for: NSPredicate(format: "exists == false"), evaluatedWith: notSavedFailure)
        XCTAssertEqual(XCTWaiter().wait(for: [cleared], timeout: 8), .completed, "Write-failure line must disappear once approved")
    }

    // MARK: Helpers

    private func openTasteInbox() throws {
        continueAfterFailure = false
        guard let link = env["CATCAFE_PAIR_LINK"], !link.isEmpty else { throw XCTSkip("Requires the local DevMock") }
        mock = try XCTUnwrap(MockGateway(link: link))
        mock.call("POST", "dev/taste-write-failure")
        app.launchArguments = ["-AppleLanguages", "(zh-Hans,en)", "-AppleLocale", "zh_CN"]
        app.launchEnvironment["CATCAFE_UI_LANGUAGE"] = "zh"
        app.launch()
        let field = element("pairLinkField")
        if field.waitForExistence(timeout: 4) {
            app.open(try XCTUnwrap(URL(string: link)))
            if app.buttons["pairConnect"].waitForExistence(timeout: 5) { app.buttons["pairConnect"].tap() }
        }
        wait(element("star-thread_demo_main"), seconds: 20)
        app.buttons["openTodoButton"].tap()
    }

    private func reveal(_ e: XCUIElement, file: StaticString = #filePath, line: UInt = #line) {
        for _ in 0..<8 where !(e.exists && e.isHittable) {
            let from = app.coordinate(withNormalizedOffset: CGVector(dx: 0.96, dy: 0.72))
            from.press(forDuration: 0.05, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.96, dy: 0.35)), withVelocity: .slow, thenHoldForDuration: 0.2)
        }
        XCTAssertTrue(e.exists && e.isHittable, "never came into view: \(e)", file: file, line: line)
    }

    private func revealUp(_ e: XCUIElement, file: StaticString = #filePath, line: UInt = #line) {
        for _ in 0..<8 where !(e.exists && e.isHittable) {
            let from = app.coordinate(withNormalizedOffset: CGVector(dx: 0.96, dy: 0.35))
            from.press(forDuration: 0.05, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.96, dy: 0.72)), withVelocity: .slow, thenHoldForDuration: 0.2)
        }
        XCTAssertTrue(e.exists && e.isHittable, "never came back into view: \(e)", file: file, line: line)
    }

    private func element(_ id: String) -> XCUIElement {
        app.descendants(matching: .any).matching(identifier: id).firstMatch
    }

    private func wait(_ e: XCUIElement, seconds: TimeInterval = 12, file: StaticString = #filePath, line: UInt = #line) {
        XCTAssertTrue(e.waitForExistence(timeout: seconds), "Expected \(e)", file: file, line: line)
    }

    private func waitEnabled(_ e: XCUIElement, seconds: TimeInterval = 10, file: StaticString = #filePath, line: UInt = #line) {
        let ready = expectation(for: NSPredicate(format: "isEnabled == true"), evaluatedWith: e)
        XCTAssertEqual(XCTWaiter().wait(for: [ready], timeout: seconds), .completed, "Expected \(e) to become enabled", file: file, line: line)
    }

    private func shot(_ label: String) throws {
        guard let directory = env["CATCAFE_SCREENSHOT_DIR"] else { return }
        let file = URL(fileURLWithPath: directory).appendingPathComponent(label + ".png")
        try XCUIScreen.main.screenshot().pngRepresentation.write(to: file)
    }
}

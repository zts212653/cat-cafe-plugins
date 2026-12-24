import XCTest

/// A video turns with the phone only while it plays full screen, in both players: the work viewer's own player and a
/// `<video>` on a cat's page. Leaving full screen stands the app back up, and the pages themselves never turn.
///
/// Needs DevMock running (`TEST_RUNNER_CATCAFE_PAIR_LINK`); screenshots go to `CATCAFE_SCREENSHOT_DIR` when set.
/// How upright the app is gets read from its window's frame, and the frames go into the log next to each check.
final class PhoneVideoLandscapeUITests: XCTestCase {
    private var app: XCUIApplication!
    private var screenshotDir: String?

    private let videoRef = "work:" + String(repeating: "cc33", count: 16)
    private let pageRef = "work:" + String(repeating: "ee55", count: 16)

    override func tearDown() {
        XCUIDevice.shared.orientation = .portrait
        super.tearDown()
    }

    func testVideoTurnsOnlyWhileFullScreen() throws {
        let env = ProcessInfo.processInfo.environment
        guard let link = env["CATCAFE_PAIR_LINK"], !link.isEmpty else {
            throw XCTSkip("Start DevMock/mock_gateway.py and pass TEST_RUNNER_CATCAFE_PAIR_LINK.")
        }
        screenshotDir = env["CATCAFE_SCREENSHOT_DIR"]
        // Keep going past a failed check so every picture of the walk still gets taken.
        continueAfterFailure = true
        XCUIDevice.shared.orientation = .portrait
        app = XCUIApplication()
        app.launch()
        if element("pairLinkField").waitForExistence(timeout: 5) { pair(with: link) }
        must(element("star-thread_demo_main"), 20, tag: "home")

        // Home stays upright with the phone on its side.
        turn(.landscapeLeft)
        expect(upright: true, "home, phone on its side")
        shot("landscape-01-home-phone-sideways")
        turn(.portrait)

        // --- The work viewer's own player ---
        app.buttons["tabWorks"].tap()
        must(element("worksTab"), 8)
        must(element("workRow-\(videoRef)"), 10)
        element("workRow-\(videoRef)").tap()
        must(element("workViewer"), 8)
        must(element("workVideoPlayButton"), 8)
        app.buttons["workVideoPlayButton"].tap()
        sleep(2)

        // Playing in the page, not full screen: still upright. (The mock's clip is 4 seconds, so by the time we reach for
        // the full-screen button it has stopped, and a stopped player keeps its buttons up; a playing one hides them
        // after a moment, sooner than a busy machine finds and presses one.)
        turn(.landscapeLeft)
        expect(upright: true, "native player in the page, phone on its side")
        turn(.portrait)

        XCTAssertTrue(enterNativeFullScreen(), "found the player's full-screen button")
        sleep(2)
        shot("landscape-02-native-full-screen-upright")
        turn(.landscapeLeft)
        expect(upright: false, "native player full screen, phone on its side")
        shot("landscape-03-native-full-screen-sideways")

        XCTAssertTrue(leaveFullScreen(), "left the native player's full screen")
        must(element("workViewer"), 8)
        XCTAssertFalse(element("workVideoPlayButton").exists, "the player is still in the page, not back to its cover")
        expect(upright: true, "native player back in the page, phone still on its side")
        shot("landscape-04-native-back-upright")
        turn(.portrait)
        app.buttons["workViewerClose"].tap()
        must(element("worksTab"), 8)

        // --- A <video> on a cat's page ---
        app.buttons["worksFilter-html"].tap()
        must(element("workRow-\(pageRef)"), 10)
        element("workRow-\(pageRef)").tap()
        must(element("workViewer"), 8)
        let play = app.webViews.buttons["全屏看"]
        must(play, 15, tag: "pageVideoPlay")
        play.tap()
        sleep(3)
        shot("landscape-05-page-video-full-screen-upright")
        turn(.landscapeLeft)
        expect(upright: false, "page video full screen, phone on its side")
        shot("landscape-06-page-video-full-screen-sideways")

        XCTAssertTrue(leaveFullScreen(), "left the page video's full screen")
        must(element("workViewer"), 8)
        expect(upright: true, "page back, phone still on its side")
        shot("landscape-07-page-back-upright")

        // The page swaps in a new video while the old one plays full screen: WebKit closes full screen and tells only the
        // old element, which has already left the page. The app has to stand up all the same.
        // Pressed upright and turned afterwards, like 「全屏看」 above: the full screen has to be sideways before the swap,
        // or there is nothing for the app to stand back up from. The page swaps 7 s after full screen begins.
        turn(.portrait)
        let swap = app.webViews.buttons["全屏后换片"]
        must(swap, 8, tag: "pageVideoSwap")
        swap.tap()
        sleep(1)
        turn(.landscapeLeft)
        expect(upright: false, "page video full screen before the swap, phone on its side")
        shot("landscape-07b-page-video-before-swap")
        sleep(6)
        must(element("workViewer"), 8)
        expect(upright: true, "page swapped its video in full screen, phone still on its side")
        shot("landscape-07c-page-after-swap-upright")
        turn(.portrait)
        app.buttons["workViewerClose"].tap()
        must(element("worksTab"), 8)

        // A conversation stays upright too.
        app.buttons["tabHome"].tap()
        must(element("star-thread_demo_main"), 8)
        element("star-thread_demo_main").tap()
        must(element("composerField"), 10)
        turn(.landscapeLeft)
        expect(upright: true, "conversation, phone on its side")
        shot("landscape-08-conversation-phone-sideways")
        turn(.portrait)
    }

    // MARK: - Full screen

    /// The player's own full-screen button. If its controls are hidden, a tap on the picture brings them up; a tap while
    /// they are up would hide them again, so look before tapping.
    private func enterNativeFullScreen() -> Bool {
        let enter = NSPredicate(format: "label CONTAINS[c] 'full screen' OR label CONTAINS[c] 'fullscreen' OR label CONTAINS '全屏'")
        return pressPlayerButton(enter, picture: CGVector(dx: 0.5, dy: 0.42))
    }

    /// Full screen's close button (the app's own buttons are named `work…` and are left alone); a swipe down if none.
    private func leaveFullScreen() -> Bool {
        let names = ["Done", "Close", "Dismiss", "完成", "关闭", "退出全屏"].map { "label ==[c] '\($0)'" }
        let close = NSPredicate(format: "(\(names.joined(separator: " OR ")) OR label CONTAINS[c] 'exit full') AND NOT (identifier BEGINSWITH 'work')")
        if pressPlayerButton(close, picture: CGVector(dx: 0.5, dy: 0.5)) {
            sleep(2)
            return true
        }
        app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.3))
            .press(forDuration: 0.05, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.95)))
        sleep(2)
        return element("workViewer").exists
    }

    private func pressPlayerButton(_ predicate: NSPredicate, picture: CGVector) -> Bool {
        let button = app.buttons.matching(predicate).firstMatch
        for _ in 0..<4 {
            if button.waitForExistence(timeout: 3), button.isHittable {
                button.tap()
                return true
            }
            app.coordinate(withNormalizedOffset: picture).tap()
        }
        print("no player button matching \(predicate) among:\n\(app.buttons.debugDescription)")
        return false
    }

    // MARK: - Orientation

    private func turn(_ orientation: UIDeviceOrientation) {
        XCUIDevice.shared.orientation = orientation
        sleep(2)
    }

    /// Upright means the app's window is taller than wide. Waits out the turn before deciding.
    private func expect(upright: Bool, _ what: String, file: StaticString = #filePath, line: UInt = #line) {
        let window = app.windows.firstMatch
        var frame = window.frame
        let deadline = Date().addingTimeInterval(5)
        while (frame.height > frame.width) != upright, Date() < deadline {
            usleep(250_000)
            frame = window.frame
        }
        print("orientation check — \(what): window \(Int(frame.width))×\(Int(frame.height)), expected \(upright ? "upright" : "sideways")")
        XCTAssertEqual(frame.height > frame.width, upright, "\(what): window \(frame.size)", file: file, line: line)
    }

    // MARK: - Helpers

    private func pair(with link: String) {
        if let url = URL(string: link) {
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
            if element("star-thread_demo_main").exists { return }
        }
        let field = element("pairLinkField")
        must(field, 5, tag: "pairLinkField")
        field.tap()
        field.typeText(link)
        let connect = app.buttons["pairConnect"]
        must(connect, 5, tag: "pairConnect")
        connect.tap()
    }

    private func element(_ id: String) -> XCUIElement {
        app.descendants(matching: .any)[id]
    }

    private func must(_ el: XCUIElement, _ timeout: TimeInterval, tag: String? = nil, file: StaticString = #filePath, line: UInt = #line) {
        if !el.waitForExistence(timeout: timeout) {
            shot("fail-missing-\(tag ?? el.identifier)")
            XCTFail("missing element: \(el)", file: file, line: line)
        }
    }

    private func shot(_ name: String) {
        guard let dir = screenshotDir, !dir.isEmpty else { return }
        try? FileManager.default.createDirectory(atPath: dir, withIntermediateDirectories: true)
        let url = URL(fileURLWithPath: dir).appendingPathComponent("\(name).png")
        try? XCUIScreen.main.screenshot().pngRepresentation.write(to: url)
    }
}

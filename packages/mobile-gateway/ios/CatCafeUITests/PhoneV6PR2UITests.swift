import XCTest

/// End-to-end UI tests for PR2 (v6 Screens 6, 7, 8 + conversation rename & tappable work cards).
/// Also captures 390pt screenshots into `CATCAFE_SCREENSHOT_DIR` when set.
final class PhoneV6PR2UITests: XCTestCase {
    private var app: XCUIApplication!
    private var mock: MockGateway!
    private var screenshotDir: String?

    private let htmlRef = "work:" + String(repeating: "aa11", count: 16)
    private let vidRef = "work:" + String(repeating: "cc33", count: 16)

    func testPR2WorksViewerTasksAndRenameJourney() throws {
        let env = ProcessInfo.processInfo.environment
        guard let link = env["CATCAFE_PAIR_LINK"], !link.isEmpty else {
            throw XCTSkip("Start DevMock/mock_gateway.py and pass TEST_RUNNER_CATCAFE_PAIR_LINK.")
        }
        screenshotDir = env["CATCAFE_SCREENSHOT_DIR"]
        continueAfterFailure = false
        mock = try XCTUnwrap(MockGateway(link: link))
        app = XCUIApplication()
        // The shared copy follows the device language; this suite asserts the Chinese words.
        app.launchArguments = ["-AppleLanguages", "(zh-Hans,en)", "-AppleLocale", "zh_CN"]
        app.launch()

        if element("pairLinkField").waitForExistence(timeout: 5) {
            pair(with: link)
        }
        must(element("star-thread_demo_main"), 20, tag: "home")
        must(element("bottomTabBar"), 5, tag: "bottomTabBar")

        // --- 1. Screen 7: Works Tab, filters & search ---
        app.buttons["tabWorks"].tap()
        must(element("worksTab"), 8)
        let htmlRow = element("workRow-\(htmlRef)")
        must(htmlRow, 10)
        must(element("workRow-\(vidRef)"), 5)
        sleep(1)
        shot("pr2-01-works-tab")

        // Filter to HTML works only.
        app.buttons["worksFilter-html"].tap()
        must(htmlRow, 8)
        XCTAssertFalse(element("workRow-\(vidRef)").waitForExistence(timeout: 2), "video work hidden under html filter")
        shot("pr2-02-works-filter-html")

        // Back to recent.
        app.buttons["worksFilter-recent"].tap()
        must(element("workRow-\(vidRef)"), 8)

        // --- 2. Screen 8: Video work shows cover first and NEVER auto-downloads /content ---
        let seqBeforeVideo = mock.requests().last?.seq ?? 0
        element("workRow-\(vidRef)").tap()
        must(element("workViewer"), 8)
        must(element("workVideoPlayButton"), 8)
        sleep(1)
        let afterVideoOpen = mock.requests(since: seqBeforeVideo)
        let autoFetchedVideo = afterVideoOpen.contains {
            $0.path.contains(vidRef) && $0.path.hasSuffix("/content")
        }
        XCTAssertFalse(autoFetchedVideo, "opening a video work must not auto-download video content before Play is tapped")
        shot("pr2-05-work-viewer-video")
        app.buttons["workViewerClose"].tap()
        must(element("worksTab"), 8)

        // --- 3. Screen 8: HTML work with revision menu, red pins, annotations sheet & bottom chat bar ---
        htmlRow.tap()
        must(element("workViewer"), 8)
        must(element("workRevisionMenu"), 8)
        must(element("workPinsBadge"), 8)
        must(element("workBottomChatBar"), 5)
        sleep(1)
        shot("pr2-03-work-viewer-html")

        // Open annotations list sheet and verify 2 seeded annotations are visible.
        app.buttons["workPinsBadge"].tap()
        must(app.staticTexts["All comments (2)"], 6)
        sleep(1)
        shot("pr2-04-work-annotations")
        let annDone = app.buttons["annotationsDone"]
        must(annDone, 5)
        annDone.tap()
        must(element("workViewer"), 6)

        // --- 3b. Real WKWebView text selection -> .context edit menu 「批注」 -> unified Note Paper -> stage -> reopen & tap pin #3 -> 「Quote to chat」 ---
        let annotateMenu = selectAndFindEditMenuAction("批注", on: anchorWord(tag: "webview-catcafe"))
        must(annotateMenu, 6, tag: "editmenu-annotate")
        annotateMenu.tap()

        let annInput = element("workNotePaperInput").firstMatch
        must(annInput, 6, tag: "workNotePaperInput")
        annInput.tap()
        annInput.typeText("Real selection note")
        let seqBeforeAnn = mock.requests().last?.seq ?? 0
        app.buttons["workNotePaperStage"].firstMatch.tap()
        must(element("workViewer"), 8)
        sleep(1)
        let annPost = mock.requests(since: seqBeforeAnn).first {
            $0.method == "POST" && $0.path.contains(htmlRef) && $0.path.hasSuffix("/annotations")
        }
        XCTAssertNotNil(annPost, "saving annotation from WKWebView selection must POST /annotations")
        XCTAssertEqual(annPost?.body?["quote"] as? String, "CatCafe")
        XCTAssertEqual(annPost?.body?["body"] as? String, "Real selection note")

        // Close and reopen HTML work -> verify red pin #3 renders in DOM and tapping it opens the unified Note Paper.
        app.buttons["workViewerClose"].tap()
        must(element("worksTab"), 8)
        htmlRow.tap()
        must(element("workViewer"), 8)
        let pin3 = app.webViews.buttons["第 3 处"].firstMatch
        must(pin3, 10, tag: "webview-pin3")
        pin3.tap()
        must(element("workNotePaper"), 6, tag: "pin3-paper")
        let pin3Input = element("workNotePaperInput").firstMatch
        must(pin3Input, 6, tag: "pin3-detail")
        let pin3Val = (pin3Input.value as? String) ?? ""
        XCTAssertTrue(pin3Val.contains("Real selection note"), "tapping held pin #3 must open its editable Note Paper; saw '\(pin3Val)'")
        let paperClose = app.buttons["workNotePaperClose"].firstMatch
        must(paperClose, 5)
        paperClose.tap()
        must(element("workViewer"), 6)

        // Select text again -> tap 「Quote to chat」 in .context menu -> opens bottom chat sheet with work quote pre-filled.
        let quoteMenu = selectAndFindEditMenuAction("Quote to chat", on: anchorWord(tag: "webview-catcafe-quote"))
        must(quoteMenu, 6, tag: "editmenu-quote")
        quoteMenu.tap()

        let collapseBtn = app.buttons["workChatCollapse"].firstMatch
        must(collapseBtn, 8)
        let sheetComposer = element("composerField").firstMatch
        must(sheetComposer, 6)
        let composerVal = (sheetComposer.value as? String) ?? ""
        XCTAssertTrue(composerVal.contains("CatCafe"), "「引用到对话」 must insert selected quote into bottom chat composer; saw '\(composerVal)'")
        sleep(1)
        shot("pr2-06-work-bottom-chat")
        collapseBtn.tap()

        // Close Screen 8 -> returns straight back to Works tab.
        app.buttons["workViewerClose"].tap()
        must(element("worksTab"), 8)

        // --- 4. Screen 5: Conversation work card tap + Rename + Tasks sheet ---
        app.buttons["tabHome"].tap()
        must(element("star-thread_demo_main"), 8)
        element("star-thread_demo_main").tap()
        let workCard = element("messageWork-\(htmlRef)")
        must(workCard, 12)
        sleep(1)
        shot("pr2-07-conversation-work-card")

        // Tap chat work card -> opens Screen 8 -> close returns to conversation.
        workCard.tap()
        must(element("workViewer"), 8)
        app.buttons["workViewerClose"].tap()
        must(workCard, 8)

        // Open `⋯` menu -> 「重命名」 and verify PATCH /v1/conversations/:id.
        let moreBtn = app.buttons["conversationMore"]
        must(moreBtn, 6)
        let seqBeforeRename = mock.requests().last?.seq ?? 0
        moreBtn.tap()
        let renameBtn = app.buttons["重命名对话"]
        must(renameBtn, 5)
        renameBtn.tap()
        let renameAlert = app.alerts["重命名对话"]
        must(renameAlert, 5)
        let renameField = renameAlert.textFields.firstMatch
        must(renameField, 5)
        renameField.tap()
        renameField.typeText(" v2")
        renameAlert.buttons["保存"].tap()
        sleep(1)
        let renameReqs = mock.requests(since: seqBeforeRename)
        XCTAssertTrue(
            renameReqs.contains { $0.method == "PATCH" && $0.path == "/v1/conversations/thread_demo_main" },
            "saving conversation rename must send PATCH /v1/conversations/:id"
        )

        // Open `⋯` menu -> 「这条线里的任务」.
        must(moreBtn, 6)
        moreBtn.tap()
        let tasksBtn = app.buttons["毛线球"]
        must(tasksBtn, 5)
        tasksBtn.tap()
        let reviewTaskRow = element("taskRow-task_demo_review")
        must(reviewTaskRow, 10)
        sleep(1)
        shot("pr2-08-tasks-sheet")

        // --- 5. Screen 6: Task Detail page (collapsible steps, produced works, accept) ---
        reviewTaskRow.tap()
        must(element("taskDetail"), 8)
        must(element("taskToggleEarlierSteps"), 8)
        must(element("taskWork-\(htmlRef)"), 8)
        must(element("taskAcceptButton"), 8)
        must(element("taskOpenThreadButton"), 8)
        sleep(1)
        shot("pr2-09-task-detail")

        // Tap 「收下」 -> sends POST /v1/tasks/task_demo_review/accept and marks done.
        let seqBeforeAccept = mock.requests().last?.seq ?? 0
        app.buttons["taskAcceptButton"].tap()
        must(app.staticTexts["已完成"], 8)
        let acceptReqs = mock.requests(since: seqBeforeAccept)
        XCTAssertTrue(
            acceptReqs.contains { $0.method == "POST" && $0.path == "/v1/tasks/task_demo_review/accept" },
            "tapping 收下 must call POST /v1/tasks/:id/accept"
        )
        sleep(1)
        app.swipeDown()
        sleep(1)
        shot("pr2-10-task-accepted")
    }

    // MARK: Helpers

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

    /// The bold word a paragraph of the page begins with: an element of its own, or the start of the paragraph's.
    private func anchorWord(tag: String, file: StaticString = #filePath, line: UInt = #line) -> XCUICoordinate {
        let words = app.webViews.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", "CatCafe")).firstMatch
        must(words, 8, tag: tag, file: file, line: line)
        print("anchor word \(tag): '\(words.label)' \(words.frame)")
        if words.label == "CatCafe" { return words.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)) }
        return words.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: 30, dy: 14))
    }

    private func selectAndFindEditMenuAction(_ title: String, on target: XCUICoordinate) -> XCUIElement {
        func matchNow() -> XCUIElement? {
            let item = app.menuItems[title]
            if item.exists && item.isHittable { return item }
            let btn = app.buttons[title]
            if btn.exists && btn.isHittable { return btn }
            let txt = app.staticTexts[title]
            if txt.exists && txt.isHittable { return txt }
            return nil
        }

        func findAction() -> XCUIElement? {
            if app.menuItems[title].waitForExistence(timeout: 3), let hit = matchNow() { return hit }
            if let hit = matchNow() { return hit }
            // iOS edit menu may paginate overflow items behind a trailing chevron button.
            for label in ["Forward", "Next", "Show more items"] {
                let nextArrow = app.buttons[label]
                if nextArrow.exists && nextArrow.isHittable {
                    nextArrow.tap()
                    _ = app.menuItems[title].waitForExistence(timeout: 2)
                    if let hit = matchNow() { return hit }
                }
            }
            return nil
        }

        // As the page's bar tells him to. On iOS 27.2 a 0.75s long press selects the word and shows the edit menu,
        // while holding past ~1.2s or double-tapping can select without showing a menu.
        target.press(forDuration: 0.75)
        if let found = findAction() { return found }
        app.coordinate(withNormalizedOffset: CGVector(dx: 0.75, dy: 0.22)).tap()
        usleep(300_000)
        target.press(forDuration: 1.2)
        if let found = findAction() { return found }
        target.doubleTap()
        if let found = findAction() { return found }
        return app.menuItems[title]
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
        let fm = FileManager.default
        try? fm.createDirectory(atPath: dir, withIntermediateDirectories: true)
        let img = XCUIScreen.main.screenshot().pngRepresentation
        let url = URL(fileURLWithPath: dir).appendingPathComponent("\(name).png")
        try? img.write(to: url)
    }
}

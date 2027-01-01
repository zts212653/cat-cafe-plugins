import XCTest

/// End-to-end UI tests for F342 mobile HTML work picture annotations:
/// - Tap picture -> native Picture Viewer (browse mode, warm paper, persistent bottom chat strip)
/// - Select box & Brush multi-stroke + Undo -> unified non-modal Note Paper -> stage (`Add to message`) & send
/// - Held-note chips persist across relaunch, edit & route to chosen cats, send via bottom strip or chat composer
/// - Chat bubble note cards jump back to the work picture & highlight the marked spot
/// - Replies thread & Resolve / Reopen
/// - Cross-version revision switching (unchanged picture keeps ring; changed picture shows version mismatch + Open version 1)
/// - Interactive SVG: single tap stays with web page; long-press shows Comment -> opens Picture Viewer with Select active
/// - Captures zh, en, light, dark, and max Dynamic Type screenshots when `CATCAFE_SCREENSHOT_DIR` is set.
final class PhoneWorkPictureAnnotationsUITests: XCTestCase {
    private var app: XCUIApplication!
    private var mock: MockGateway!
    private var screenshotDir: String?
    private let picWorkRef = "work:" + String(repeating: "dd44", count: 16)
    private let largePicWorkRef = "work:" + String(repeating: "ff66", count: 16)

    func testPictureAnnotationsFullFlowZh() throws {
        try launch(language: "zh", phoneSize: nil)
        mock.call("POST", "dev/picture-annotations")

        // Open Works tab and open the seeded 2-version Picture Review Draft.
        app.buttons["tabWorks"].tap()
        must(element("worksTab"), 8)
        let row = element("workRow-\(picWorkRef)")
        must(row, 10, tag: "pic-work-row")
        row.tap()
        must(element("workViewer"), 10, tag: "workViewer")
        must(element("workBottomChatBar"), 6)
        let web = app.webViews.firstMatch
        must(web, 8)
        must(web.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "Picture Review Draft")).firstMatch, 10, tag: "work-page-loaded")
        sleep(1)
        shot("f342-01-work-page-zh")

        // 1. Tap interactive SVG -> single tap MUST stay with the web page (Clicks: 1) and NOT open Picture Viewer.
        web.swipeUp()
        sleep(1)
        let interactiveLabel = web.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "Interactive taps: 0")).firstMatch
        must(interactiveLabel, 8, tag: "interactive-svg")
        interactiveLabel.tap()
        sleep(1)
        XCTAssertFalse(element("workPictureViewer").exists, "single tap on interactive SVG must stay with the web page")
        let clickedLabel = web.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "Clicks: 1")).firstMatch
        must(clickedLabel, 6, tag: "interactive-svg-clicked")

        // Long-press interactive SVG -> dark floating 「批注」 popover -> opens Picture Viewer with Select active!
        let interactiveAfterTap = web.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "Interactive taps: 1")).firstMatch
        must(interactiveAfterTap, 6, tag: "interactive-svg-after-tap")
        interactiveAfterTap.press(forDuration: 0.75)
        let lpComment = app.buttons["pictureLongPressComment"].firstMatch
        must(lpComment, 6, tag: "pictureLongPressComment")
        shot("f342-02-longpress-menu-zh")
        lpComment.tap()
        must(element("workPictureViewer"), 8, tag: "viewer-from-longpress")
        let selectBtn = app.buttons["workPictureToolSelect"].firstMatch
        must(selectBtn, 6)
        XCTAssertTrue(selectBtn.isSelected, "entering from long-press Comment must pre-select Select")
        // First-time touch hint pill appears once.
        _ = element("workPictureTouchHint").waitForExistence(timeout: 2)
        app.buttons["workPictureClose"].firstMatch.tap()
        must(element("workViewer"), 6)

        // Scroll back to top and tap the Architecture Diagram SVG (ordinary picture).
        web.swipeDown()
        sleep(1)
        let archText = web.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "Phone App")).firstMatch
        must(archText, 8, tag: "arch-svg")
        archText.tap()
        must(element("workPictureViewer"), 8, tag: "viewer-from-tap")
        XCTAssertFalse(app.buttons["workPictureToolSelect"].firstMatch.isSelected, "single tap opens in browse mode")
        XCTAssertFalse(app.buttons["workPictureToolBrush"].firstMatch.isSelected, "single tap opens in browse mode")

        // 2. Select tool -> drag box -> Note Paper opens -> stage to composer (`Add to message`).
        app.buttons["workPictureToolSelect"].firstMatch.tap()
        let viewer = element("workPictureViewer")
        let pStart = viewer.coordinate(withNormalizedOffset: CGVector(dx: 0.16, dy: 0.42))
        let pEnd = viewer.coordinate(withNormalizedOffset: CGVector(dx: 0.48, dy: 0.54))
        pStart.press(forDuration: 0.08, thenDragTo: pEnd)

        must(element("workNotePaper"), 8, tag: "paper-select")
        XCTAssertFalse(app.buttons["workNotePaperUndo"].exists, "Select box paper must not display Brush Undo button")
        let input = element("workNotePaperInput").firstMatch
        must(input, 6)
        input.tap()
        input.typeText("Box around Phone App node")
        sleep(1)
        shot("f342-03-note-paper-box-zh")

        let seqBeforeBox = mock.requests().last?.seq ?? 0
        app.buttons["workNotePaperStage"].firstMatch.tap()
        must(element("workBottomSendComments"), 8, tag: "bottom-send-1")
        let boxPost = mock.requests(since: seqBeforeBox).first {
            $0.method == "POST" && $0.path.contains(picWorkRef) && $0.path.hasSuffix("/annotations")
        }
        XCTAssertNotNil(boxPost, "staging picture note must POST /annotations")
        XCTAssertNotNil(boxPost?.body?["picture"], "POST /annotations must include picture payload")

        // 3. Brush tool -> draw 2 strokes -> tap Undo (keeps 1st stroke) -> stage 2nd note!
        app.buttons["workPictureToolBrush"].firstMatch.tap()
        let b1a = viewer.coordinate(withNormalizedOffset: CGVector(dx: 0.68, dy: 0.43))
        let b1b = viewer.coordinate(withNormalizedOffset: CGVector(dx: 0.88, dy: 0.52))
        b1a.press(forDuration: 0.08, thenDragTo: b1b)
        must(element("workNotePaper"), 8, tag: "paper-brush-1")
        // Once Note Paper + keyboard open, the diagram shifts upward into the visible top screen strip (~y=0.14..0.26).
        // Use screen-relative `app` coordinates because `workPictureViewer` shrinks above the keyboard.
        let b2a = app.coordinate(withNormalizedOffset: CGVector(dx: 0.20, dy: 0.19))
        let b2b = app.coordinate(withNormalizedOffset: CGVector(dx: 0.42, dy: 0.23))
        b2a.press(forDuration: 0.08, thenDragTo: b2b)
        let undoBtn = app.buttons["workNotePaperUndo"].firstMatch
        must(undoBtn, 6, tag: "brush-undo")
        undoBtn.tap()
        must(element("workNotePaper"), 6, tag: "paper-still-open-after-undo-1")
        let brushInput = element("workNotePaperInput").firstMatch
        brushInput.tap()
        brushInput.typeText("Brushed note on Gateway")
        app.buttons["workNotePaperStage"].firstMatch.tap()
        sleep(1)
        shot("f342-04-viewer-two-pins-zh")

        // Close viewer -> check All comments sheet shows crops & numbered pins.
        app.buttons["workPictureClose"].firstMatch.tap()
        must(element("workViewer"), 6)
        app.buttons["workPinsBadge"].firstMatch.tap()
        must(element("annotationsListSheet"), 8)
        sleep(1)
        shot("f342-05-all-comments-zh")
        app.buttons["annotationsDone"].firstMatch.tap()
        must(element("workViewer"), 6)

        // 4. Terminate & relaunch App -> verify held-note chips survived restart in composer!
        app.terminate()
        app.launch()
        must(element("star-thread_demo_main"), 20, tag: "home-after-relaunch")
        element("star-thread_demo_main").tap()
        must(element("composerNoteStrip"), 10, tag: "held-chips-after-restart")
        shot("f342-06-composer-held-chips-zh")

        // Send all staged notes from the composer -> verify POST /messages carries `notes` & chat shows note thumbnails!
        let seqBeforeSend = mock.requests().last?.seq ?? 0
        app.buttons["composerSend"].firstMatch.tap()
        sleep(1)
        let msgPost = mock.requests(since: seqBeforeSend).first {
            $0.method == "POST" && $0.path == "/v1/conversations/thread_demo_main/messages"
        }
        XCTAssertNotNil(msgPost, "sending held chips must POST /v1/conversations/:id/messages")
        let sentNotes = msgPost?.body?["notes"] as? [[String: Any]]
        XCTAssertEqual(sentNotes?.count, 2, "must send both staged picture notes together")
        // This send's own card: an earlier test on the same mock may have left its card in this conversation.
        let sentId = try XCTUnwrap(sentNotes?.first?["annotationId"] as? String)
        let noteCard = element("messageNoteCard-\(sentId)")
        must(noteCard, 10, tag: "chat-note-card")
        shot("f342-07-chat-note-cards-zh")

        // 5. Tap chat note card -> jumps straight back to work & opens Picture Viewer focused on that spot!
        // Once the cat has answered: while the reply is written the list moves, and a tap lands where the card was.
        XCTAssertTrue(app.buttons["stopButton"].waitForNonExistence(timeout: 20), "the demo reply has ended")
        for _ in 0..<4 where !noteCard.isHittable {
            app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.4))
                .press(forDuration: 0.05, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.65)))
        }
        noteCard.tap()
        must(element("workPictureViewer"), 10, tag: "jump-back-from-chat")
        must(element("workNotePaper"), 8, tag: "jump-back-paper")
        app.buttons["workNotePaperClose"].firstMatch.tap()
        app.buttons["workPictureClose"].firstMatch.tap()

        // 6. Open seeded annotation (#1 on Feature Preview — dense diagram when CATCAFE_DENSE_PICTURE_PATH is set)
        //    -> verify cat reply, recipient row on replies, unsent draft preservation across close/reopen, send reply, resolve & cross-version switch!
        app.buttons["workPinsBadge"].firstMatch.tap()
        must(element("annotationRow-1"), 8)
        element("annotationRow-1").tap()
        must(element("workNotePaper"), 8, tag: "seeded-paper")
        must(element("workNotePaperRecipient"), 6, tag: "reply-recipient-row")
        must(app.staticTexts["Got it, I will adjust the card padding in v2."], 8, tag: "cat-reply-visible")
        shot("f342-08-note-paper-replies-zh")

        // Verify unsent reply draft survives closing & reopening the same pin.
        let replyInput = element("workNotePaperInput").firstMatch
        replyInput.tap()
        replyInput.typeText("Looks great, ship it")
        app.buttons["workNotePaperClose"].firstMatch.tap()
        sleep(1)
        shot("f342-08b-dense-viewer-pins-zh")
        let pin1 = app.buttons["workPicturePin-1"].firstMatch
        must(pin1, 8, tag: "reopen-pin-1")
        pin1.tap()
        must(element("workNotePaper"), 8, tag: "reopened-paper-1")
        let preserved = (element("workNotePaperInput").firstMatch.value as? String) ?? ""
        XCTAssertTrue(preserved.contains("Looks great"), "unsent reply draft must be preserved when reopening pin; saw '\(preserved)'")

        let seqBeforeReply = mock.requests().last?.seq ?? 0
        app.buttons["workNotePaperSend"].firstMatch.tap()
        sleep(1)
        let reqsAfterReply = mock.requests(since: seqBeforeReply)
        XCTAssertTrue(reqsAfterReply.contains { $0.method == "POST" && $0.path.hasSuffix("/replies") }, "reply must POST /replies")
        XCTAssertTrue(reqsAfterReply.contains { $0.method == "POST" && $0.path.hasSuffix("/messages") }, "reply must also send chat message with replyId")

        // Resolve -> PATCH state: "resolved"
        let seqBeforeResolve = mock.requests().last?.seq ?? 0
        app.buttons["workNotePaperResolve"].firstMatch.tap()
        sleep(1)
        let resolveReq = mock.requests(since: seqBeforeResolve).first {
            $0.method == "PATCH" && $0.path.contains("/annotations/")
        }
        XCTAssertEqual(resolveReq?.body?["state"] as? String, "resolved")

        // Close paper & viewer, then switch revision v1 -> v2 to test cross-version changed banner + Open version 1!
        app.buttons["workNotePaperClose"].firstMatch.tap()
        app.buttons["workPictureClose"].firstMatch.tap()
        app.buttons["workRevisionMenu"].firstMatch.tap()
        let v2Btn = app.buttons.matching(NSPredicate(format: "label CONTAINS %@ OR label CONTAINS %@", "2 版", "Version 2")).firstMatch
        must(v2Btn, 6, tag: "switch-to-v2")
        v2Btn.tap()
        sleep(1)

        // Open seeded #1 (Feature Preview, changed in v2) from All comments -> shows version mismatch + Open version 1!
        app.buttons["workPinsBadge"].firstMatch.tap()
        must(element("annotationRow-1"), 8)
        element("annotationRow-1").tap()
        must(element("workNotePaper"), 8, tag: "v2-changed-paper")
        must(element("workNotePaperSwitchVersion"), 8, tag: "open-v1-button")
        sleep(1)
        assertRevealedRegionAndPinBetweenTopBarAndPaper(checkPinNumber: 1, tag: "v2-changed")
        shot("f342-09-version-changed-zh")
        app.buttons["workNotePaperSwitchVersion"].firstMatch.tap()
        sleep(1)
        must(element("workViewer"), 8)
    }

    func testPictureViewerAndPaperEnglishAndAccessibility() throws {
        // English capture
        try launch(language: "en", phoneSize: nil)
        mock.call("POST", "dev/picture-annotations")
        openSeededPictureViewerAndPaper(prefix: "f342-en")

        // Max Dynamic Type capture
        app.terminate()
        try launch(language: "zh", phoneSize: "UICTContentSizeCategoryAccessibilityXXXL")
        mock.call("POST", "dev/picture-annotations")
        openSeededPictureViewerAndPaper(prefix: "f342-ax5")
    }

    /// Run with Simulator toggled to dark appearance (`xcrun simctl ui <udid> appearance dark`) to capture dark-mode screenshots.
    func testPictureViewerDarkAppearance() throws {
        try launch(language: "zh", phoneSize: nil)
        mock.call("POST", "dev/picture-annotations")
        openSeededPictureViewerAndPaper(prefix: "f342-dark")
    }

    /// Circles a real >3 MB PNG (1400x1000 high-entropy image) inside WKWebView and taps Send directly,
    /// asserting that the captured PNG uploaded to POST /annotations exceeds 3 MB (>4M base64 chars)
    /// and POST /messages delivers the picture note to the conversation.
    func testLargePictureOver3MBCircleAndSend() throws {
        try launch(language: "zh", phoneSize: nil)
        let seed = mock.call("POST", "dev/picture-annotations-large") as? [String: Any]
        let sourceBytes = seed?["sourcePngBytes"] as? Int ?? 0
        XCTAssertGreaterThan(sourceBytes, 3 * 1024 * 1024, "seeded source PNG must exceed 3 MB; got \(sourceBytes)")

        app.buttons["tabWorks"].tap()
        must(element("worksTab"), 8)
        let row = element("workRow-\(largePicWorkRef)")
        must(row, 10, tag: "large-pic-work-row")
        row.tap()
        must(element("workViewer"), 10, tag: "large-work-viewer")
        let web = app.webViews.firstMatch
        must(web, 8)
        must(web.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "Large 3MB Picture Draft")).firstMatch, 15, tag: "large-work-loaded")
        sleep(1)

        // Tap the >3 MB image to open native Picture Viewer.
        let largeImg = web.images["Large 3MB Photo"].firstMatch
        if largeImg.waitForExistence(timeout: 6) {
            largeImg.tap()
        } else {
            web.coordinate(withNormalizedOffset: CGVector(dx: 0.50, dy: 0.44)).tap()
        }
        must(element("workPictureViewer"), 15, tag: "large-picture-viewer")

        // Select tool -> drag a box on the >3 MB photo -> Note Paper opens.
        app.buttons["workPictureToolSelect"].firstMatch.tap()
        let viewer = element("workPictureViewer")
        let pStart = viewer.coordinate(withNormalizedOffset: CGVector(dx: 0.20, dy: 0.38))
        let pEnd = viewer.coordinate(withNormalizedOffset: CGVector(dx: 0.72, dy: 0.56))
        pStart.press(forDuration: 0.08, thenDragTo: pEnd)
        must(element("workNotePaper"), 8, tag: "large-note-paper")

        let input = element("workNotePaperInput").firstMatch
        must(input, 6)
        input.tap()
        input.typeText("Over 3MB photo: check exposure inside this box")

        // Tap Send directly (not Stage) -> must upload >3 MB snapshot to POST /annotations AND send chat POST /messages!
        let seqBeforeSend = mock.requests().last?.seq ?? 0
        app.buttons["workNotePaperSend"].firstMatch.tap()
        let paperGone = XCTNSPredicateExpectation(predicate: NSPredicate(format: "exists == false"), object: element("workNotePaper"))
        XCTAssertEqual(XCTWaiter().wait(for: [paperGone], timeout: 25), .completed, "Note Paper must close after Send succeeds")
        must(app.buttons["workPicturePin-1"].firstMatch, 10, tag: "large-pin-1")
        sleep(1)
        shot("f342-10-large-3mb-sent-zh")

        let reqs = mock.requests(since: seqBeforeSend)
        let annPost = reqs.first {
            $0.method == "POST" && $0.path.contains(largePicWorkRef) && $0.path.hasSuffix("/annotations")
        }
        XCTAssertNotNil(annPost, "Send must POST /v1/works/:ref/annotations")
        let picBody = annPost?.body?["picture"] as? [String: Any]
        let snapRaw = (picBody?["snapshotData"] as? String) ?? ""
        let rawB64: String
        if let comma = snapRaw.firstIndex(of: ","), snapRaw.lowercased().hasPrefix("data:image/png;base64,") {
            rawB64 = String(snapRaw[snapRaw.index(after: comma)...])
        } else {
            rawB64 = snapRaw
        }
        XCTAssertGreaterThan(rawB64.count, 4_000_000, "uploaded base64 snapshot must exceed 4M chars; got \(rawB64.count)")
        let decodedPng = try XCTUnwrap(Data(base64Encoded: rawB64), "snapshotData must be valid base64")
        XCTAssertGreaterThan(decodedPng.count, 3 * 1024 * 1024, "uploaded PNG snapshot must exceed 3 MB; got \(decodedPng.count)")
        if let dir = screenshotDir, !dir.isEmpty {
            try? FileManager.default.createDirectory(atPath: dir, withIntermediateDirectories: true)
            try? decodedPng.write(to: URL(fileURLWithPath: dir).appendingPathComponent("large-3mb-captured.png"))
        }

        let msgPost = reqs.first {
            $0.method == "POST" && $0.path == "/v1/conversations/thread_demo_main/messages"
        }
        XCTAssertNotNil(msgPost, "Send must POST /v1/conversations/thread_demo_main/messages")
        let sentNotes = msgPost?.body?["notes"] as? [[String: Any]]
        XCTAssertEqual(sentNotes?.count, 1, "Send must attach the newly created >3 MB picture note")

        // Navigate back to conversation and confirm the sent note card appears cleanly in chat.
        app.buttons["workPictureClose"].firstMatch.tap()
        must(element("workViewer"), 6)
        app.buttons["workViewerClose"].firstMatch.tap()
        must(element("worksTab"), 8)
        app.buttons["tabHome"].tap()
        must(element("star-thread_demo_main"), 10)
        element("star-thread_demo_main").tap()
        let sentId = try XCTUnwrap(sentNotes?.first?["annotationId"] as? String)
        let noteCard = element("messageNoteCard-\(sentId)")
        must(noteCard, 10, tag: "large-chat-note-card")
        shot("f342-10b-large-3mb-chat-zh")
    }

    /// Verifies that after circling a spot on the dense article picture (Feature Preview / raw-v5-0.png)
    /// and opening the keyboard, waiting 1 full second leaves the circle's top AND bottom strictly between
    /// the viewer top bar and the Note Paper — both unzoomed (1x) and zoomed (2x) — AND that v2's version-changed
    /// Note Paper leaves pin #1 and its circle strictly between the top bar and the paper after 1 second.
    func testKeyboardRevealUnzoomedZoomedAndV2Pin() throws {
        try launch(language: "zh", phoneSize: nil)
        mock.call("POST", "dev/picture-annotations")

        app.buttons["tabWorks"].tap()
        must(element("workRow-\(picWorkRef)"), 10)
        element("workRow-\(picWorkRef)").tap()
        must(element("workViewer"), 10)

        let web = app.webViews.firstMatch
        must(web, 8)
        let preview = web.images["Feature Preview"].firstMatch
        if preview.waitForExistence(timeout: 6) {
            preview.tap()
        } else {
            app.buttons["workPinsBadge"].firstMatch.tap()
            must(element("annotationRow-1"), 8)
            element("annotationRow-1").tap()
            app.buttons["workNotePaperClose"].firstMatch.tap()
        }
        must(element("workPictureViewer"), 10)
        let viewer = element("workPictureViewer")

        // 1. Unzoomed (1x): circle lower-middle spot on the article picture -> keyboard appears -> wait 1s -> assert visible.
        app.buttons["workPictureToolSelect"].firstMatch.tap()
        viewer.coordinate(withNormalizedOffset: CGVector(dx: 0.22, dy: 0.45))
            .press(forDuration: 0.08, thenDragTo: viewer.coordinate(withNormalizedOffset: CGVector(dx: 0.68, dy: 0.56)))
        must(element("workNotePaper"), 8, tag: "reveal-unzoomed-paper")
        let input1 = element("workNotePaperInput").firstMatch
        must(input1, 6)
        input1.tap()
        input1.typeText("Unzoomed keyboard check")
        sleep(1)
        XCTAssertGreaterThan(app.keyboards.count, 0, "keyboard must be open for unzoomed reveal check")
        assertRevealedRegionAndPinBetweenTopBarAndPaper(checkPinNumber: nil, tag: "keyboard-unzoomed")
        shot("f342-11a-keyboard-unzoomed-zh")
        app.buttons["workNotePaperClose"].firstMatch.tap()
        sleep(1)

        // 2. Zoomed (2x): 2-finger pinch while Select is active -> circle -> keyboard appears -> wait 1s -> assert visible.
        if !app.buttons["workPictureToolSelect"].firstMatch.isSelected {
            app.buttons["workPictureToolSelect"].firstMatch.tap()
        }
        viewer.pinch(withScale: 2.0, velocity: 1.0)
        sleep(1)
        XCTAssertFalse(element("workNotePaper").exists, "2-finger pinch while Select is active must zoom without opening paper")

        viewer.coordinate(withNormalizedOffset: CGVector(dx: 0.24, dy: 0.40))
            .press(forDuration: 0.08, thenDragTo: viewer.coordinate(withNormalizedOffset: CGVector(dx: 0.68, dy: 0.52)))
        must(element("workNotePaper"), 8, tag: "reveal-zoomed-paper")
        let input2 = element("workNotePaperInput").firstMatch
        must(input2, 6)
        input2.tap()
        input2.typeText("Zoomed keyboard check")
        sleep(1)
        XCTAssertGreaterThan(app.keyboards.count, 0, "keyboard must be open for zoomed reveal check")
        assertRevealedRegionAndPinBetweenTopBarAndPaper(checkPinNumber: nil, tag: "keyboard-zoomed")
        shot("f342-11b-keyboard-zoomed-zh")

        // Stage so we can also confirm closing viewer & switching to v2 shows pin #1 cleanly above the tall v2 paper.
        app.buttons["workNotePaperClose"].firstMatch.tap()
        app.buttons["workPictureClose"].firstMatch.tap()
        must(element("workViewer"), 8)
        app.buttons["workRevisionMenu"].firstMatch.tap()
        let v2Btn = app.buttons.matching(NSPredicate(format: "label CONTAINS %@ OR label CONTAINS %@", "2 版", "Version 2")).firstMatch
        must(v2Btn, 6, tag: "reveal-switch-v2")
        v2Btn.tap()
        sleep(1)

        app.buttons["workPinsBadge"].firstMatch.tap()
        must(element("annotationRow-1"), 8)
        element("annotationRow-1").tap()
        must(element("workPictureViewer"), 10)
        must(element("workNotePaper"), 8, tag: "reveal-v2-paper")
        must(element("workNotePaperSwitchVersion"), 8)
        sleep(1)
        assertRevealedRegionAndPinBetweenTopBarAndPaper(checkPinNumber: 1, tag: "v2-changed-1s")
        shot("f342-09-version-changed-zh")
    }

    /// Focused gesture sequence for Simulator screen recording (`CATCAFE_RECORD_GESTURES=1`):
    /// unzoomed circle + keyboard (1s settle) -> 2-finger pinch zoom while Select active (no accidental draw)
    /// -> zoomed 1-finger box + keyboard (1s settle) -> Brush + Undo.
    func testPictureViewerGesturesForVideo() throws {
        guard ProcessInfo.processInfo.environment["CATCAFE_RECORD_GESTURES"] == "1" else {
            throw XCTSkip("Set TEST_RUNNER_CATCAFE_RECORD_GESTURES=1 when recording gesture verification video.")
        }
        try launch(language: "zh", phoneSize: nil)
        mock.call("POST", "dev/picture-annotations")

        app.buttons["tabWorks"].tap()
        must(element("workRow-\(picWorkRef)"), 10)
        element("workRow-\(picWorkRef)").tap()
        must(element("workViewer"), 10)

        // Tap Feature Preview (dense article picture) -> Picture Viewer opens in browse mode.
        let web = app.webViews.firstMatch
        must(web, 8)
        let preview = web.images["Feature Preview"].firstMatch
        if preview.waitForExistence(timeout: 6) {
            preview.tap()
        } else {
            app.buttons["workPinsBadge"].firstMatch.tap()
            must(element("annotationRow-1"), 8)
            element("annotationRow-1").tap()
            app.buttons["workNotePaperClose"].firstMatch.tap()
        }
        must(element("workPictureViewer"), 10)
        sleep(1)

        // 1. Unzoomed circle + keyboard open -> wait 1s -> circle stays strictly between top bar and Note Paper.
        app.buttons["workPictureToolSelect"].firstMatch.tap()
        let viewer = element("workPictureViewer")
        viewer.coordinate(withNormalizedOffset: CGVector(dx: 0.22, dy: 0.45))
            .press(forDuration: 0.08, thenDragTo: viewer.coordinate(withNormalizedOffset: CGVector(dx: 0.68, dy: 0.56)))
        must(element("workNotePaper"), 8)
        let input0 = element("workNotePaperInput").firstMatch
        input0.tap()
        input0.typeText("Unzoomed spot visible")
        sleep(1)
        assertRevealedRegionAndPinBetweenTopBarAndPaper(checkPinNumber: nil, tag: "video-unzoomed")
        app.buttons["workNotePaperClose"].firstMatch.tap()
        sleep(1)

        // 2. Activate Select tool -> 2-finger pinch zoom MUST zoom without opening Note Paper!
        if !app.buttons["workPictureToolSelect"].firstMatch.isSelected {
            app.buttons["workPictureToolSelect"].firstMatch.tap()
        }
        viewer.pinch(withScale: 2.0, velocity: 1.0)
        sleep(1)
        XCTAssertFalse(element("workNotePaper").exists, "2-finger pinch while Select is active must zoom without accidentally circling")

        // 3. 1-finger drag circles a zoomed spot -> Note Paper + keyboard open -> wait 1s -> assert strictly visible!
        let pStart = viewer.coordinate(withNormalizedOffset: CGVector(dx: 0.25, dy: 0.40))
        let pEnd = viewer.coordinate(withNormalizedOffset: CGVector(dx: 0.68, dy: 0.52))
        pStart.press(forDuration: 0.08, thenDragTo: pEnd)
        must(element("workNotePaper"), 8)
        let input = element("workNotePaperInput").firstMatch
        input.tap()
        input.typeText("Zoomed spot circled cleanly")
        sleep(1)
        assertRevealedRegionAndPinBetweenTopBarAndPaper(checkPinNumber: nil, tag: "video-zoomed")
        app.buttons["workNotePaperStage"].firstMatch.tap()
        sleep(1)

        // 4. Brush 2 strokes + Undo
        app.buttons["workPictureToolBrush"].firstMatch.tap()
        viewer.coordinate(withNormalizedOffset: CGVector(dx: 0.30, dy: 0.58))
            .press(forDuration: 0.08, thenDragTo: viewer.coordinate(withNormalizedOffset: CGVector(dx: 0.62, dy: 0.64)))
        must(element("workNotePaper"), 8)
        let b2a = app.coordinate(withNormalizedOffset: CGVector(dx: 0.20, dy: 0.19))
        let b2b = app.coordinate(withNormalizedOffset: CGVector(dx: 0.42, dy: 0.23))
        b2a.press(forDuration: 0.08, thenDragTo: b2b)
        sleep(1)
        app.buttons["workNotePaperUndo"].firstMatch.tap()
        sleep(1)
    }

    // MARK: - Helpers

    private func assertRevealedRegionAndPinBetweenTopBarAndPaper(
        checkPinNumber: Int?,
        tag: String,
        file: StaticString = #filePath,
        line: UInt = #line
    ) {
        let topBar = element("workPictureTopBar")
        let paper = element("workNotePaper")
        let circle = element("workPictureRevealedRegion")
        must(topBar, 6, tag: "\(tag)-topBar", file: file, line: line)
        must(paper, 6, tag: "\(tag)-paper", file: file, line: line)
        must(circle, 6, tag: "\(tag)-circle", file: file, line: line)

        let topBarFrame = topBar.frame
        let paperFrame = paper.frame
        let circleFrame = circle.frame
        let exposedHeight = paperFrame.minY - topBarFrame.maxY
        XCTAssertGreaterThan(exposedHeight, 40, "[\(tag)] exposed strip too small: topBar=\(topBarFrame) paper=\(paperFrame)", file: file, line: line)
        XCTAssertGreaterThan(circleFrame.height, 8, "[\(tag)] circle frame empty: \(circleFrame)", file: file, line: line)
        XCTAssertGreaterThanOrEqual(
            circleFrame.minY,
            topBarFrame.maxY - 1,
            "[\(tag)] circle top clipped above topBar: circle=\(circleFrame) topBar=\(topBarFrame) paper=\(paperFrame)",
            file: file,
            line: line
        )
        if circleFrame.height <= exposedHeight - 4 {
            XCTAssertLessThanOrEqual(
                circleFrame.maxY,
                paperFrame.minY + 1,
                "[\(tag)] circle bottom covered by Note Paper: circle=\(circleFrame) topBar=\(topBarFrame) paper=\(paperFrame)",
                file: file,
                line: line
            )
        } else {
            // Oversized circle must align cleanly to the top bar rather than pushing off the top edge.
            XCTAssertLessThanOrEqual(
                circleFrame.minY,
                topBarFrame.maxY + 24,
                "[\(tag)] oversized circle top not aligned near topBar: circle=\(circleFrame) topBar=\(topBarFrame)",
                file: file,
                line: line
            )
        }

        if let pinNum = checkPinNumber {
            let pin = app.buttons["workPicturePin-\(pinNum)"].firstMatch
            must(pin, 6, tag: "\(tag)-pin-\(pinNum)", file: file, line: line)
            let pinFrame = pin.frame
            XCTAssertGreaterThanOrEqual(
                pinFrame.minY,
                topBarFrame.maxY - 1,
                "[\(tag)] pin #\(pinNum) top clipped above topBar: pin=\(pinFrame) topBar=\(topBarFrame)",
                file: file,
                line: line
            )
            XCTAssertLessThanOrEqual(
                pinFrame.maxY,
                paperFrame.minY + 1,
                "[\(tag)] pin #\(pinNum) bottom covered by Note Paper: pin=\(pinFrame) paper=\(paperFrame)",
                file: file,
                line: line
            )
        }
    }

    /// The note paper has the cat button too: the emote panel takes the keyboard's place and writes each code where the
    /// caret was when the keyboard went (here at the start, so a code added at the end would fail), the next one after
    /// it; a tap on the field gives the keyboard back. A reply sent with emotes goes out with their codes and is drawn
    /// in the paper's thread, as a message draws it.
    func testNotePaperWritesEmotesAndItsThreadDrawsThem() throws {
        try launch(language: "en", phoneSize: nil)
        mock.call("POST", "dev/picture-annotations")
        app.buttons["tabWorks"].tap()
        let row = element("workRow-\(picWorkRef)")
        must(row, 10)
        row.tap()
        must(element("workViewer"), 10)
        app.buttons["workPinsBadge"].firstMatch.tap()
        must(element("annotationRow-1"), 8)
        element("annotationRow-1").tap()
        must(element("workNotePaper"), 8, tag: "seeded-paper")
        let input = element("workNotePaperInput").firstMatch
        must(input, 6)
        input.tap()
        input.typeText("Nice day")
        input.coordinate(withNormalizedOffset: CGVector(dx: 0.02, dy: 0.5)).tap()
        sleep(1)
        app.buttons["workNotePaperEmotes"].firstMatch.tap()
        let facepalm = app.buttons["workNoteEmote-facepalm"].firstMatch
        must(facepalm, 8, tag: "note-emote-panel")
        let keyboardGone = expectation(for: NSPredicate(format: "exists == false"), evaluatedWith: app.keyboards.firstMatch)
        XCTAssertEqual(XCTWaiter().wait(for: [keyboardGone], timeout: 5), .completed, "the panel takes the keyboard's place")
        sleep(2) // the pictures arrive from the gateway: the shot shows them, not blanks
        shot("comment-emotes-note-panel")
        facepalm.tap()
        app.buttons["workNoteEmote-smile"].firstMatch.tap()
        XCTAssertEqual(input.value as? String, "[捂脸][猫笑]Nice day")
        XCTAssertTrue(element("workNoteEmotePanel").exists, "the panel stays open for the next one")
        input.tap()
        let panelGone = expectation(for: NSPredicate(format: "exists == false"), evaluatedWith: element("workNoteEmotePanel"))
        XCTAssertEqual(XCTWaiter().wait(for: [panelGone], timeout: 5), .completed, "the keyboard coming back puts the panel away")

        let before = mock.requests().last?.seq ?? 0
        app.buttons["workNotePaperSend"].firstMatch.tap()
        var sent: String?
        for _ in 0..<20 where sent == nil {
            sent = mock.requests(since: before).first { $0.method == "POST" && $0.path.hasSuffix("/replies") }?.body?["body"] as? String
            if sent == nil { Thread.sleep(forTimeInterval: 0.5) }
        }
        XCTAssertEqual(sent, "[捂脸][猫笑]Nice day")
        let reply = app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "Nice day")).firstMatch
        must(reply, 10, tag: "reply-in-thread")
        let drawn = expectation(for: NSPredicate(format: "NOT (label CONTAINS %@) AND NOT (label CONTAINS %@)", "[捂脸]", "[猫笑]"),
                                evaluatedWith: reply)
        XCTAssertEqual(XCTWaiter().wait(for: [drawn], timeout: 15), .completed, "\(reply.label) still has the code as words")
        shot("comment-emotes-note-thread")
    }

    private func openSeededPictureViewerAndPaper(prefix: String) {
        app.buttons["tabWorks"].tap()
        let row = element("workRow-\(picWorkRef)")
        must(row, 10)
        row.tap()
        must(element("workViewer"), 10)
        app.buttons["workPinsBadge"].firstMatch.tap()
        must(element("annotationRow-1"), 8)
        element("annotationRow-1").tap()
        must(element("workPictureViewer"), 10)
        must(element("workNotePaper"), 8)
        sleep(1)
        shot("\(prefix)-viewer-paper")
        app.buttons["workNotePaperClose"].firstMatch.tap()
        sleep(1)
        shot("\(prefix)-viewer-clean")
    }

    private func launch(language: String, phoneSize: String?) throws {
        let env = ProcessInfo.processInfo.environment
        guard let link = env["CATCAFE_PAIR_LINK"], !link.isEmpty else {
            throw XCTSkip("Start DevMock/mock_gateway.py and pass TEST_RUNNER_CATCAFE_PAIR_LINK.")
        }
        screenshotDir = env["CATCAFE_SCREENSHOT_DIR"]
        continueAfterFailure = false
        mock = try XCTUnwrap(MockGateway(link: link))
        app = XCUIApplication()
        if language == "en" {
            app.launchArguments = ["-AppleLanguages", "(en)", "-AppleLocale", "en_US"]
        } else {
            app.launchArguments = ["-AppleLanguages", "(zh-Hans,en)", "-AppleLocale", "zh_CN"]
        }
        if let phoneSize {
            app.launchArguments += ["-UIPreferredContentSizeCategoryName", phoneSize]
        }
        app.launchEnvironment["CATCAFE_UI_LANGUAGE"] = language
        app.launch()

        if element("pairLinkField").waitForExistence(timeout: 5) {
            if let url = URL(string: link) {
                app.open(url)
                let connect = app.buttons["pairConnect"]
                if connect.waitForExistence(timeout: 5) && connect.isEnabled {
                    connect.tap()
                }
            }
        }
        must(element("star-thread_demo_main"), 20, tag: "home")
    }

    private func element(_ id: String) -> XCUIElement {
        app.descendants(matching: .any).matching(identifier: id).firstMatch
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
        let img = XCUIScreen.main.screenshot().pngRepresentation
        let url = URL(fileURLWithPath: dir).appendingPathComponent("\(name).png")
        try? img.write(to: url)
    }
}

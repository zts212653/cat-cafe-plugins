import XCTest

/// How big he reads: Settings has a size of its own, the phone's Text Size is followed until he picks one, and every page
/// takes it. The pages he reads most are pictured at the standard size, at the largest here, and at the phone's largest
/// accessibility size, where nothing may be pushed off or cut.
///
///   python3 DevMock/mock_gateway.py
///   TEST_RUNNER_CATCAFE_PAIR_LINK='catcafe://pair?...' xcodebuild test -only-testing:CatCafeUITests/PhoneTextSizeUITests ...
final class PhoneTextSizeUITests: XCTestCase {
    private let app = XCUIApplication()
    private var mock: MockGateway!
    private var env: [String: String] { ProcessInfo.processInfo.environment }
    private let html = "work:" + String(repeating: "aa11", count: 16)
    private let markdown = """
    ## 示例：这周先做哪一件

    先把**读得清**这件事做好，再加新的。原因有两个：

    1. 字小的时候，内容再好也读不下去。
    2. 调大以后一屏放得少，正好看出哪些可以不要。

    | 页面 | 现在 | 之后 |
    |---|---|---|
    | 对话 | 16 | 17 |
    | 标签 | 11 | 13 |

    > 能调，比猜一个合适的大小更管用。

    要改的地方在 `TextSize.swift`。

    ### 示例：三级标题
    #### 示例：四级标题
    ##### 示例：五级标题 Level five
    ###### 示例：六级标题 Level six
    """

    /// The slider is there from the start; moving it makes the app bigger at once and stops following the phone, and the
    /// size is still there after the app is opened again.
    func testTheSizeHePicksStays() throws {
        try launch()
        openSettings()
        let sample = element("textSizeSample")
        wait(sample)
        let follow = app.switches["textSizeFollow"]
        XCTAssertEqual(follow.value as? String, "1", "it follows the phone until he says otherwise")
        let before = sample.frame.height
        try shot("settings-follow")
        let slider = app.sliders["textSizeSlider"]
        wait(slider)
        slider.adjust(toNormalizedSliderPosition: 1)
        let grown = expectation(for: NSPredicate { _, _ in sample.frame.height > before * 1.5 }, evaluatedWith: nil)
        XCTAssertEqual(XCTWaiter().wait(for: [grown], timeout: 12), .completed, "\(before) -> \(sample.frame.height)")
        XCTAssertEqual(follow.value as? String, "0")
        try shot("settings-largest")
        app.buttons["settingsDone"].tap()
        try pages("largest")

        app.terminate()
        app.launch()
        wait(element("star-thread_demo_main"), seconds: 20)
        openSettings()
        wait(sample)
        XCTAssertGreaterThan(sample.frame.height, before * 1.5, "kept")
        // Back to the phone's own size, for whoever runs next.
        follow.switches.firstMatch.tap()
        let back = expectation(for: NSPredicate { _, _ in sample.frame.height < before * 1.1 }, evaluatedWith: nil)
        XCTAssertEqual(XCTWaiter().wait(for: [back], timeout: 5), .completed, "\(before) -> \(sample.frame.height)")
    }

    func testThePagesAtTheStandardSize() throws {
        try launch()
        try pages("standard")
    }

    /// The app follows the phone's own Text Size, up to its largest accessibility size.
    func testThePagesAtThePhonesLargestSize() throws {
        try launch(phoneSize: "UICTContentSizeCategoryAccessibilityXXXL")
        try pages("phone-ax5")
    }

    // MARK: Helpers

    private func pages(_ label: String) throws {
        try shot("\(label)-home")
        app.buttons["openTodoButton"].tap()
        let card = element("todoRoundCard-round_demo_todo_1")
        wait(card)
        sleep(1)
        try shot("\(label)-inbox")
        // Opened, what he answers with can be reached and is on the screen's width, whatever the size.
        app.staticTexts["Mobile To-do Contract Parity"].firstMatch.tap()
        for id in ["todoAction-prop_demo_round_1-approve", "todoAction-prop_demo_round_1-reject"] {
            let button = app.buttons[id]
            reveal(button)
            XCTAssertGreaterThanOrEqual(button.frame.minX, 0, id)
            XCTAssertLessThanOrEqual(button.frame.maxX, app.frame.width + 0.5, id)
        }
        try shot("\(label)-inbox-open")
        app.swipeUp()
        sleep(1)
        try shot("\(label)-inbox-2")
        app.buttons["todoCloseButton"].tap()

        element("star-thread_demo_main").tap()
        wait(element("composerField"))
        mock.call("POST", "dev/new-message", body: ["text": markdown])
        wait(app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@ OR value CONTAINS %@", "读得清", "读得清")).firstMatch)
        sleep(1)
        try shot("\(label)-conversation")
        app.swipeDown()
        sleep(1)
        try shot("\(label)-conversation-2")
        element("composerField").tap()
        emptyComposer(element("composerField")) // an earlier case's words
        // Under the words, at every size: the cat and its level are on the screen and on nothing else, and so is what they open.
        wait(element("composerRecipient"))
        sleep(1)
        try shot("\(label)-writing")
        let parts = ["composerField", "composerPlus", "composerRecipient", "composerEmotes", "macDictation"].map { (id: $0, frame: element($0).frame) }
        for (at, part) in parts.enumerated() {
            XCTAssertGreaterThanOrEqual(part.frame.minX, 0, part.id)
            XCTAssertLessThanOrEqual(part.frame.maxX, app.frame.width + 0.5, part.id)
            for other in parts[(at + 1)...] {
                XCTAssertFalse(part.frame.insetBy(dx: 1, dy: 1).intersects(other.frame.insetBy(dx: 1, dy: 1)), "\(part) over \(other)")
            }
        }
        element("composerRecipient").tap()
        wait(element("composerEffort"))
        sleep(1)
        try shot("\(label)-picker")
        for id in ["recipientPicker", "recipientAll", "composerEffort"] {
            XCTAssertTrue(app.frame.contains(element(id).frame), "\(id) \(element(id).frame)")
        }
        element("composerField").typeText("@")
        wait(element("mentionPopup"))
        sleep(1)
        try shot("\(label)-mention")
        wait(app.descendants(matching: .any).matching(NSPredicate(format: "identifier BEGINSWITH 'mentionFamily-'")).firstMatch)
        element("mentionPopup").swipeUp(velocity: .slow) // on to the families
        sleep(1)
        try shot("\(label)-mention-families")
        element("composerField").typeText(XCUIKeyboardKey.delete.rawValue)
        app.navigationBars.buttons.element(boundBy: 0).tap()

        app.buttons["tabWorks"].tap()
        let row = element("workRow-\(html)")
        wait(row)
        try shot("\(label)-works")
        row.tap()
        wait(element("workViewer"))
        let page = app.webViews.firstMatch
        wait(page)
        wait(page.staticTexts.firstMatch)
        sleep(2)
        try shot("\(label)-work")
        // Larger, the page is laid out narrower: nothing it says runs off the right side.
        for text in page.staticTexts.allElementsBoundByIndex.prefix(8) {
            XCTAssertLessThanOrEqual(text.frame.maxX, app.frame.width + 0.5, text.label)
        }
        app.buttons["workViewerClose"].tap()
        app.buttons["tabHome"].tap()
        wait(element("star-thread_demo_main"))
    }

    /// Scrolls the sheet until `e` can be tapped; the drag starts beside the cards, and goes on for long ones.
    private func reveal(_ e: XCUIElement, file: StaticString = #filePath, line: UInt = #line) {
        for _ in 0..<20 where !(e.exists && e.isHittable) {
            let from = app.coordinate(withNormalizedOffset: CGVector(dx: 0.98, dy: 0.75))
            from.press(forDuration: 0.05, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.98, dy: 0.35)), withVelocity: .slow, thenHoldForDuration: 0.2)
        }
        XCTAssertTrue(e.exists && e.isHittable, "never came into view: \(e)", file: file, line: line)
    }

    private func launch(phoneSize: String? = nil) throws {
        continueAfterFailure = false
        guard let link = env["CATCAFE_PAIR_LINK"], !link.isEmpty else { throw XCTSkip("Requires the local DevMock") }
        mock = try XCTUnwrap(MockGateway(link: link))
        mock.call("POST", "dev/todo-fixtures")
        app.launchArguments = ["-AppleLanguages", "(zh-Hans,en)", "-AppleLocale", "zh_CN"]
        if let phoneSize { app.launchArguments += ["-UIPreferredContentSizeCategoryName", phoneSize] }
        app.launchEnvironment["CATCAFE_UI_LANGUAGE"] = "zh"
        app.launch()
        let field = element("pairLinkField")
        if field.waitForExistence(timeout: 4) {
            app.open(try XCTUnwrap(URL(string: link)))
            if app.buttons["pairConnect"].waitForExistence(timeout: 5) { app.buttons["pairConnect"].tap() }
        }
        wait(element("star-thread_demo_main"), seconds: 20)
    }

    private func openSettings() {
        app.buttons["drawerButton"].tap()
        wait(app.buttons["drawerSettings"])
        app.buttons["drawerSettings"].tap()
    }

    private func element(_ id: String) -> XCUIElement {
        app.descendants(matching: .any).matching(identifier: id).firstMatch
    }

    private func wait(_ e: XCUIElement, seconds: TimeInterval = 12, file: StaticString = #filePath, line: UInt = #line) {
        XCTAssertTrue(e.waitForExistence(timeout: seconds), "Expected \(e)", file: file, line: line)
    }

    private func shot(_ label: String) throws {
        guard let directory = env["CATCAFE_SCREENSHOT_DIR"] else { return }
        let file = URL(fileURLWithPath: directory).appendingPathComponent(label + ".png")
        try XCUIScreen.main.screenshot().pngRepresentation.write(to: file)
    }
}

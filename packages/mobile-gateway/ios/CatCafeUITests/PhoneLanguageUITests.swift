import XCTest

/// One switch, in the inbox, for the language of the whole app, whatever the phone's own is. The pages he uses most are
/// opened in both, on a Chinese phone.
///
///   python3 DevMock/mock_gateway.py
///   TEST_RUNNER_CATCAFE_PAIR_LINK='catcafe://pair?...' xcodebuild test -only-testing:CatCafeUITests/PhoneLanguageUITests ...
final class PhoneLanguageUITests: XCTestCase {
    private let app = XCUIApplication()
    private var env: [String: String] { ProcessInfo.processInfo.environment }

    /// What each page says in one language: its own words, not the conversations' and the cats'.
    private struct Words {
        let general, newConversation, settings, taskTitle, accept, rename, cancel: String
        static let zh = Words(general: "总", newConversation: "新对话", settings: "设置", taskTitle: "任务", accept: "收下", rename: "重命名任务", cancel: "取消")
        static let en = Words(general: "Main", newConversation: "New conversation", settings: "Settings", taskTitle: "Task", accept: "Accept", rename: "Rename task", cancel: "Cancel")
    }

    func testTheInboxSwitchTurnsTheWholeApp() throws {
        try launch()
        try tour("zh", .zh)
        switchLanguage()
        try tour("en", .en)
        // Opened again it is still in English, and one tap brings the Chinese back.
        app.terminate()
        app.launchEnvironment["CATCAFE_UI_LANGUAGE"] = nil
        app.launch()
        wait(app.buttons["tabGeneral"], seconds: 20)
        says(app.buttons["tabGeneral"], Words.en.general)
        switchLanguage()
        says(app.buttons["tabGeneral"], Words.zh.general)
    }

    /// The gateway words a task's steps, so an open task has to be read again when the switch turns.
    func testAnOpenTaskTurnsWithTheSwitch() throws {
        try launch()
        element("star-thread_demo_main").tap()
        wait(element("composerField"))
        // Its cat is just answering, and the menu goes away by itself when the answer ends: open it after that.
        _ = app.buttons["stopButton"].waitForExistence(timeout: 3)
        XCTAssertTrue(app.buttons["stopButton"].waitForNonExistence(timeout: 20))
        app.buttons["conversationMore"].tap()
        app.buttons["毛线球"].firstMatch.tap()
        wait(element("taskRow-task_demo_doing"))
        element("taskRow-task_demo_doing").tap()
        wait(saying("开始处理"))
        app.buttons["openTodoButton"].firstMatch.tap()
        wait(app.buttons["todoLanguageToggle"])
        app.buttons["todoLanguageToggle"].tap()
        app.buttons["todoCloseButton"].tap()
        wait(saying("Started"))
        try shot("en-9-open-task")
    }

    private func tour(_ name: String, _ words: Words) throws {
        says(app.buttons["tabGeneral"], words.general)
        try shot("\(name)-1-home")
        app.buttons["drawerButton"].tap()
        says(app.buttons["drawerNewConversation"], words.newConversation)
        try shot("\(name)-2-drawer")
        app.buttons["drawerSettings"].tap()
        wait(app.navigationBars[words.settings])
        try shot("\(name)-3-settings")
        app.buttons["settingsDone"].tap()
        if app.buttons["drawerScrim"].exists { app.buttons["drawerScrim"].tap() }

        element("star-thread_demo_main").tap()
        wait(element("composerField"))
        try shot("\(name)-4-conversation")
        app.buttons["conversationMore"].tap()
        sleep(1)
        try shot("\(name)-5-menu")
        app.buttons[name == "zh" ? "毛线球" : "Tasks"].firstMatch.tap()
        let row = element("taskRow-task_demo_review")
        wait(row)
        try shot("\(name)-6-tasks")
        row.tap()
        says(app.buttons["taskAcceptButton"], words.accept)
        wait(app.navigationBars[words.taskTitle])
        try shot("\(name)-7-task")
        app.buttons["taskMoreMenu"].tap()
        app.buttons[name == "zh" ? "重命名" : "Rename"].firstMatch.tap()
        wait(app.alerts[words.rename])
        try shot("\(name)-8-rename")
        app.alerts.buttons[words.cancel].tap()
        app.navigationBars.buttons.element(boundBy: 0).tap()
        app.navigationBars.buttons.element(boundBy: 0).tap()
        wait(element("star-thread_demo_main"))
    }

    private func switchLanguage() {
        app.buttons["openTodoButton"].tap()
        wait(app.buttons["todoLanguageToggle"])
        app.buttons["todoLanguageToggle"].tap()
        app.buttons["todoCloseButton"].tap()
        wait(app.buttons["tabGeneral"])
    }

    private func launch() throws {
        continueAfterFailure = false
        guard let link = env["CATCAFE_PAIR_LINK"], !link.isEmpty else { throw XCTSkip("Requires the local DevMock") }
        app.launchArguments = ["-AppleLanguages", "(zh-Hans,en)", "-AppleLocale", "zh_CN"]
        app.launchEnvironment["CATCAFE_UI_LANGUAGE"] = "zh"
        app.launch()
        if element("pairLinkField").waitForExistence(timeout: 4) {
            app.open(try XCTUnwrap(URL(string: link)))
            if app.buttons["pairConnect"].waitForExistence(timeout: 5) { app.buttons["pairConnect"].tap() }
        }
        wait(element("star-thread_demo_main"), seconds: 20)
    }

    private func element(_ id: String) -> XCUIElement {
        app.descendants(matching: .any).matching(identifier: id).firstMatch
    }

    /// Whatever carries these words: a row may read its texts as one.
    private func saying(_ words: String) -> XCUIElement {
        app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", words)).firstMatch
    }

    private func wait(_ e: XCUIElement, seconds: TimeInterval = 12, file: StaticString = #filePath, line: UInt = #line) {
        XCTAssertTrue(e.waitForExistence(timeout: seconds), "Expected \(e)", file: file, line: line)
    }

    private func says(_ e: XCUIElement, _ words: String, file: StaticString = #filePath, line: UInt = #line) {
        let right = expectation(for: NSPredicate(format: "exists == true AND label CONTAINS %@", words), evaluatedWith: e)
        XCTAssertEqual(XCTWaiter().wait(for: [right], timeout: 8), .completed, "expected \(words): \(e.exists ? e.label : "not there")", file: file, line: line)
    }

    /// The picture, and beside it every label still in Chinese on an English page, to be read through.
    private func shot(_ label: String) throws {
        guard let directory = env["CATCAFE_SCREENSHOT_DIR"] else { return }
        let file = URL(fileURLWithPath: directory).appendingPathComponent(label + ".png")
        sleep(1)
        try XCUIScreen.main.screenshot().pngRepresentation.write(to: file)
        guard label.hasPrefix("en-") else { return }
        let labels = app.descendants(matching: .any).matching(NSPredicate(format: "label MATCHES %@", ".*[\\u4e00-\\u9fff].*")).allElementsBoundByIndex.map(\.label)
        try Set(labels).sorted().joined(separator: "\n").write(to: file.deletingPathExtension().appendingPathExtension("txt"), atomically: true, encoding: .utf8)
    }
}

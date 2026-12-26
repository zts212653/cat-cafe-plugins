import XCTest
@testable import CatCafeKit

/// The desktop's rule (`textFold.ts`, `CollapsibleMarkdown.tsx`), case for case.
final class TextFoldTests: XCTestCase {
    private func lines(_ count: Int) -> String {
        (1...count).map { "line \($0)" }.joined(separator: "\n")
    }

    func testTwentyLinesShowWhole() {
        XCTAssertNil(TextFold.hiddenLines(lines(20)))
        XCTAssertNil(TextFold.hiddenLines(""))
        XCTAssertNil(TextFold.hiddenLines(" \n\n "))
    }

    func testTwentyOneLinesFoldAndOneIsLeftOut() {
        XCTAssertEqual(TextFold.hiddenLines(lines(21)), 1)
        XCTAssertEqual(TextFold.hiddenLines(lines(57)), 37)
    }

    func testTrailingBlankLinesDoNotFoldButAreCounted() {
        // 20 lines and a blank tail: whole, as `text.trimEnd()` on the desktop.
        XCTAssertNil(TextFold.hiddenLines(lines(20) + "\n\n\n"))
        // 21 lines and two trailing breaks: folds, and the desktop's count takes the untrimmed lines.
        XCTAssertEqual(TextFold.hiddenLines(lines(21) + "\n\n"), 3)
    }

    func testBlankLinesInsideCount() {
        let text = (1...11).map { "paragraph \($0)" }.joined(separator: "\n\n")
        XCTAssertEqual(TextFold.hiddenLines(text), 1)
    }

    func testCRLFIsOneBreak() {
        let text = (1...21).map { "line \($0)" }.joined(separator: "\r\n")
        XCTAssertEqual(TextFold.hiddenLines(text), 1)
    }
}

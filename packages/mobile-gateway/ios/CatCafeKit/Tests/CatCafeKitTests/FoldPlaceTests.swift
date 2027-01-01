import XCTest
@testable import CatCafeKit

final class FoldPlaceTests: XCTestCase {
    func testOpeningKeepsTheTopWhereItWas() {
        XCTAssertEqual(FoldPlace.top(was: 300, opening: true, visibleTop: 100), 300)
        // Even above the visible part: the lines he was reading below it stay where they are.
        XCTAssertEqual(FoldPlace.top(was: -200, opening: true, visibleTop: 100), -200)
    }

    func testClosingBringsATopThatWasOutOfSightJustInside() {
        XCTAssertEqual(FoldPlace.top(was: 300, opening: false, visibleTop: 100), 300)
        XCTAssertEqual(FoldPlace.top(was: -2400, opening: false, visibleTop: 100), 108)
    }

    func testTheOffsetPutsThePointThereWithinReach() {
        // A body whose top is at 5000 in the content, wanted 300 down the frame.
        XCTAssertEqual(FoldPlace.offset(contentY: 5000, at: 300, insetTop: 100, insetBottom: 0, contentHeight: 9000, frameHeight: 800), 4700)
        // Never past the end of the content...
        XCTAssertEqual(FoldPlace.offset(contentY: 8900, at: 100, insetTop: 100, insetBottom: 20, contentHeight: 9000, frameHeight: 800), 8220)
        // ...nor above its start.
        XCTAssertEqual(FoldPlace.offset(contentY: 50, at: 300, insetTop: 100, insetBottom: 0, contentHeight: 9000, frameHeight: 800), -100)
        // Content shorter than the frame stays at its start.
        XCTAssertEqual(FoldPlace.offset(contentY: 200, at: 100, insetTop: 100, insetBottom: 0, contentHeight: 300, frameHeight: 800), -100)
    }
}

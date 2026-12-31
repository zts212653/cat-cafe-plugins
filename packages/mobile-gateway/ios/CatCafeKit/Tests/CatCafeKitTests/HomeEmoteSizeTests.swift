import CoreGraphics
import XCTest
@testable import CatCafeKit

final class HomeEmoteSizeTests: XCTestCase {
    /// A `width`×`height` alpha map, rows from the top, drawn (255) inside `box` and `faint` elsewhere.
    private func alpha(_ width: Int, _ height: Int, drawn box: (x: Int, y: Int, w: Int, h: Int)?, faint: UInt8 = 0) -> [UInt8] {
        var out = [UInt8](repeating: faint, count: width * height)
        guard let box else { return out }
        for y in box.y..<(box.y + box.h) {
            for x in box.x..<(box.x + box.w) { out[y * width + x] = 255 }
        }
        return out
    }

    func testTheDrawnBoxIsTheSmallestAroundWhatIsDrawn() throws {
        let box = try XCTUnwrap(HomeEmotes.drawnBox(alpha: alpha(10, 8, drawn: (2, 1, 5, 3)), width: 10, height: 8))
        XCTAssertEqual(box.x, 2)
        XCTAssertEqual(box.y, 1)
        XCTAssertEqual(box.width, 5)
        XCTAssertEqual(box.height, 3)
    }

    func testAFaintEdgeIsNotDrawn() throws {
        // Up to 24 of 255 is a shadow's edge, not the cat (opus56's measure).
        let faint = HomeEmotes.drawnBox(alpha: alpha(10, 8, drawn: (3, 2, 2, 2), faint: 24), width: 10, height: 8)
        XCTAssertEqual(faint?.width, 2)
        XCTAssertEqual(faint?.height, 2)
        let seen = HomeEmotes.drawnBox(alpha: alpha(10, 8, drawn: (3, 2, 2, 2), faint: 25), width: 10, height: 8)
        XCTAssertEqual(seen?.width, 10, "above 24 counts as drawn")
    }

    func testNothingDrawnHasNoBox() {
        XCTAssertNil(HomeEmotes.drawnBox(alpha: alpha(4, 4, drawn: nil), width: 4, height: 4))
        XCTAssertNil(HomeEmotes.drawnBox(alpha: [255], width: 4, height: 4), "a map of the wrong size")
    }

    func testAWidePictureGetsAsLargeAsOnTheDesktop() {
        // [贴贴]: two cats side by side, 72% of the square high. 1.3 / 0.72 would be 1.81, so 1.55 stops it first:
        // the same cats as on the desktop, and still lower than 1.3 letters.
        let size = HomeEmotes.drawnSize(share: CGSize(width: 0.97, height: 0.72), pointSize: 17)
        XCTAssertEqual(size.height, 19, "0.72 × 1.55 × 17 = 19.0")
        XCTAssertEqual(size.width, 26, "0.97 × 1.55 × 17 = 25.6")
    }

    func testATallPictureStopsAt1_3LettersHigh() {
        let size = HomeEmotes.drawnSize(share: CGSize(width: 0.8, height: 0.9), pointSize: 17)
        XCTAssertEqual(size.height, 22, "1.3 × 17, rounded: the line opens no more than before")
        XCTAssertEqual(size.width, 20, "0.8 × (1.3 / 0.9) × 17 = 19.6")
    }

    func testASquareFaceStaysAt1_3() {
        let size = HomeEmotes.drawnSize(share: CGSize(width: 0.95, height: 0.97), pointSize: 17)
        XCTAssertEqual(size.height, 22)
        XCTAssertEqual(size.width, 22, "0.95 × (1.3 / 0.97) × 17 = 21.6")
    }

    func testNothingGrowsPastTheDesktops1_55() {
        let size = HomeEmotes.drawnSize(share: CGSize(width: 0.6, height: 0.5), pointSize: 20)
        XCTAssertEqual(size.height, 16, "0.5 × 1.55 × 20 = 15.5: k stops at 1.55")
        XCTAssertEqual(size.width, 19, "0.6 × 1.55 × 20 = 18.6")
    }
}

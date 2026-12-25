@testable import CatCafeKit
import XCTest

final class FollowNewestTests: XCTestCase {
    /// The list lays the new row out before or after the view hears of it; both orders are real.
    func testALongMessageIsFollowedThoughItPutsTheBottomAScreenAway() {
        var before = FollowNewest(version: 1)
        before.reached(bottom: false, version: 2)
        XCTAssertTrue(before.arrived(version: 2))

        var after = FollowNewest(version: 1)
        XCTAssertTrue(after.arrived(version: 2))
        after.reached(bottom: false, version: 2)
        XCTAssertTrue(after.following)
        after.reached(bottom: true, version: 2)
        after.settled(version: 2)
        XCTAssertTrue(after.arrived(version: 3), "and the one after it")
    }

    func testAReaderWhoScrolledUpIsLeftThere() {
        var list = FollowNewest(version: 1)
        list.reached(bottom: false, version: 1)
        XCTAssertFalse(list.arrived(version: 2))
        XCTAssertFalse(list.arrived(version: 3))
        list.reached(bottom: true, version: 3)
        XCTAssertTrue(list.arrived(version: 4), "back at the bottom, it follows again")
    }

    func testAReplyTheReaderOpenedAtTheBottomIsNotScrolledPast() {
        var list = FollowNewest(version: 1)
        list.reached(bottom: false, version: 1)
        XCTAssertFalse(list.arrived(version: 2))
    }

    func testAFingerStopsTheFollowingEvenWhileALongMessageComesIn() {
        var list = FollowNewest(version: 1)
        XCTAssertTrue(list.arrived(version: 2))
        list.reached(bottom: false, version: 2)
        list.moved(version: 2)
        XCTAssertFalse(list.following)
        XCTAssertFalse(list.arrived(version: 3))
        list.landed(version: 3)
        XCTAssertTrue(list.arrived(version: 4), "what the owner sends is always followed")
    }
}

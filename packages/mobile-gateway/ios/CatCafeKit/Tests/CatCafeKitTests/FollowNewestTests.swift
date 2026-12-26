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
        list.grabbed(version: 2)
        XCTAssertFalse(list.following)
        XCTAssertFalse(list.released(version: 2))
        XCTAssertFalse(list.arrived(version: 3))
    }

    /// A drag starts within reach of the bottom, and a reply is still being written.
    func testADragAwayFromTheBottomIsNotPulledBackByWhatComesInDuringIt() {
        var list = FollowNewest(version: 1)
        list.grabbed(version: 1)
        XCTAssertFalse(list.arrived(version: 2), "the finger has the list")
        list.reached(bottom: false, version: 2)
        XCTAssertFalse(list.arrived(version: 3), "and it still glides")
        XCTAssertFalse(list.released(version: 3))
        XCTAssertFalse(list.arrived(version: 4))
    }

    func testAFingerThatLetsGoAtTheBottomGoesOnFollowing() {
        var list = FollowNewest(version: 1)
        list.grabbed(version: 1)
        XCTAssertFalse(list.released(version: 1), "nothing came")
        list.grabbed(version: 1)
        XCTAssertFalse(list.arrived(version: 2))
        XCTAssertTrue(list.released(version: 2), "what came meanwhile")
        list.reached(bottom: false, version: 2)
        XCTAssertTrue(list.arrived(version: 3), "though it was long, and measured only then")
    }

    /// A jump to a quoted message takes over from a drag that was still ending.
    func testComingToRestElsewhereEndsTheDrag() {
        var list = FollowNewest(version: 1)
        list.grabbed(version: 1)
        list.reached(bottom: false, version: 1)
        list.rest(version: 1)
        XCTAssertFalse(list.arrived(version: 2))
        list.reached(bottom: true, version: 2)
        XCTAssertTrue(list.arrived(version: 3), "back at the bottom, it follows again")
    }

    func testWhatTheOwnerWritesIsFollowedFromAnywhereAndThoughItIsLong() {
        var list = FollowNewest(version: 1)
        list.reached(bottom: false, version: 1)
        XCTAssertFalse(list.arrived(version: 2))
        list.grabbed(version: 2)
        list.wrote()
        XCTAssertTrue(list.arrived(version: 3))
        list.reached(bottom: true, version: 3)
        list.reached(bottom: false, version: 3)
        XCTAssertTrue(list.arrived(version: 4))
        XCTAssertFalse(list.released(version: 4), "the glide ended when it was sent to the bottom")
        XCTAssertTrue(list.following)
    }
}

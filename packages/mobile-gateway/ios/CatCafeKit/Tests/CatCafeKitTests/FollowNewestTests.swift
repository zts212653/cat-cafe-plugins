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
        XCTAssertFalse(list.released(version: 2, nearBottom: false))
        XCTAssertFalse(list.arrived(version: 3))
    }

    /// A drag starts within reach of the bottom, and a reply is still being written.
    func testADragAwayFromTheBottomIsNotPulledBackByWhatComesInDuringIt() {
        var list = FollowNewest(version: 1)
        list.grabbed(version: 1)
        XCTAssertFalse(list.arrived(version: 2), "the finger has the list")
        list.reached(bottom: false, version: 2)
        XCTAssertFalse(list.arrived(version: 3), "and it still glides")
        XCTAssertFalse(list.released(version: 3, nearBottom: false))
        XCTAssertFalse(list.arrived(version: 4))
    }

    /// Seen on the phone: the last report during the drag said the bottom was in reach, and the list stopped 1450 points
    /// above it.
    func testWhereTheListStoppedCountsNotWhatWasLastReported() {
        var dragged = FollowNewest(version: 1)
        dragged.grabbed(version: 1)
        dragged.reached(bottom: false, version: 2)
        dragged.reached(bottom: true, version: 2)
        XCTAssertFalse(dragged.released(version: 9, nearBottom: false), "pulled back when let go")
        XCTAssertFalse(dragged.arrived(version: 10), "pulled back by the next one")

        var jumped = FollowNewest(version: 1)
        jumped.reached(bottom: true, version: 2)
        jumped.rest(version: 2, nearBottom: false)
        XCTAssertFalse(jumped.arrived(version: 3), "taken away from the message it was sent to")
    }

    func testAFingerThatLetsGoAtTheBottomGoesOnFollowing() {
        var list = FollowNewest(version: 1)
        list.grabbed(version: 1)
        XCTAssertFalse(list.released(version: 1, nearBottom: true), "nothing came")
        list.grabbed(version: 1)
        XCTAssertFalse(list.arrived(version: 2))
        XCTAssertTrue(list.released(version: 2, nearBottom: true), "what came meanwhile")
        list.reached(bottom: false, version: 2)
        XCTAssertTrue(list.arrived(version: 3), "though it was long, and measured only then")
    }

    /// Both wait for the finger to be off, and either can be first: the older page going in, or `released`.
    func testAnOlderPageGoesByWhereTheFingerLeftTheListWhicheverIsFirst() {
        // Seen on the phone: back at the bottom, with nothing reported since the list was away from it.
        var returned = FollowNewest(version: 1)
        returned.grabbed(version: 1)
        returned.reached(bottom: false, version: 1)
        var other = returned
        XCTAssertTrue(returned.olderPageGoesIn(version: 1, nearBottom: true), "taken to the message on top")
        XCTAssertFalse(returned.released(version: 1, nearBottom: true), "the page has seen to it")
        XCTAssertTrue(returned.arrived(version: 2))
        XCTAssertFalse(other.released(version: 1, nearBottom: true))
        XCTAssertTrue(other.olderPageGoesIn(version: 1, nearBottom: true))

        // And the other way round: away from the bottom, last reported to be there.
        var left = FollowNewest(version: 1)
        left.grabbed(version: 1)
        left.reached(bottom: true, version: 1)
        other = left
        XCTAssertFalse(left.olderPageGoesIn(version: 1, nearBottom: false), "pulled back to the newest message")
        XCTAssertFalse(left.released(version: 1, nearBottom: false))
        XCTAssertFalse(left.arrived(version: 2))
        XCTAssertFalse(other.released(version: 1, nearBottom: false))
        XCTAssertFalse(other.olderPageGoesIn(version: 1, nearBottom: false))
    }

    /// A long message is still being measured: the bottom is a screen away, and the reader did not leave it.
    func testAnOlderPageWithNoFingerInvolvedChangesNothing() {
        var list = FollowNewest(version: 1)
        XCTAssertTrue(list.arrived(version: 2))
        list.reached(bottom: false, version: 2)
        XCTAssertTrue(list.olderPageGoesIn(version: 2, nearBottom: false))
        list.settled(version: 2)
        list.reached(bottom: false, version: 2)
        XCTAssertFalse(list.olderPageGoesIn(version: 2, nearBottom: true))
    }

    /// A jump to a quoted message takes over from a drag that was still ending.
    func testComingToRestElsewhereEndsTheDrag() {
        var list = FollowNewest(version: 1)
        list.grabbed(version: 1)
        list.reached(bottom: false, version: 1)
        list.rest(version: 1, nearBottom: false)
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
        XCTAssertFalse(list.released(version: 4, nearBottom: false), "the glide ended when it was sent to the bottom")
        XCTAssertTrue(list.following)
    }
}

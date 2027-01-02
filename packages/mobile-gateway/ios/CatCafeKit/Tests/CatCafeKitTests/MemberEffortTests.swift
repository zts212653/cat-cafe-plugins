import XCTest
@testable import CatCafeKit

final class MemberEffortTests: XCTestCase {
    private func row(_ json: String) throws -> MemberEffort { try JSONDecoder().decode(MemberEffort.self, from: Data(json.utf8)) }

    func testARowSaysWhatTheNextRunUses() throws {
        let own = try row(#"{"catId":"opus55","displayName":"宪宪","options":["low","high","max"],"override":null,"inherited":"max","effective":"max","isParticipant":true}"#)
        XCTAssertEqual([own.override, own.effective], [nil, "max"])
        // A level set here that the cat's model no longer takes: the host runs it at its own.
        let stale = try row(#"{"catId":"opus55","options":["low"],"override":"ultra","inherited":"low","effective":"low","isParticipant":true}"#)
        XCTAssertEqual(stale.effective, "low")
        // The sparse rows an older host answers for a scheduled run.
        XCTAssertEqual(try row(#"{"catId":"opus55","override":"high","inherited":"max"}"#).effective, "high")
    }

    func testTheCatsOwnNextRunIsReadAndAPickTakesItsPlace() throws {
        let cat = try row(#"{"catId":"opus55","options":["low","max"],"override":null,"inherited":"max","effective":"max","isParticipant":true,"nextEffort":{"effort":"low","setAt":1}}"#)
        XCTAssertEqual([cat.next, cat.effective], ["low", "max"])
        XCTAssertEqual(cat.upcoming, "low", "the desktop shows the next run's level too")
        XCTAssertNil(cat.choosing("low").next)
        XCTAssertNil(try row(#"{"catId":"opus55","override":null,"inherited":"max","nextEffort":null}"#).next)
    }

    func testPickingItsOwnLevelSetsNothing() {
        let cat = MemberEffort(catId: "a", options: ["low", "high"], override: "low", inherited: "high")
        XCTAssertNil(cat.request(for: "high"))
        XCTAssertEqual(cat.request(for: "low"), "low")
        XCTAssertEqual(cat.choosing("high"), MemberEffort(catId: "a", options: ["low", "high"], inherited: "high"))
    }

    func testALevelHeSetHereStandsOverTheCatsOwnPick() {
        let cat = MemberEffort(catId: "a", options: ["low", "high", "max"], override: "high", inherited: "max", next: "low")
        XCTAssertEqual(cat.upcoming, "high")
    }

    /// Without it there would be no way back to what the cat runs at by itself.
    func testItsOwnLevelCanBePickedEvenWhenItsModelDoesNotListIt() {
        XCTAssertEqual(MemberEffort(catId: "a", options: ["low", "high"], inherited: "").levels, ["", "low", "high"])
        XCTAssertEqual(MemberEffort(catId: "a", options: ["low", "high"], inherited: "high").levels, ["low", "high"])
    }

    func testLevelsAreWrittenWithACapital() {
        XCTAssertEqual(["low", "xhigh", "persistent"].map(MemberEffort.title), ["Low", "XHigh", "Persistent"])
    }
}

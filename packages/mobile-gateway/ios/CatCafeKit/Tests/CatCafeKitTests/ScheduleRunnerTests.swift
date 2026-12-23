@testable import CatCafeKit
import XCTest

/// Who a scheduled task wakes once approved, and where its coming run takes the effort from: as `ScheduleRunner.tsx`.
final class ScheduleRunnerTests: XCTestCase {
    private func proposal(_ kind: String, status: String = "pending", params: String, snapshotParams: String = "{}") throws -> JSONValue {
        let task = #"{"templateId":"reminder","deliveryThreadId":"thread_demo_main","params":\#(kind == "create" ? params : snapshotParams)}"#
        let mutation = switch kind {
        case "create": #"{"kind":"create","task":\#(task)}"#
        case "update": #"{"kind":"update","params":\#(params),"taskSnapshot":\#(task)}"#
        default: #"{"kind":"delete","taskSnapshot":\#(task)}"#
        }
        return try JSONDecoder().decode(JSONValue.self, from: Data(#"{"proposalId":"p","status":"\#(status)","mutation":\#(mutation)}"#.utf8))
    }

    private func cats() throws -> [HostCatMetadata] {
        try JSONDecoder().decode([HostCatMetadata].self, from: Data(#"[{"id":"opus55"},{"id":"gemini-neon","isDefaultResponder":true}]"#.utf8))
    }

    private let takesCat = [ScheduleTemplate(templateId: "reminder", label: "定时提醒", paramSchema: .object(["targetCatId": .object([:])]))]

    func testANamedCatRunsItAtTheEffortOfTheConversationItGoesTo() throws {
        let runner = try XCTUnwrap(ScheduleRunner(proposal: proposal("create", params: #"{"targetCatId":"opus55"}"#), templates: [], cats: cats()))
        XCTAssertEqual(runner.catId, "opus55")
        XCTAssertFalse(runner.isDefault)
        XCTAssertEqual(runner.effortThreadId, "thread_demo_main")
    }

    /// An update carries the task's whole new parameters: the cat of the old ones no longer runs it.
    func testAnUpdateIsRunByTheCatOfItsNewParameters() throws {
        let moved = try ScheduleRunner(proposal: proposal("update", params: #"{"targetCatId":"gemini-neon"}"#, snapshotParams: #"{"targetCatId":"opus55"}"#),
                                       templates: takesCat, cats: cats())
        XCTAssertEqual(moved?.catId, "gemini-neon")
        let unnamed = try ScheduleRunner(proposal: proposal("update", params: "{}", snapshotParams: #"{"targetCatId":"opus55"}"#),
                                         templates: takesCat, cats: cats())
        XCTAssertEqual(unnamed?.catId, "gemini-neon")
        XCTAssertEqual(unnamed?.isDefault, true)
    }

    /// Only a template that takes a cat wakes one; which template it is may be unknown.
    func testATaskThatTakesNoCatHasNoRunner() throws {
        let plain = [ScheduleTemplate(templateId: "reminder", label: "清理", paramSchema: .object(["days": .object([:])]))]
        XCTAssertNil(try ScheduleRunner(proposal: proposal("create", params: "{}"), templates: plain, cats: cats()))
        XCTAssertNil(try ScheduleRunner(proposal: proposal("create", params: "{}"), templates: [], cats: cats()))
    }

    /// Decided, or a deletion: no run is coming, so there is no effort to tell.
    func testNoEffortWhereNoRunIsComing() throws {
        let named = #"{"targetCatId":"opus55"}"#
        XCTAssertNil(try XCTUnwrap(ScheduleRunner(proposal: proposal("create", status: "approved", params: named), templates: [], cats: cats())).effortThreadId)
        XCTAssertNil(try XCTUnwrap(ScheduleRunner(proposal: proposal("delete", params: "{}", snapshotParams: named), templates: [], cats: cats())).effortThreadId)
        XCTAssertNotNil(try XCTUnwrap(ScheduleRunner(proposal: proposal("create", status: "applying", params: named), templates: [], cats: cats())).effortThreadId)
    }
}

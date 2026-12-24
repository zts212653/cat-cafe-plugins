@testable import CatCafeKit
import os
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

/// What the cards show while the list is read again and again: the newest read, whichever answer comes last.
@MainActor
final class ScheduleRunsTests: XCTestCase {
    private var client: GatewayClient!
    private let named = #"{"proposalId":"p","status":"pending","mutation":{"kind":"create","task":{"templateId":"reminder","deliveryThreadId":"thread_demo_main","params":{"targetCatId":"opus55"}}}}"#

    override func setUp() async throws {
        HeldProtocol.reset()
        client = GatewayClient(endpoint: GatewayEndpoint(host: nil, ip: "127.0.0.1", port: 8743, fingerprint: String(repeating: "ab", count: 32)),
                               deviceKey: "mgk_demo_key", protocolClasses: [HeldProtocol.self])
    }

    private func proposal() throws -> JSONValue { try JSONDecoder().decode(JSONValue.self, from: Data(named.utf8)) }
    private func effort(_ value: String) -> String { #"{"members":[{"catId":"opus55","override":"\#(value)"}]}"# }

    func testAnEarlierReadThatAnswersLastChangesNothing() async throws {
        let runs = ScheduleRuns()
        let earlier = runs.read([try proposal()], cats: [], client: client)
        let slow = try await HeldProtocol.next("/efforts")
        let newer = runs.read([try proposal()], cats: [], client: client)
        try await HeldProtocol.next("/efforts").answer(200, effort("high"))
        await newer.value
        XCTAssertEqual(runs.byProposal["p"]?.effort, .chosen("high"))
        slow.answer(200, effort("low"))
        await earlier.value
        XCTAssertEqual(runs.byProposal["p"]?.effort, .chosen("high"), "the same cat in the same conversation, read before it was changed")
    }

    func testAnotherPairingTakesNothingFromTheLast() async throws {
        let runs = ScheduleRuns()
        let last = runs.read([try proposal()], cats: [], client: client)
        let slow = try await HeldProtocol.next("/efforts")
        runs.reset()
        slow.answer(200, effort("low"))
        await last.value
        XCTAssertTrue(runs.byProposal.isEmpty)
    }
}

/// Keeps each request until the test answers it, in the order it likes; templates answer at once.
final class HeldProtocol: URLProtocol, @unchecked Sendable {
    private static let held = OSAllocatedUnfairLock(initialState: [HeldProtocol]())

    static func reset() { held.withLock { $0 = [] } }

    static func next(_ suffix: String) async throws -> HeldProtocol {
        for _ in 0..<1000 {
            let found = held.withLock { waiting in
                waiting.firstIndex { $0.request.url?.path.hasSuffix(suffix) == true }.map { waiting.remove(at: $0) }
            }
            if let found { return found }
            try await Task.sleep(for: .milliseconds(5))
        }
        throw URLError(.timedOut)
    }

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func stopLoading() {}

    override func startLoading() {
        if request.url?.path.hasSuffix("/templates") == true { return answer(200, #"{"templates":[]}"#) }
        Self.held.withLock { $0.append(self) }
    }

    func answer(_ status: Int, _ body: String) {
        guard let url = request.url, let response = HTTPURLResponse(url: url, statusCode: status, httpVersion: "HTTP/1.1", headerFields: nil) else { return }
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: Data(body.utf8))
        client?.urlProtocolDidFinishLoading(self)
    }
}

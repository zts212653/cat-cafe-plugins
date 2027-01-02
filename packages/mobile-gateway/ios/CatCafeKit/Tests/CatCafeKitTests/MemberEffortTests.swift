import Foundation
import XCTest
@testable import CatCafeKit

private final class CreateConversationStubProtocol: URLProtocol, @unchecked Sendable {
    nonisolated(unsafe) static var handler: ((URLRequest, Data?) throws -> (Int, Data))?

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

    private static func bodyData(of request: URLRequest) -> Data? {
        if let body = request.httpBody { return body }
        guard let stream = request.httpBodyStream else { return nil }
        stream.open()
        defer { stream.close() }
        var data = Data()
        var buffer = [UInt8](repeating: 0, count: 4096)
        while stream.hasBytesAvailable {
            let count = stream.read(&buffer, maxLength: buffer.count)
            if count <= 0 { break }
            data.append(buffer, count: count)
        }
        return data
    }

    override func startLoading() {
        guard let handler = Self.handler else {
            client?.urlProtocol(self, didFailWithError: URLError(.unknown))
            return
        }
        do {
            let (status, body) = try handler(request, Self.bodyData(of: request))
            let response = HTTPURLResponse(
                url: request.url!,
                statusCode: status,
                httpVersion: "HTTP/1.1",
                headerFields: ["Content-Type": "application/json"]
            )!
            client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
            client?.urlProtocol(self, didLoad: body)
            client?.urlProtocolDidFinishLoading(self)
        } catch {
            client?.urlProtocol(self, didFailWithError: error)
        }
    }

    override func stopLoading() {}
}

final class MemberEffortTests: XCTestCase {
    override func tearDown() {
        CreateConversationStubProtocol.handler = nil
        super.tearDown()
    }

    private func row(_ json: String) throws -> MemberEffort { try JSONDecoder().decode(MemberEffort.self, from: Data(json.utf8)) }

    private func meta(_ json: String) throws -> [HostCatMetadata] {
        try JSONDecoder().decode(HostCatsMetadataResponse.self, from: Data(json.utf8)).cats
    }

    private func makeClient() -> GatewayClient {
        let endpoint = GatewayEndpoint(host: nil, ip: "127.0.0.1", port: 8443, fingerprint: "aa:bb")
        return GatewayClient(endpoint: endpoint, deviceKey: "demo-key", protocolClasses: [CreateConversationStubProtocol.self])
    }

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

    func testDraftRowsBuildFromHostMetadataAndDraftOverrides() throws {
        let cats = try meta(#"""
        {"cats":[
          {"id":"opus55","nickname":"宪宪","effortOptions":["low","medium","high","xhigh","max"],"defaultEffort":"max"},
          {"id":"codex63-astra","nickname":"小星星","effortOptions":["low","medium","high","xhigh","max","ultra","persistent"],"defaultEffort":"xhigh"},
          {"id":"native-cat","nickname":"原装猫","effortOptions":["low","high"],"defaultEffort":null},
          {"id":"plain-cat","nickname":"无档猫"}
        ]}
        """#)

        let rows = MemberEffort.draftRows(from: cats, chosen: [
            "opus55": "high",
            "codex63-astra": "xhigh",       // equals inherited -> treated as no override
            "native-cat": "ultra",          // unsupported by model -> falls back to inherited
        ])
        XCTAssertEqual(rows.map(\.catId), ["opus55", "codex63-astra", "native-cat"])
        XCTAssertEqual(rows[0].displayName, "宪宪")
        XCTAssertEqual(rows[0].override, "high")
        XCTAssertEqual(rows[0].effective, "high")
        XCTAssertNil(rows[1].override)
        XCTAssertEqual(rows[1].effective, "xhigh")
        XCTAssertNil(rows[2].override)
        XCTAssertEqual(rows[2].inherited, "")
        XCTAssertEqual(rows[2].levels, ["", "low", "high"])

        let normalized = MemberEffort.normalizedDraftEfforts([
            "opus55": "high",
            "codex63-astra": "xhigh",
            "native-cat": "ultra",
            "plain-cat": "high",
            "unloaded-cat": "medium",
        ], cats: cats)
        XCTAssertEqual(normalized, ["opus55": "high", "unloaded-cat": "medium"])
    }

    func testCreateConversationSendsMemberEffortsAndOmitsWhenEmpty() async throws {
        var bodies: [[String: Any]] = []
        let convoJSON = Data(#"{"conversation":{"id":"thread_demo_new_1","title":"新对话","pinned":false,"status":{"kind":"idle","text":"安静","at":1},"running":0,"needsYou":0,"unread":0,"lastHumanAt":1}}"#.utf8)
        CreateConversationStubProtocol.handler = { _, data in
            let obj = try XCTUnwrap(data.flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] })
            bodies.append(obj)
            return (201, convoJSON)
        }
        let client = makeClient()

        _ = try await client.createConversation(
            clientId: "11111111-1111-4111-8111-111111111111",
            preferredCats: [],
            memberEfforts: ["opus55": "high", "codex63-astra": "persistent"]
        )
        _ = try await client.createConversation(
            clientId: "22222222-2222-4222-8222-222222222222",
            preferredCats: [],
            memberEfforts: [:]
        )

        XCTAssertEqual(bodies.count, 2)
        XCTAssertEqual(bodies[0]["memberEfforts"] as? [String: String], ["opus55": "high", "codex63-astra": "persistent"])
        XCTAssertNil(bodies[1]["memberEfforts"], "empty map must be omitted for older gateways")
    }

    func testCreateConversationFallsBackWithoutMemberEffortsWhenOlderGatewayReturns400() async throws {
        var bodies: [[String: Any]] = []
        let convoJSON = Data(#"{"conversation":{"id":"thread_demo_new_2","title":"新对话","pinned":false,"status":{"kind":"idle","text":"安静","at":1},"running":0,"needsYou":0,"unread":0,"lastHumanAt":1}}"#.utf8)
        CreateConversationStubProtocol.handler = { _, data in
            let obj = try XCTUnwrap(data.flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] })
            bodies.append(obj)
            if obj["memberEfforts"] != nil {
                return (400, Data(#"{"code":"bad_request","message":"unknown field memberEfforts"}"#.utf8))
            }
            return (201, convoJSON)
        }
        let client = makeClient()
        let key = "33333333-3333-4333-8333-333333333333"
        let created = try await client.createConversation(
            clientId: key,
            preferredCats: [],
            memberEfforts: ["opus55": "high"]
        )
        XCTAssertEqual(created.id, "thread_demo_new_2")
        XCTAssertEqual(bodies.count, 2)
        XCTAssertEqual(bodies[0]["clientId"] as? String, key)
        XCTAssertEqual(bodies[0]["memberEfforts"] as? [String: String], ["opus55": "high"])
        XCTAssertEqual(bodies[1]["clientId"] as? String, key, "retry must preserve idempotency clientId")
        XCTAssertNil(bodies[1]["memberEfforts"])
    }
}

import Foundation
import XCTest
@testable import CatCafeKit

/// The slip under an approved open-thread card: its words from `GET /v1/glance`, its state from home.
/// All ids, names and words here are made up (the repository is public).
final class DispatchSlipTests: XCTestCase {
    private let endpoint = GatewayEndpoint(host: nil, ip: "127.0.0.1", port: 8743, fingerprint: String(repeating: "ab", count: 32))
    private let line = "thread_demo_line"

    override func tearDown() {
        StubProtocol.reset()
        super.tearDown()
    }

    private func decode<T: Decodable>(_ type: T.Type, _ json: String) throws -> T {
        try JSONDecoder().decode(type, from: Data(json.utf8))
    }

    private func working(_ catId: String?) throws -> [WorkingItem] {
        let cat = catId.map { #","cat":{"id":"\#($0)","name":"示例-\#($0)"}"# } ?? ""
        return try decode([WorkingItem].self, #"[{"id":"\#(line)","title":"示例线","parentId":"thread_demo_parent","startedAt":1795960000000\#(cat)}]"#)
    }

    private func waiting(_ conversationId: String) throws -> [WaitingItem] {
        try decode([WaitingItem].self, #"[{"id":"wait_demo_1","kind":"approval","conversationId":"\#(conversationId)","conversationName":"示例线","line":"示例","text":"","at":1795960000000}]"#)
    }

    private func glance(lineCat: String = "opus55") -> ConversationGlance {
        ConversationGlance(
            conversationId: line,
            line: .init(cat: CatRef(id: lineCat, name: "示例-\(lineCat)"), text: "示例：条子接上了。", at: 1795960000100, messageId: "msg_demo_l1")
        )
    }

    func testTheGlanceDecodesAsTheGatewayWritesIt() throws {
        let json = #"""
        {"items":[
          {"conversationId":"thread_demo_line",
           "line":{"cat":{"id":"opus55","name":"示例布偶","model":null,"avatarUrl":"/v1/avatars/opus55"},"text":"示例：条子接上了。","at":1795960000100,"messageId":"msg_demo_l1"},
           "work":{"title":"示例海报","messageId":"msg_demo_w1","at":1795960000200,
                   "block":{"kind":"work","contentRef":"work:aaaa","ownerRevision":2,"title":"示例海报","mediaKind":"html","mime":"text/html"}}},
          {"conversationId":"thread_demo_quiet","line":null,"work":{"title":"示例截图.png","messageId":"msg_demo_w2","at":1795960000300}}
        ]}
        """#
        let items = try decode(GlanceResponse.self, json).items
        XCTAssertEqual(items.count, 2)
        XCTAssertEqual(items[0].line?.cat.name, "示例布偶")
        XCTAssertEqual(items[0].work?.block, MessageBlock.Work(contentRef: "work:aaaa", ownerRevision: 2, title: "示例海报", mediaKind: .html, mime: "text/html"))
        XCTAssertNil(items[1].line)
        XCTAssertNil(items[1].work?.block, "a work the message carries opens at its message")
        XCTAssertEqual(items[1].work?.messageId, "msg_demo_w2")
    }

    func testOneReadAsksForAllIds() async throws {
        StubProtocol.answer(status: 200, body: #"{"items":[{"conversationId":"thread_demo_a","line":null,"work":null}]}"#)
        let client = GatewayClient(endpoint: endpoint, deviceKey: "mgk_demo_key", protocolClasses: [StubProtocol.self])
        let items = try await client.glance(["thread_demo_a", "thread_demo_b"])
        XCTAssertEqual(items, [ConversationGlance(conversationId: "thread_demo_a")])
        let sent = StubProtocol.recorded
        XCTAssertEqual(sent.map(\.method), ["GET"])
        XCTAssertEqual(sent.map(\.path), ["/v1/glance"])
        XCTAssertEqual(sent.first?.query, "ids=thread_demo_a,thread_demo_b")
    }

    func testWaitingOutranksRunningAndTheRunningCatIsNamedFirst() throws {
        let running = DispatchSlip.facts(conversationId: line, working: try working("gemini-neon"), waiting: [], glance: glance())
        XCTAssertEqual(running.tone, .running)
        XCTAssertEqual(running.cat?.id, "gemini-neon", "the cat on it now, not the one that spoke last")
        XCTAssertEqual(running.lineAt, 1795960000100)

        let both = DispatchSlip.facts(conversationId: line, working: try working("gemini-neon"), waiting: try waiting(line), glance: glance())
        XCTAssertEqual(both.tone, .waiting)

        let quiet = DispatchSlip.facts(conversationId: line, working: [], waiting: try waiting("thread_demo_other"), glance: glance())
        XCTAssertEqual(quiet.tone, .quiet, "another conversation's ask is not this one's")
        XCTAssertEqual(quiet.cat?.id, "opus55", "quiet: the cat that last spoke")

        let unread = DispatchSlip.facts(conversationId: line, working: [], waiting: [], glance: nil)
        XCTAssertEqual(unread, DispatchSlip.Facts(tone: .quiet, cat: nil, lineAt: nil))
    }

    func testTheWordsAreReadAgainOnlyWhenWhatHomeSaysChanges() throws {
        let key = { (working: [WorkingItem], waiting: [WaitingItem]) in
            DispatchSlip.readKey(conversationId: self.line, working: working, waiting: waiting)
        }
        let quiet = key([], [])
        let running = key(try working("opus55"), [])
        let handedOver = key(try working("gemini-neon"), [])
        let asking = key([], try waiting(line))
        XCTAssertEqual(Set([quiet, running, handedOver, asking]).count, 4)
        XCTAssertEqual(key([], try waiting("thread_demo_other")), quiet, "nothing about this conversation changed")
    }
}

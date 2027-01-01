import Foundation
import XCTest
@testable import CatCafeKit

private final class ReactionStub: URLProtocol, @unchecked Sendable {
    nonisolated(unsafe) static var answer: ((String, String, [String: Any]) -> (Int, String))?

    override class func canInit(with _: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func stopLoading() {}

    override func startLoading() {
        var data = request.httpBody ?? Data()
        if data.isEmpty, let stream = request.httpBodyStream {
            stream.open()
            var buffer = [UInt8](repeating: 0, count: 4096)
            while stream.hasBytesAvailable {
                let n = stream.read(&buffer, maxLength: buffer.count)
                if n <= 0 { break }
                data.append(buffer, count: n)
            }
            stream.close()
        }
        let body = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] ?? [:]
        let url = request.url!
        let (status, text) = Self.answer!(request.httpMethod!, url.path, body)
        client?.urlProtocol(self, didReceive: HTTPURLResponse(url: url, statusCode: status, httpVersion: nil, headerFields: nil)!, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: Data(text.utf8))
        client?.urlProtocolDidFinishLoading(self)
    }
}

final class MessageReactionsTests: XCTestCase {
    override func tearDown() {
        ReactionStub.answer = nil
        super.tearDown()
    }

    private func message(_ extra: String) throws -> Message {
        let json = #"{"id":"m1","conversationId":"t1","author":{"kind":"cat","catId":"opus55","name":"宪宪"},"text":"示例","at":1"# + extra + "}"
        return try JSONDecoder().decode(Message.self, from: Data(json.utf8))
    }

    func testAReplyCarriesItsStickersInTheHostOrderAndAnOlderGatewayNone() throws {
        let stuck = try message(#","reactions":[{"key":"❤️","actorKind":"owner","actorId":"default-user","createdAt":5},{"key":"emote:facepalm","actorKind":"cat","actorId":"opus55","createdAt":6}]"#)
        XCTAssertEqual(stuck.reactions.map(\.key), ["❤️", "emote:facepalm"])
        XCTAssertEqual(stuck.reactions.map(\.isOwner), [true, false])
        XCTAssertEqual(try message("").reactions, [])
        XCTAssertEqual(try message(#","reactions":"odd""#).reactions, [], "an odd field costs the message nothing")
        // Kept on disk and read back, the stickers come along.
        let again = try JSONDecoder().decode(Message.self, from: JSONEncoder().encode(stuck))
        XCTAssertEqual(again.reactions, stuck.reactions)
    }

    func testTheReactionsEventIsDecoded() throws {
        let raw = SSEEvent(id: "9", event: "reactions", data: #"{"conversationId":"t1","messageId":"m1","reactions":[{"key":"🎉","actorKind":"owner","actorId":"default-user","createdAt":7}]}"#)
        guard case .reactions(let event) = try GatewayEvent(raw) else { return XCTFail("not a reactions event") }
        XCTAssertEqual(event, ReactionsEvent(conversationId: "t1", messageId: "m1", reactions: [MessageReaction(key: "🎉", createdAt: 7)]))
    }

    func testAKeyDrawsAsAnEmojiAnEmoteOrASticker() {
        XCTAssertEqual(ReactionKind(key: "❤️"), .emoji("❤️"))
        XCTAssertEqual(ReactionKind(key: "emote:facepalm"), .emote(HomeEmotes.all.first { $0.id == "facepalm" }!))
        XCTAssertEqual(ReactionKind(key: "emote:facepalm").label, "Facepalm")
        XCTAssertEqual(ReactionKind(key: "emote:nope"), .unknown("emote:nope"))
        XCTAssertEqual(ReactionKind(key: "sticker:xianxian-applied"), .sticker("xianxian-applied"))
        XCTAssertEqual(ReactionKind(key: "sticker:../secret"), .unknown("sticker:../secret"))
        XCTAssertEqual(ReactionKind.key(for: HomeEmotes.all.first { $0.id == "smile" }!), "emote:smile")
    }

    func testTheEmojisAreTheHostsQuickRowThenItsCatFaces() {
        XCTAssertEqual(MessageReactionCatalog.quick, ["❤️", "👍", "😹", "👀", "🎉", "🐾"])
        XCTAssertEqual(MessageReactionCatalog.cats.count, 11)
        XCTAssertTrue(Set(MessageReactionCatalog.quick).isDisjoint(with: MessageReactionCatalog.cats))
    }

    func testNothingLooksStuckThatTheMacHasNotTaken() {
        let now = [MessageReaction(key: "❤️"), MessageReaction(key: "👀", actorKind: "cat", actorId: "opus55")]
        XCTAssertEqual(MessageReactions.shown(now).map(\.pending), [false, false])
        // On its way on: after the others, faint. On its way off: where it was, faint. A cat's is not his to peel.
        let shown = MessageReactions.shown(now, pending: ["🎉": true, "❤️": false, "👀": false])
        XCTAssertEqual(shown.map(\.key), ["❤️", "👀", "🎉"])
        XCTAssertEqual(shown.map(\.pending), [true, false, true])
        // Asked for what is already so: nothing new.
        XCTAssertEqual(MessageReactions.shown(now, pending: ["❤️": true]).map(\.key), ["❤️", "👀"])
        XCTAssertTrue(MessageReactions.ownerHas("❤️", in: now))
        XCTAssertFalse(MessageReactions.ownerHas("👀", in: now))
    }

    func testStickingSaysWhichAndReadsTheMacsList() async throws {
        let client = GatewayClient(endpoint: GatewayEndpoint(host: nil, ip: "127.0.0.1", port: 8443, fingerprint: "aa:bb"),
                                   deviceKey: "demo-key", protocolClasses: [ReactionStub.self])
        var asked: [String] = []
        ReactionStub.answer = { method, path, body in
            asked.append("\(method) \(path) \(body["key"] as? String ?? "-") \(body["active"] as? Bool ?? false)")
            return (200, #"{"active":true,"reactions":[{"key":"❤️","actorKind":"owner","actorId":"default-user","createdAt":9}]}"#)
        }
        let result = try await client.setReaction(conversationId: "t 1", messageId: "m1", key: "❤️", active: true)
        XCTAssertEqual(asked, ["POST /v1/conversations/t 1/messages/m1/reactions ❤️ true"])
        XCTAssertEqual(result, ReactionToggle(active: true, reactions: [MessageReaction(key: "❤️", createdAt: 9)]))

        ReactionStub.answer = { _, _, _ in (400, #"{"code":"bad_request","message":"Unsupported sticker or emoji"}"#) }
        do {
            _ = try await client.setReaction(conversationId: "t1", messageId: "m1", key: "🦄", active: true)
            XCTFail("a refused key is an error")
        } catch GatewayError.http(let status, _, _) {
            XCTAssertEqual(status, 400)
        }

        ReactionStub.answer = { method, path, _ in
            asked.append("\(method) \(path)")
            return (200, #"{"reactions":[{"key":"👍","actorKind":"owner","actorId":"default-user","createdAt":12}]}"#)
        }
        let read = try await client.reactions(conversationId: "t1", messageId: "m1")
        XCTAssertEqual(asked.last, "GET /v1/conversations/t1/messages/m1/reactions", "read again on the same path")
        XCTAssertEqual(read, [MessageReaction(key: "👍", createdAt: 12)])
    }
}

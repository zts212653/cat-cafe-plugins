import Foundation
import XCTest
@testable import CatCafeKit

/// What the made-up gateway was asked, and what it answers: (status, body, ETag).
private final class AvatarStub: URLProtocol, @unchecked Sendable {
    nonisolated(unsafe) static var asked: [String?] = []
    nonisolated(unsafe) static var answer: (Int, String, String?) = (200, "", nil)

    override class func canInit(with _: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func stopLoading() {}

    override func startLoading() {
        Self.asked.append(request.value(forHTTPHeaderField: "If-None-Match"))
        let (status, body, version) = Self.answer
        let headers = version.map { ["ETag": $0] } ?? [:]
        client?.urlProtocol(self, didReceive: HTTPURLResponse(url: request.url!, statusCode: status, httpVersion: nil, headerFields: headers)!,
                            cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: Data(body.utf8))
        client?.urlProtocolDidFinishLoading(self)
    }
}

/// A cat can change its avatar on the desktop: the phone asks again with the version it holds (`If-None-Match`).
final class AvatarVersionTests: XCTestCase {
    private let client = GatewayClient(endpoint: GatewayEndpoint(host: nil, ip: "127.0.0.1", port: 8443, fingerprint: "aa:bb"),
                                       deviceKey: "demo-key", protocolClasses: [AvatarStub.self])

    override func setUp() {
        super.setUp()
        AvatarStub.asked = []
    }

    func testANewAvatarComesWithItsVersion() async throws {
        AvatarStub.answer = (200, "示例：图一", #""v-one""#)
        let fresh = try await client.avatar("/v1/avatars/opus55", holding: nil)
        XCTAssertEqual(fresh.map { String(decoding: $0.image, as: UTF8.self) }, "示例：图一")
        XCTAssertEqual(fresh?.version, #""v-one""#)
        XCTAssertEqual(AvatarStub.asked, [nil])
    }

    func testAnUnchangedAvatarIsNotSentAgain() async throws {
        AvatarStub.answer = (304, "", #""v-one""#)
        let fresh = try await client.avatar("/v1/avatars/opus55", holding: #""v-one""#)
        XCTAssertNil(fresh)
        XCTAssertEqual(AvatarStub.asked, [#""v-one""#])
    }

    func testAChangedAvatarReplacesTheOneHeld() async throws {
        AvatarStub.answer = (200, "示例：图二", #""v-two""#)
        let fresh = try await client.avatar("/v1/avatars/opus55", holding: #""v-one""#)
        XCTAssertEqual(fresh.map { String(decoding: $0.image, as: UTF8.self) }, "示例：图二")
        XCTAssertEqual(fresh?.version, #""v-two""#)
    }

    func testAMissingAvatarStillFails() async {
        AvatarStub.answer = (404, #"{"code":"avatar_not_found","message":"No avatar for this cat"}"#, nil)
        do {
            _ = try await client.avatar("/v1/avatars/opus55", holding: nil)
            XCTFail("a 404 is not an avatar")
        } catch GatewayError.http(let status, _, _) {
            XCTAssertEqual(status, 404)
        } catch {
            XCTFail("unexpected \(error)")
        }
    }
}

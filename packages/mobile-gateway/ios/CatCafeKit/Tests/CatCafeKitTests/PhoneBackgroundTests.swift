import Foundation
import XCTest
@testable import CatCafeKit

private final class BackgroundStub: URLProtocol, @unchecked Sendable {
    nonisolated(unsafe) static var answer: ((String) -> (Int, String))?

    override class func canInit(with _: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func stopLoading() {}

    override func startLoading() {
        let url = request.url!
        let (status, body) = Self.answer!(request.httpMethod! + " " + url.path + (url.query.map { "?\($0)" } ?? ""))
        client?.urlProtocol(self, didReceive: HTTPURLResponse(url: url, statusCode: status, httpVersion: nil, headerFields: nil)!, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: Data(body.utf8))
        client?.urlProtocolDidFinishLoading(self)
    }
}

/// The phone's background: what the Mac offers, what he chose, and how strongly a picture may show behind the text.
final class PhoneBackgroundTests: XCTestCase {
    private let client = GatewayClient(endpoint: GatewayEndpoint(host: nil, ip: "127.0.0.1", port: 8443, fingerprint: "aa:bb"),
                                       deviceKey: "demo-key", protocolClasses: [BackgroundStub.self])
    private let page = (252.0, 247.0, 240.0)
    private let quietText = (95.0, 93.0, 87.0)

    override func tearDown() {
        BackgroundStub.answer = nil
        super.tearDown()
    }

    func testTheOfferIsTheDesktopPictureAndTheChoicesInTheDesktopOrder() async throws {
        var asked: [String] = []
        BackgroundStub.answer = { request in
            asked.append(request)
            return (200, #"{"desktop":{"kind":"image","url":"/backgrounds/cafe-night.jpg","name":"示例夜景"},"choices":[{"key":"familyHome","url":"/backgrounds/family-home-lights.webp"},{"key":"cafe","url":"/backgrounds/cafe-night.jpg"}]}"#)
        }
        let offer = try await client.fetchBackground()
        XCTAssertEqual(asked, ["GET /v1/background"])
        XCTAssertEqual(offer?.desktop, BackgroundOffer.Picture(url: "/backgrounds/cafe-night.jpg", name: "示例夜景"))
        XCTAssertEqual(offer?.choices.map(\.key), ["familyHome", "cafe"])

        BackgroundStub.answer = { _ in (200, #"{"desktop":{"kind":"none"},"choices":[]}"#) }
        let none = try await client.fetchBackground()
        XCTAssertNil(none?.desktop)
    }

    func testAMacOlderThanBackgroundsIsNotAnError() async throws {
        BackgroundStub.answer = { _ in (404, #"{"code":"not_found","message":"Not found"}"#) }
        let offer = try await client.fetchBackground()
        XCTAssertNil(offer)
    }

    func testAPictureIsReadByTheGatewayPathWithItsHostPathAsked() {
        XCTAssertEqual(GatewayClient.backgroundImageSrc("/backgrounds/cafe-night.jpg"), "/v1/background/image?u=/backgrounds/cafe-night.jpg")
        XCTAssertEqual(GatewayClient.backgroundImageSrc("/uploads/a.png", thumbnail: true), "/v1/background/image?u=/uploads/a.png&thumb=1")
        // The gateway reads the query as a form, where a bare `+` is a space.
        XCTAssertEqual(GatewayClient.backgroundImageSrc("/uploads/a+b.png"), "/v1/background/image?u=/uploads/a%2Bb.png")
    }

    func testTheChoiceIsKeptAsWordsAndAnythingElseFollowsTheDesktop() {
        for choice in [BackgroundChoice.desktop, .none, .picture("/uploads/a.png")] {
            XCTAssertEqual(BackgroundChoice(stored: choice.stored), choice)
        }
        XCTAssertEqual(BackgroundChoice(stored: nil), .desktop) // nothing chosen yet
        XCTAssertEqual(BackgroundChoice(stored: "something"), .desktop)
        XCTAssertEqual(BackgroundChoice.desktop.url(desktop: "/backgrounds/x.jpg"), "/backgrounds/x.jpg")
        XCTAssertNil(BackgroundChoice.desktop.url(desktop: nil))
        XCTAssertNil(BackgroundChoice.none.url(desktop: "/backgrounds/x.jpg"))
        XCTAssertEqual(BackgroundChoice.picture("/uploads/a.png").url(desktop: "/backgrounds/x.jpg"), "/uploads/a.png")
    }

    private func pixels(_ colours: [(UInt8, UInt8, UInt8, UInt8)]) -> [UInt8] { colours.flatMap { [$0.0, $0.1, $0.2, $0.3] } }

    /// The values match cat-cafe `readableBackgroundOpacity` for the same pixels, page and text.
    func testADarkPictureMayShowLessThanALightOne() {
        let black = pixels(Array(repeating: (0, 0, 0, 255), count: 100))
        let white = pixels(Array(repeating: (255, 255, 255, 255), count: 100))
        let night = pixels(Array(repeating: (20, 24, 48, 255), count: 100))
        let clear = pixels(Array(repeating: (0, 0, 0, 0), count: 100))
        XCTAssertEqual(BackgroundReadability.readable(rgba: black, page: page, text: quietText), 0.13, accuracy: 1e-9)
        XCTAssertEqual(BackgroundReadability.readable(rgba: night, page: page, text: quietText), 0.15, accuracy: 1e-9)
        XCTAssertEqual(BackgroundReadability.readable(rgba: white, page: page, text: quietText), 0.4, accuracy: 1e-9)
        XCTAssertEqual(BackgroundReadability.readable(rgba: clear, page: page, text: quietText), 0.4, accuracy: 1e-9) // nothing shows through
        XCTAssertEqual(BackgroundReadability.contrast(rgba: white, page: page, text: quietText, opacity: 0), 6.18, accuracy: 0.01)
    }

    func testTheDarkestTwentiethDecidesNotAFewSpecks() {
        let specks = pixels(Array(repeating: (0, 0, 0, 255), count: 5) + Array(repeating: (255, 255, 255, 255), count: 95))
        let tenth = pixels(Array(repeating: (0, 0, 0, 255), count: 10) + Array(repeating: (255, 255, 255, 255), count: 90))
        XCTAssertEqual(BackgroundReadability.readable(rgba: specks, page: page, text: quietText), 0.4, accuracy: 1e-9)
        XCTAssertEqual(BackgroundReadability.readable(rgba: tenth, page: page, text: quietText), 0.13, accuracy: 1e-9)
    }

    func testAPictureStartsQuietAndNeverPastReadable() {
        XCTAssertEqual(BackgroundReadability.recommended(readable: 0.4), 0.2)
        XCTAssertEqual(BackgroundReadability.recommended(readable: 0.13), 0.13)
    }
}

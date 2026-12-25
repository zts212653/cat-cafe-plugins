import Foundation
import Network
import XCTest
@testable import CatCafeKit

/// Which stretch of the way to the Mac broke (LineBreak): what each answer and failure says, and, on real sockets,
/// the facts the rules read.
final class LineBreakTests: XCTestCase {
    func testWhatEachAnswerAndFailureSays() {
        XCTAssertEqual(LineBreak.answered(status: 530, contentType: "text/html; charset=UTF-8"), .mac, "Cloudflare: the Mac's tunnel is not connected")
        XCTAssertEqual(LineBreak.answered(status: 502, contentType: "text/plain"), .mac, "Cloudflare's connector: no gateway behind it")
        XCTAssertNil(LineBreak.answered(status: 502, contentType: "application/json; charset=utf-8"), "the gateway's own upstream_error")
        XCTAssertNil(LineBreak.answered(status: 503, contentType: "application/json"), "the gateway's own upstream_unavailable")
        XCTAssertNil(LineBreak.answered(status: 200, contentType: nil))

        let refused = URLError(.cannotConnectToHost, userInfo: ["_kCFStreamErrorDomainKey": 1, "_kCFStreamErrorCodeKey": 61])
        XCTAssertEqual(LineBreak.failed(refused, stage: .noConnection, lineEndsTLS: false), .mac, "the relay server listens only while the Mac's session is up")
        XCTAssertEqual(LineBreak.failed(URLError(.timedOut), stage: .sent, lineEndsTLS: true), .mac, "Cloudflare took the request; the Mac is silent")
        XCTAssertEqual(LineBreak.failed(URLError(.timedOut), stage: .noConnection, lineEndsTLS: true), .line, "the phone did not reach Cloudflare")
        XCTAssertEqual(LineBreak.failed(URLError(.timedOut), stage: .noConnection, lineEndsTLS: false), .unknown, "on the relay the handshake may have stopped at the Mac")
        XCTAssertEqual(LineBreak.failed(URLError(.timedOut), stage: .answering, lineEndsTLS: true), .unknown, "a stream that went quiet after it opened")
        XCTAssertEqual(LineBreak.failed(URLError(.notConnectedToInternet), stage: .noConnection, lineEndsTLS: true), .phoneOffline)

        XCTAssertEqual(LineBreak.combined([.line, .mac]), .mac, "one line reached a missing Mac")
        XCTAssertEqual(LineBreak.combined([.phoneOffline, .phoneOffline]), .phoneOffline)
        XCTAssertEqual(LineBreak.combined([.line, .unknown]), .line)
        XCTAssertEqual(LineBreak.combined([.phoneOffline, .unknown]), .unknown)
    }

    /// A port where nothing listens is reported as refused; a request that went out and got nothing back shows as sent
    /// in the task's metrics, which arrive before its error.
    func testRealSocketsGiveTheFactsTheRulesRead() async throws {
        let session = URLSession(configuration: .ephemeral)
        let closed = try await Silent.start()
        let closedPort = closed.port
        closed.stop()
        let silent = try await Silent.start()
        defer { silent.stop() }

        let refusedProbe = StageProbe()
        do {
            _ = try await session.data(for: URLRequest(url: URL(string: "http://127.0.0.1:\(closedPort)/v1/routes")!, timeoutInterval: 3), delegate: refusedProbe)
            XCTFail("nothing listens there")
        } catch let error as URLError {
            XCTAssertTrue(LineBreak.refused(error), "\(error.code.rawValue) \(error.userInfo)")
            XCTAssertEqual(refusedProbe.stage, .noConnection)
        }

        let silentProbe = StageProbe()
        do {
            _ = try await session.data(for: URLRequest(url: URL(string: "http://127.0.0.1:\(silent.port)/v1/routes")!, timeoutInterval: 1), delegate: silentProbe)
            XCTFail("the listener never answers")
        } catch let error as URLError {
            XCTAssertEqual(error.code, .timedOut)
            XCTAssertEqual(silentProbe.stage, .sent)
        }
    }
}

/// Listens on loopback, takes each connection and its bytes, and never answers.
private final class Silent: @unchecked Sendable {
    private let listener: NWListener
    private let queue = DispatchQueue(label: "silent-listener")
    private var connections: [NWConnection] = []
    private(set) var port: UInt16 = 0

    private init(_ listener: NWListener) { self.listener = listener }

    static func start() async throws -> Silent {
        let parameters = NWParameters.tcp
        parameters.requiredLocalEndpoint = .hostPort(host: "127.0.0.1", port: .any)
        let silent = Silent(try NWListener(using: parameters))
        silent.listener.newConnectionHandler = { [silent] connection in
            silent.connections.append(connection)
            connection.start(queue: silent.queue)
            connection.receive(minimumIncompleteLength: 1, maximumLength: 65536) { _, _, _, _ in }
        }
        silent.port = try await withCheckedThrowingContinuation { continuation in
            silent.listener.stateUpdateHandler = { [silent] state in
                switch state {
                case .ready:
                    silent.listener.stateUpdateHandler = nil
                    continuation.resume(returning: silent.listener.port?.rawValue ?? 0)
                case .failed(let error):
                    silent.listener.stateUpdateHandler = nil
                    continuation.resume(throwing: error)
                default: break
                }
            }
            silent.listener.start(queue: silent.queue)
        }
        return silent
    }

    func stop() {
        listener.cancel()
        queue.sync { connections.forEach { $0.cancel() } }
    }
}

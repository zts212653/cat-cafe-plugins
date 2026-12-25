import Foundation
import os

/// Which stretch of the way to the Mac failed, as far as the phone can tell. Behind a tunnel the way is
/// phone → line → Mac, the line being Cloudflare or the relay server; on the LAN it is phone → Mac.
/// (12-22 evening: once the Mac was asleep, once the Mac's own network could not reach Cloudflare.)
public enum LineBreak: Error, Equatable, Sendable {
    /// iOS says the phone has no network.
    case phoneOffline
    /// The phone did not reach the line's server.
    case line
    /// The line carried the request and the Mac behind it did not answer: asleep, its gateway not running, or the
    /// Mac's own network down.
    case mac
    /// Nothing tells the two apart.
    case unknown

    /// How far one request got before it failed (URLSessionTaskMetrics).
    public enum Stage: Sendable {
        /// No connection was made (or none that the metrics recorded: a TLS handshake that never finished).
        case noConnection
        /// The connection was made and the request went out; nothing came back.
        case sent
        /// An answer had begun, so the whole way worked until then.
        case answering
    }

    /// An HTTP answer that the line's server gave instead of the gateway; nil when the gateway answered (its answers,
    /// errors included, are JSON). Cloudflare answers 530 when the Mac's tunnel is not connected, and its connector
    /// on the Mac answers 502 (not JSON) when the gateway behind it does not.
    public static func answered(status: Int, contentType: String?) -> LineBreak? {
        if status == 530 { return .mac }
        let json = contentType?.lowercased().contains("json") == true
        return (502...504).contains(status) && !json ? .mac : nil
    }

    /// A request that failed without an HTTP answer. `lineEndsTLS`: the line's own server ends TLS (Cloudflare). On the
    /// relay and the LAN, TLS runs through to the Mac, so a handshake that never finished may have stopped at either end.
    public static func failed(_ error: URLError, stage: Stage, lineEndsTLS: Bool) -> LineBreak {
        switch (error.code, stage) {
        case (.notConnectedToInternet, _), (.dataNotAllowed, _), (.internationalRoamingOff, _), (.callIsActive, _):
            return .phoneOffline
        case (_, .answering):
            return .unknown
        case (.timedOut, .sent):
            return .mac
        case (.cannotConnectToHost, _) where refused(error):
            // The relay server listens only while the Mac's session is up; the LAN port only while the gateway runs.
            return lineEndsTLS ? .line : .mac
        case (.timedOut, .noConnection), (.cannotFindHost, _), (.dnsLookupFailed, _), (.cannotConnectToHost, _),
             (.secureConnectionFailed, _):
            return lineEndsTLS ? .line : .unknown
        default:
            return .unknown
        }
    }

    /// One request tried on several lines: a line that reached a missing Mac says the most; then a phone with no
    /// network on every try; then a line the phone could not reach.
    public static func combined(_ breaks: [LineBreak]) -> LineBreak {
        if breaks.contains(.mac) { return .mac }
        if !breaks.isEmpty, breaks.allSatisfy({ $0 == .phoneOffline }) { return .phoneOffline }
        if breaks.contains(.line) { return .line }
        return .unknown
    }

    /// Connection refused: the address answered and nothing listens on the port (POSIX ECONNREFUSED).
    static func refused(_ error: URLError) -> Bool {
        (error.userInfo["_kCFStreamErrorDomainKey"] as? Int) == 1 && (error.userInfo["_kCFStreamErrorCodeKey"] as? Int) == 61
    }
}

/// Records how far one request got, from its task metrics, which arrive before the request's error does.
final class StageProbe: NSObject, URLSessionTaskDelegate, @unchecked Sendable {
    private let state = OSAllocatedUnfairLock(initialState: LineBreak.Stage.noConnection)

    var stage: LineBreak.Stage { state.withLock { $0 } }

    func urlSession(_ session: URLSession, task: URLSessionTask, didFinishCollecting metrics: URLSessionTaskMetrics) {
        let all = metrics.transactionMetrics
        let stage: LineBreak.Stage = all.contains { $0.responseStartDate != nil } ? .answering
            : all.contains { $0.requestStartDate != nil } ? .sent : .noConnection
        state.withLock { $0 = stage }
    }
}

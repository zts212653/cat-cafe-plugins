import CatCafeKit
import Foundation

/// The last timing of one line in 设置 → 线路, or where the way broke on it.
enum LineReading: Equatable {
    case measuring
    case ms(Int)
    case down(LineBreak)

    init(_ result: Result<Int, LineBreak>) {
        switch result {
        case .success(let ms): self = .ms(ms)
        case .failure(let broke): self = .down(broke)
        }
    }
}

/// 设置 → 线路 for a Mac behind a tunnel: the tunnel and, when the Mac has one, its relay line (protocol "Relay
/// line"). 自动 uses whichever answered faster last time and falls back to the other; the other two use that line
/// alone. A Mac on the LAN has one way in and shows none of this.
extension AppModel {
    nonisolated private static let lineKey = "catcafe.line.v1"

    nonisolated static func savedLineChoice() -> Line {
        UserDefaults.standard.string(forKey: lineKey).flatMap(Line.init(rawValue:)) ?? .auto
    }

    var linesShown: Bool { paired?.endpoint.tunnelHost != nil }

    /// What the relay line is called: the name the Mac gives it, else 「中转」.
    var relayName: String {
        let label = client?.relayRoute?.label ?? paired?.endpoint.relay?.label
        return label.flatMap { $0.isEmpty ? nil : $0 } ?? String(ui: "中转")
    }

    var hasRelay: Bool { client?.relayRoute != nil }

    func applyLineChoice() {
        client?.useLines(relay: client?.relayRoute ?? paired?.endpoint.relay, choice: lineChoice)
    }

    func chooseLine(_ line: Line) {
        lineChoice = line
        UserDefaults.standard.set(line.rawValue, forKey: Self.lineKey)
        applyLineChoice()
    }

    /// Asks the Mac where its relay is (over a line already trusted), then times each line once more.
    func refreshLines() async {
        guard linesShown, let client, !linesRefreshing else { return }
        linesRefreshing = true
        defer { linesRefreshing = false }
        if let routes = try? await client.routes() {
            let relay = routes.relay?.baseURL != nil ? routes.relay : nil
            guard self.client === client else { return }
            client.useLines(relay: relay, choice: lineChoice)
            keepRelay(relay)
        }
        var measuring: [Line: LineReading] = [.tunnel: .measuring]
        if hasRelay { measuring[.relay] = .measuring }
        lineReadings = measuring
        async let tunnelMs = client.measure(.tunnel)
        async let relayMs = client.measure(.relay)
        let (t, r) = await (tunnelMs, relayMs)
        guard self.client === client else { return }
        var readings: [Line: LineReading] = [.tunnel: LineReading(t)]
        if client.relayRoute != nil { readings[.relay] = LineReading(r) }
        lineReadings = readings
        let tunnelTook = try? t.get()
        let relayTook = client.relayRoute != nil ? (try? r.get()) : nil
        lineFaster = LinePlan.faster(tunnelMs: tunnelTook, relayMs: relayTook)
        client.setFaster(lineFaster)
    }
}

import CatCafeKit
import Charts
import SwiftUI

/// How an account's readings fell over time and, for this cycle, where they are heading.
struct AccountTrendView: View {
    @Environment(AppModel.self) private var app
    let account: AccountUsage.Account
    let colors: [Color]
    @State private var range = AccountTrendRange.cycle
    @State private var trend: AccountTrend?
    @State private var failed = false
    @State private var tries = 0
    @State private var touched: Date?
    /// What the lowest number hangs below the lines, to keep the dates clear of it.
    @ScaledMetric(relativeTo: .footnote) private var overhang = 9

    private struct Read: Hashable {
        let range: AccountTrendRange
        let readAt: EpochMs?
        let tries: Int
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Picker(app.todo.t("quotaCardCopy.trend"), selection: $range) {
                ForEach(AccountTrendRange.allCases, id: \.self) { Text(app.todo.t("quotaCardCopy.trendRanges.\($0.rawValue)")).tag($0) }
            }
            .pickerStyle(.segmented)
            if let trend {
                if trend.drawable {
                    chart(trend)
                    outlooks(trend)
                } else {
                    note(trend.since.map { app.todo.t("quotaCardCopy.trendCollecting", args: [.string(TimeText.short($0))]) }
                        ?? app.todo.t("quotaCardCopy.trendNone"))
                }
            } else if failed {
                note(app.todo.t("quotaCardCopy.trendFailed"))
                Button(app.todo.t("quotaCardCopy.retry")) { tries += 1 }
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(Palette.primaryActive)
                    .buttonStyle(.plain)
                    .frame(minHeight: 32)
            } else {
                note(app.todo.t("quotaCardCopy.trendLoading"))
            }
        }
        .task(id: Read(range: range, readAt: account.readAt, tries: tries)) { await read() }
    }

    private func read() async {
        guard let client = app.client else { return }
        failed = false
        do {
            let fresh = try await client.fetchAccountTrend(account.id, range: range, language: AppLanguage.shared.current)
            guard !Task.isCancelled else { return }
            trend = fresh
            touched = nil
        } catch {
            // A range that did not come must not be shown as another one.
            if !Task.isCancelled { (trend, failed) = (nil, true) }
        }
    }

    private func color(_ index: Int) -> Color { colors[index % colors.count] }

    private func chart(_ trend: AccountTrend) -> some View {
        let lines = Array(trend.lines.enumerated())
        let at = touched?.epochMs
        return VStack(spacing: overhang) {
            Chart {
                if trend.to > trend.now {
                    RuleMark(x: .value("", Date(epochMs: trend.now)))
                        .foregroundStyle(Palette.muted)
                        .lineStyle(StrokeStyle(lineWidth: 1, dash: [2, 3]))
                }
                ForEach(lines, id: \.element.id) { index, line in
                    ForEach(line.points, id: \.at) { point in
                        LineMark(x: .value("", Date(epochMs: point.at)), y: .value("", point.left), series: .value("", line.id))
                    }
                    .foregroundStyle(color(index))
                    .lineStyle(StrokeStyle(lineWidth: 2, lineCap: .round, lineJoin: .round))
                    if let last = line.points.last, let forecast = line.forecast {
                        ForEach([last, forecast], id: \.at) { point in
                            LineMark(x: .value("", Date(epochMs: point.at)), y: .value("", point.left), series: .value("", "\(line.id) ahead"))
                        }
                        .foregroundStyle(color(index))
                        .lineStyle(StrokeStyle(lineWidth: 2, dash: [4, 4]))
                    }
                    if let at, let point = line.nearest(to: at) {
                        PointMark(x: .value("", Date(epochMs: point.at)), y: .value("", point.left))
                            .foregroundStyle(color(index))
                            .symbolSize(50)
                    }
                }
            }
            .chartLegend(.hidden)
            .chartXScale(domain: Date(epochMs: trend.from)...Date(epochMs: trend.to))
            .chartYScale(domain: 0...100)
            .chartXAxis(.hidden)
            .chartYAxis {
                AxisMarks(position: .leading, values: [0, 50, 100]) { value in
                    AxisGridLine().foregroundStyle(Palette.hairlineStrong)
                    AxisValueLabel { Text("\(value.as(Int.self) ?? 0)%").font(.footnote).foregroundStyle(Palette.muted) }
                }
            }
            .chartXSelection(value: $touched)
            .frame(height: 120)
            .accessibilityHidden(true)
            HStack {
                Text(TimeText.short(trend.from))
                Spacer()
                Text(trend.to > trend.now ? TimeText.short(trend.to) : app.todo.t("quotaCardCopy.now"))
            }
            .font(.footnote)
            .foregroundStyle(Palette.muted)
        }
    }

    /// Which line is which, and where each is heading; while he holds a moment of the chart, what was left then.
    private func outlooks(_ trend: AccountTrend) -> some View {
        let at = touched?.epochMs
        let head = at.map { TimeText.short($0) }
            ?? (trend.lines.contains { ["lasts", "runsOut"].contains($0.outlook.kind) } ? app.todo.t("quotaCardCopy.atThisRate") : "")
        return VStack(alignment: .leading, spacing: 5) {
            if !head.isEmpty { Text(head).foregroundStyle(Palette.muted).frame(maxWidth: .infinity, alignment: .trailing) }
            ForEach(Array(trend.lines.enumerated()), id: \.element.id) { index, line in
                RowOrColumn {
                    HStack(spacing: 8) {
                        Circle().fill(color(index)).frame(width: 8, height: 8)
                        Text(line.name).foregroundStyle(Palette.body)
                    }
                    Spacer(minLength: 0)
                    if let at {
                        Text(line.nearest(to: at).map { "\(Int($0.left.rounded()))%" } ?? "").foregroundStyle(Palette.ink)
                    } else {
                        Text(outlook(line)).foregroundStyle(line.outlook.kind == "runsOut" ? Palette.ink : Palette.muted)
                    }
                }
                .monospacedDigit()
            }
        }
        .font(Fonts.rowSub)
    }

    private func outlook(_ line: AccountTrend.Line) -> String {
        switch line.outlook.kind {
        case "runsOut": app.todo.t("quotaCardCopy.runsOut", args: [.string(TimeText.short(EpochMs(line.outlook.at ?? 0)))])
        case "lasts", "usedUp", "notStarted": app.todo.t("quotaCardCopy.\(line.outlook.kind)")
        default: ""
        }
    }

    private func note(_ words: String) -> some View { Text(words).font(Fonts.rowSub).foregroundStyle(Palette.muted) }
}

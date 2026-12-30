import CatCafeKit
import SwiftUI

/// An account's windows, its trend, and when it was read: the same for the one in use and for another he opened.
struct AccountDetail: View {
    @Environment(AppModel.self) private var app
    let account: AccountUsage.Account
    let family: AccountUsage.Family
    let now: EpochMs
    @State private var trendOpen = false

    var body: some View {
        let words = app.todo
        VStack(alignment: .leading, spacing: 12) {
            if account.needsSignIn {
                AccountNote(text: String(ui: "\(words.t("quotaPinCopy.signedOut"))登录要在 Mac 上做。"))
            } else if account.readFailed || app.accounts.unread.contains(account.id) {
                AccountNote(text: words.t("quotaPinCopy.readFailed"))
                readButton("quotaCardCopy.retry")
            } else if account.windows.isEmpty {
                Text(words.t("quotaPinCopy.neverRead")).font(Fonts.rowSub).foregroundStyle(Palette.muted)
                readButton("quotaPinCopy.readNow")
            }
            let pools = account.windows.byPool
            ForEach(pools, id: \.pool) { group in
                VStack(alignment: .leading, spacing: 10) {
                    if let pool = group.pool { Text(pool).font(Fonts.rowSub).foregroundStyle(Palette.muted) }
                    ForEach(group.windows) { AccountWindowRow(window: $0, color: family.color, now: now) }
                }
            }
            if let readAt = account.readAt {
                RowOrColumn {
                    Button { withAnimation(.easeOut(duration: 0.15)) { trendOpen.toggle() } } label: {
                        HStack(spacing: 6) {
                            Chevron(open: trendOpen)
                            Text(words.t("quotaCardCopy.trend")).foregroundStyle(Palette.body)
                        }
                        .frame(minHeight: 32)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("accountTrend-\(account.id)")
                    Spacer(minLength: 0)
                    Text(words.t("quotaCardCopy.updated", args: [.string(TimeText.agoPhrase(readAt, nowMs: now))])).foregroundStyle(Palette.muted)
                }
                .font(Fonts.rowSub)
                if trendOpen { AccountTrendView(account: account, colors: family.lineColors) }
            }
        }
    }

    @ViewBuilder
    private func readButton(_ key: String) -> some View {
        if account.canRefresh {
            let reading = app.accounts.reading.contains(account.id)
            Button(app.todo.t(reading ? "quotaPinCopy.refreshing" : key)) { Task { await app.accounts.refresh(app.client, only: account.id) } }
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(Palette.primaryActive)
                .buttonStyle(.plain)
                .frame(minHeight: 32)
                .disabled(reading)
        }
    }
}

struct Chevron: View {
    let open: Bool

    var body: some View {
        Image(systemName: "chevron.right")
            .font(.footnote.weight(.semibold))
            .foregroundStyle(Palette.muted)
            .rotationEffect(.degrees(open ? 90 : 0))
            .frame(width: 14)
            .accessibilityHidden(true)
    }
}

/// Holds a column as wide as the widest it will show, so the rows of a list line up without a width set in points.
struct AccountColumn: View {
    let widest: [String]
    let text: String

    var body: some View {
        ZStack(alignment: .trailing) {
            ForEach(Array(Set(widest)), id: \.self) { Text($0).hidden().accessibilityHidden(true) }
            Text(text)
        }
        .monospacedDigit()
        .lineLimit(1)
        .fixedSize()
    }
}

/// What is left, as a bar; the ring marks where it would end had the window been used evenly.
struct AccountBar: View {
    let window: AccountUsage.Window
    let color: Color
    var marked = true

    private static let danger = Color(hex: 0xCD3C3D)

    var body: some View {
        GeometryReader { box in
            let width = box.size.width, left = CGFloat(min(100, max(0, window.left ?? 0)))
            ZStack(alignment: .leading) {
                Capsule().fill(Palette.hairlineStrong)
                Capsule()
                    .fill(window.elapsed ? Palette.muted.opacity(0.35) : window.low ? Self.danger : color)
                    .frame(width: width * left / 100)
                if marked, let pace = window.pace {
                    Circle()
                        .fill(Palette.canvas)
                        .strokeBorder(pace.points > 0 ? Color(hex: 0x518133) : pace.points < 0 ? Color(hex: 0xAA5830) : Palette.muted, lineWidth: 2.5)
                        .frame(width: 11, height: 11)
                        .position(x: width * CGFloat(pace.expected) / 100, y: 3)
                }
            }
        }
        .frame(height: 6)
        .accessibilityHidden(true)
    }
}

/// One window: what it is, when it fills up again, how much is left, and whether that lasts.
struct AccountWindowRow: View {
    @Environment(AppModel.self) private var app
    let window: AccountUsage.Window
    let color: Color
    let now: EpochMs

    var body: some View {
        VStack(alignment: .leading, spacing: 5) {
            ViewThatFits(in: .horizontal) {
                HStack(alignment: .firstTextBaseline, spacing: 10) {
                    name.fixedSize()
                    Spacer(minLength: 4)
                    resets.fixedSize()
                    left.fixedSize()
                }
                VStack(alignment: .leading, spacing: 2) {
                    HStack(alignment: .firstTextBaseline, spacing: 10) {
                        name
                        Spacer(minLength: 4)
                        left.fixedSize()
                    }
                    resets
                }
            }
            if window.left != nil, !window.notStarted {
                HStack(spacing: 12) {
                    AccountBar(window: window, color: color)
                    AccountColumn(widest: [t("quotaCardCopy.toSpare", 88), t("quotaCardCopy.tooFast", 88)], text: paceWords)
                        .fontWeight(tooFast ? .medium : .regular)
                        .foregroundStyle(tooFast ? Palette.ink : Palette.muted)
                }
            }
        }
        .font(Fonts.rowSub)
        .monospacedDigit()
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(window.name)
        .accessibilityValue([leftWords, resetWords, paceWords].filter { !$0.isEmpty }.listed)
    }

    private var name: some View { Text(window.name).foregroundStyle(Palette.body) }
    private var resets: some View { Text(resetWords).foregroundStyle(Palette.muted) }
    private var left: some View { Text(leftWords).fontWeight(.medium).foregroundStyle(window.elapsed ? Palette.muted : Palette.ink) }

    private var tooFast: Bool { !window.exhausted && (window.pace?.points ?? 0) < 0 }

    private var leftWords: String {
        window.left.map { t(window.elapsed ? "quotaCardCopy.wasLeft" : "quotaCardCopy.left", Int($0.rounded())) } ?? ""
    }

    private var paceWords: String {
        if window.exhausted { return app.todo.t("quotaCardCopy.usedUp") }
        guard let points = window.pace?.points else { return "" }
        if points == 0 { return app.todo.t("quotaCardCopy.onPace") }
        return t(points > 0 ? "quotaCardCopy.toSpare" : "quotaCardCopy.tooFast", abs(points))
    }

    private var resetWords: String {
        if window.elapsed { return app.accountReset(window, now: now) ?? window.resetsText ?? "" }
        if window.notStarted { return app.todo.t("quotaCardCopy.notStarted") }
        guard let at = window.resetsAt else { return window.resetsText ?? "" }
        return app.todo.t("quotaCardCopy.resetsIn", args: [.string(AccountUsage.untilReset(at - now, language: AppLanguage.shared.current))])
    }

    private func t(_ key: String, _ number: Int) -> String { app.todo.t(key, args: [.int(number)]) }
}

extension AppModel {
    /// "Reset 3 h ago", for a window whose reset has passed since it was read.
    func accountReset(_ window: AccountUsage.Window, now: EpochMs) -> String? {
        window.resetsAt.map { todo.t("quotaCardCopy.resetAgo", args: [.string(TimeText.agoPhrase($0, nowMs: now))]) }
    }
}

/// The small bars of the drawer: how much each family has left where its cats are now.
struct AccountBarsIcon: View {
    let families: [AccountUsage.Family]

    var body: some View {
        let spec = AccountBarsSpec(families: families)
        HStack(spacing: CGFloat(spec.barGap)) {
            if spec.isPlaceholder {
                ForEach(0..<spec.barCount, id: \.self) { _ in
                    RoundedRectangle(cornerRadius: 1.2)
                        .fill(Palette.body.opacity(0.16))
                        .frame(width: CGFloat(spec.barWidth))
                }
            } else {
                ForEach(spec.families) { family in
                    let color = family.low ? Color(hex: 0xCD3C3D) : family.color
                    RoundedRectangle(cornerRadius: 1.2)
                        .fill(family.left == nil ? Palette.body.opacity(0.16) : color.opacity(0.24))
                        .overlay(alignment: .bottom) {
                            if let left = family.left {
                                RoundedRectangle(cornerRadius: 1.2).fill(color)
                                    .frame(height: max(family.low ? 3 : 0, 16 * CGFloat(max(0, min(100, left))) / 100))
                            }
                        }
                        .frame(width: CGFloat(spec.barWidth))
                }
            }
        }
        .frame(width: 20, height: 16)
        .accessibilityHidden(true)
    }
}

import CatCafeKit
import SwiftUI

/// The accounts not in use, held against each other by one window, in the order to move to them.
struct AccountSpareList<Move: View>: View {
    @Environment(AppModel.self) private var app
    @Environment(\.dynamicTypeSize) private var size
    let family: AccountUsage.Family
    let now: EpochMs
    @Binding var open: String?
    @ViewBuilder let moveButton: (AccountUsage.Account) -> Move

    private let barWidth: CGFloat = 56

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 8) {
                Text(app.todo.t("quotaPinCopy.otherAccounts"))
                Spacer(minLength: 0)
                if !size.isAccessibilitySize, family.spare.contains(where: { usable($0) != nil }) {
                    Text(leftHead).lineLimit(1)
                    AccountColumn(widest: resetWidths, text: app.todo.t("quotaPinCopy.resetsIn"))
                }
            }
            .foregroundStyle(Palette.muted)
            .padding(.bottom, 4)
            ForEach(family.spare) { account in
                Button { withAnimation(.easeOut(duration: 0.15)) { open = open == account.id ? nil : account.id } } label: { row(account) }
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("accountSpare-\(account.id)")
                if open == account.id {
                    VStack(alignment: .leading, spacing: 14) {
                        AccountDetail(account: account, family: family, now: now)
                        if account.canSwitch { moveButton(account) }
                    }
                    .padding(.leading, 22)
                    .padding(.top, 4)
                    .padding(.bottom, 14)
                }
            }
        }
        .font(Fonts.rowSub)
    }

    private func row(_ account: AccountUsage.Account) -> some View {
        HStack(spacing: 8) {
            Chevron(open: open == account.id)
            if size.isAccessibilitySize {
                VStack(alignment: .leading, spacing: 4) {
                    name(account)
                    HStack(spacing: 8) { reading(account) }
                }
                Spacer(minLength: 0)
            } else {
                name(account)
                Spacer(minLength: 0)
                reading(account)
            }
        }
        .frame(minHeight: 44)
        .contentShape(Rectangle())
    }

    private func name(_ account: AccountUsage.Account) -> some View {
        let other = usable(account) == nil ? nil : account.compared?.name
        return (Text(account.name).foregroundStyle(Palette.ink)
            + Text(other.map { " · \($0)" } ?? "").font(.footnote).foregroundStyle(Palette.muted))
            .multilineTextAlignment(.leading)
            .lines(2)
    }

    @ViewBuilder
    private func reading(_ account: AccountUsage.Account) -> some View {
        if let window = usable(account) {
            AccountBar(window: window, color: family.color, marked: false).frame(width: barWidth)
            AccountColumn(widest: ["100%"], text: "\(Int((window.left ?? 0).rounded()))%").foregroundStyle(Palette.ink)
            AccountColumn(widest: resetWidths + [app.todo.t("quotaPinCopy.resetsIn")], text: untilReset(window))
                .foregroundStyle(Palette.muted)
        } else {
            Text(insteadOfANumber(account)).foregroundStyle(Palette.muted)
        }
    }

    /// The window to go by, unless its number says nothing about now.
    private func usable(_ account: AccountUsage.Account) -> AccountUsage.Window? {
        guard !account.needsSignIn, let window = account.comparedWindow, window.left != nil, !window.elapsed else { return nil }
        return window
    }

    private func insteadOfANumber(_ account: AccountUsage.Account) -> String {
        if account.needsSignIn { return app.todo.t("quotaPinCopy.signedOutShort") }
        if let window = account.comparedWindow, window.elapsed, let reset = app.accountReset(window, now: now) ?? window.resetsText { return reset }
        return app.todo.t("quotaPinCopy.noReading")
    }

    private var leftHead: String {
        family.comparedPool.map { app.todo.t("quotaPinCopy.leftIn", args: [.string($0)]) } ?? app.todo.t("quotaPinCopy.left")
    }

    private func untilReset(_ window: AccountUsage.Window) -> String {
        if window.notStarted { return app.todo.t("quotaCardCopy.notStarted") }
        return window.resetsAt.map { AccountUsage.untilReset($0 - now, language: AppLanguage.shared.current) } ?? window.resetsText ?? ""
    }

    /// As wide as this column gets: of the accounts here, not of any there could be.
    private var resetWidths: [String] { family.spare.compactMap { usable($0).map(untilReset) } }
}

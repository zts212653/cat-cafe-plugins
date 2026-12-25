import CatCafeKit
import SwiftUI

/// Every account and what it has left, family by family, with a way to move a family to another one.
/// The same numbers, order and words as the web's; the Mac works them out.
struct AccountUsageSheet: View {
    @Environment(AppModel.self) private var app
    @Environment(\.dismiss) private var dismiss
    @Environment(\.scenePhase) private var scenePhase
    @State private var move: AccountMove?

    private var store: AccountsStore { app.accounts }

    var body: some View {
        NavigationStack {
            ScrollViewReader { page in
                ScrollView {
                    if let usage = store.usage { families(usage) } else { nothingYet.padding(.horizontal, 32) }
                }
                .sheet(item: $move) { move in
                    AccountSwitchSheet(move: move) {
                        withAnimation { page.scrollTo(move.family.id, anchor: .top) }
                    }
                }
            }
            .background(Palette.surface1)
            .navigationTitle(app.todo.t("quotaPinCopy.title"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Button(app.todo.t(store.reading.isEmpty ? "quotaPinCopy.refresh" : "quotaPinCopy.refreshing")) {
                        Task { await store.refresh(app.client) }
                    }
                    .disabled(!store.reading.isEmpty || store.usage == nil)
                    .accessibilityIdentifier("accountsRefresh")
                }
                ToolbarItem(placement: .topBarTrailing) {
                    Button("完成") { dismiss() }.fontWeight(.semibold).accessibilityIdentifier("accountsDone")
                }
            }
        }
        .tint(Palette.primaryActive)
        .toast(Bindable(app).toast)
        .presentationDragIndicator(.visible)
        .presentationBackground(Palette.surface1)
        // The cats keep using them while he looks.
        .task(id: scenePhase) {
            while scenePhase == .active, !Task.isCancelled {
                await store.load(app.client)
                try? await Task.sleep(for: .seconds(60))
            }
        }
    }

    private func families(_ usage: AccountUsage) -> some View {
        TimelineView(.periodic(from: .now, by: 30)) { _ in
            VStack(spacing: 12) {
                if case .failed(let why) = store.trouble { AccountNote(text: why) }
                ForEach(usage.families) { family in
                    AccountFamilyCard(family: family, now: app.nowMs) { move = AccountMove(account: $0, family: family) }
                        .id(family.id)
                }
                if usage.families.isEmpty {
                    Text(app.todo.t("quotaPinCopy.noOauthAccounts")).font(Fonts.rowSub).foregroundStyle(Palette.muted).padding(.top, 40)
                }
            }
            .padding(.horizontal, 16)
            .padding(.top, 2)
            .padding(.bottom, 36)
        }
    }

    @ViewBuilder
    private var nothingYet: some View {
        switch store.trouble {
        case nil: ProgressView().frame(maxWidth: .infinity).padding(.top, 60)
        case .failed(let why): RetryNote(text: why) { Task { await store.load(app.client) } }
        case .olderMac:
            RetryNote(text: String(ui: "Mac 上的 Cat Café 还没有这一页要的东西。更新重启之后就能看。")) { Task { await store.load(app.client) } }
        }
    }
}

/// The account he wants a family to run on.
struct AccountMove: Identifiable {
    let account: AccountUsage.Account
    let family: AccountUsage.Family

    var id: String { account.id }
}

extension AccountUsage.Family {
    /// What the family is called, as the web calls it.
    @MainActor func name(_ todo: TodoStore) -> String { todo.t("quotaPinCopy.familyShort\(id.capitalized)") }

    /// Its colour on the web, and those of the other lines of a trend.
    var color: Color { lineColors[0] }

    var lineColors: [Color] {
        let (gold, teal, plum) = (Color(hex: 0x936B00), Color(hex: 0x0086A1), Color(hex: 0xA04C9A))
        return switch id {
        case "claude": [Color(hex: 0x815FA7), gold, Palette.ink, teal]
        case "codex": [Color(hex: 0x498148), plum, Palette.ink, teal]
        case "agy": [Color(hex: 0x2B76B4), gold, Palette.ink, teal]
        case "kimi": [Color(hex: 0xAF651B), teal, Palette.ink, plum]
        default: [Palette.info, gold, Palette.ink, teal]
        }
    }
}

/// A family: what its cats run on now, then the other accounts, the one to move to first.
struct AccountFamilyCard: View {
    @Environment(AppModel.self) private var app
    let family: AccountUsage.Family
    let now: EpochMs
    let onMove: (AccountUsage.Account) -> Void
    @State private var open: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            ForEach(family.inUse) { account in
                if account.id != family.inUse.first?.id { Palette.hairline.frame(height: 1) }
                owner(account)
                AccountDetail(account: account, family: family, now: now)
                // With its cats on several accounts, any of those can take them all.
                if family.inUse.count > 1, account.canSwitch { moveButton(account) }
            }
            if family.inUse.isEmpty { Text(family.name(app.todo)).font(.body.weight(.semibold)).foregroundStyle(Palette.ink) }
            if !family.spare.isEmpty {
                if !family.inUse.isEmpty { Palette.hairline.frame(height: 1) }
                AccountSpareList(family: family, now: now, open: $open) { moveButton($0) }
            }
        }
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Palette.canvas, in: RoundedRectangle(cornerRadius: 14))
        .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(Palette.hairline))
        .onChange(of: family.inUse.map(\.id)) { open = nil }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("accountFamily-\(family.id)")
    }

    private func owner(_ account: AccountUsage.Account) -> some View {
        HStack(spacing: 10) {
            if let face = account.face {
                AvatarView(cat: CatRef(id: face, name: family.name(app.todo), avatarUrl: "/v1/avatars/\(face)"), size: 36, ring: false)
            }
            VStack(alignment: .leading, spacing: 2) {
                RowOrColumn(spacing: 6) {
                    Text(family.name(app.todo)).font(.body.weight(.semibold)).foregroundStyle(Palette.ink)
                    if let plan = account.plan { tag(plan, Palette.body, on: Palette.surface3).layoutPriority(1) }
                    tag(usedBy(account), Palette.primaryActive, on: Palette.primarySoft)
                        .accessibilityLabel(account.usedBy.count > 1 ? account.usedBy.map(\.name).listed : usedBy(account))
                        .accessibilityIdentifier("accountInUse-\(account.id)")
                }
                RowOrColumn(spacing: 10) {
                    Text(account.name).lines(1)
                    if let day = account.paidThrough {
                        Spacer(minLength: 0)
                        Text(app.todo.t("quotaCardCopy.paidThrough", args: [.string(date(day))]))
                    }
                }
                .font(Fonts.rowSub)
                .foregroundStyle(Palette.muted)
            }
        }
    }

    private func usedBy(_ account: AccountUsage.Account) -> String {
        guard let first = account.usedBy.first else { return app.todo.t("quotaPinCopy.inUse") }
        return app.todo.t("quotaPinCopy.usedBy", args: [.string(first.name), .int(account.usedBy.count - 1)])
    }

    private func date(_ ms: EpochMs) -> String {
        Date(epochMs: ms).formatted(.dateTime.month(.abbreviated).day().locale(AppLanguage.shared.locale))
    }

    private func tag(_ words: String, _ ink: Color, on ground: Color) -> some View {
        Text(words)
            .font(.footnote)
            .foregroundStyle(ink)
            .lines(1)
            .padding(.horizontal, 6)
            .padding(.vertical, 2)
            .background(ground, in: RoundedRectangle(cornerRadius: 4))
    }

    private func moveButton(_ account: AccountUsage.Account) -> some View {
        AccountButton(words: app.todo.t("quotaCopy.switchTo", args: [.string(account.name)])) { onMove(account) }
            .accessibilityIdentifier("accountSwitch-\(account.id)")
    }
}

/// The filled button of these pages.
struct AccountButton: View {
    let words: String
    let action: () -> Void

    @Environment(\.isEnabled) private var enabled

    var body: some View {
        Button(action: action) {
            Text(words)
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(.white)
                .multilineTextAlignment(.center)
                .padding(.horizontal, 16)
                .padding(.vertical, 10)
                .frame(maxWidth: .infinity, minHeight: 44)
                .background(Palette.primary, in: RoundedRectangle(cornerRadius: 22))
                .opacity(enabled ? 1 : 0.5)
        }
        .buttonStyle(.plain)
    }
}

/// Something is wrong: a red dot and what it is.
struct AccountNote: View {
    let text: String

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            Circle().fill(Palette.critical).frame(width: 8, height: 8)
            Text(text).font(Fonts.rowSub).foregroundStyle(Palette.ink)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

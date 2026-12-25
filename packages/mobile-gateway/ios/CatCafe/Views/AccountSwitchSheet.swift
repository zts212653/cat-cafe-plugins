import CatCafeKit
import SwiftUI

/// Says which cats move before anything does. Those he put on an account of their own stay, unless he says otherwise.
struct AccountSwitchSheet: View {
    @Environment(AppModel.self) private var app
    @Environment(\.dismiss) private var dismiss
    let move: AccountMove
    let onDone: () -> Void

    @State private var plan: AccountSwitchPlan?
    /// The cats on an account of their own that could come along.
    @State private var apart: [AccountSwitchPlan.Cat] = []
    @State private var everyone = false
    @State private var phase = Phase.reading
    @State private var height: CGFloat = 380

    private enum Phase: Equatable {
        case reading, ready, switching
        case refused(String)
        /// The Mac went silent halfway: it may have happened.
        case unknown
    }

    private var account: AccountUsage.Account { move.account }
    private var family: String { move.family.name(app.todo) }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                Text("把 \(family) 换成 \(account.name)？").font(.title3.weight(.semibold)).foregroundStyle(Palette.ink).padding(.top, 26)
                if let plan { cats(plan) } else if phase == .reading { ProgressView().frame(maxWidth: .infinity, minHeight: 60) }
                if !apart.isEmpty {
                    Toggle(isOn: $everyone) { Text("\(apart.map(\.name).listed) 也一起换").font(.body).foregroundStyle(Palette.ink) }
                        .tint(Palette.success)
                        .disabled(phase == .switching)
                        .accessibilityIdentifier("accountSwitchEveryone")
                }
                switch phase {
                case .refused(let why): AccountNote(text: why).accessibilityIdentifier("accountSwitchRefused")
                case .unknown: AccountNote(text: String(ui: "和 Mac 断开了，不知道换成了没有。连上之后再看一眼。")).accessibilityIdentifier("accountSwitchUnknown")
                default: Text("正在跑的回复会用原来的号跑完。").font(Fonts.rowSub).foregroundStyle(Palette.muted)
                }
                VStack(spacing: 4) {
                    AccountButton(words: buttonWords, action: press).disabled(!canPress).accessibilityIdentifier("accountSwitchConfirm")
                    Button("取消") { dismiss() }
                        .font(.body)
                        .foregroundStyle(Palette.primaryActive)
                        .buttonStyle(.plain)
                        .frame(maxWidth: .infinity, minHeight: 44)
                        .disabled(phase == .switching)
                }
            }
            .padding(.horizontal, 20)
            .padding(.bottom, 8)
            .onGeometryChange(for: CGFloat.self, of: \.size.height) { height = $0 }
        }
        .scrollBounceBehavior(.basedOnSize)
        .presentationDetents([.height(height)])
        .presentationDragIndicator(.visible)
        .presentationBackground(Palette.surface1)
        .interactiveDismissDisabled(phase == .switching)
        .task(id: everyone) { await read() }
    }

    private func cats(_ plan: AccountSwitchPlan) -> some View {
        let moving = plan.moving(to: account.id), staying = plan.staying(besides: account.id)
        return VStack(alignment: .leading, spacing: 0) {
            ForEach(moving) { cat in
                row(cat, first: cat == moving.first, String(ui: "从 \(accountName(cat)) 换来"), ink: Palette.ink)
            }
            ForEach(staying) { cat in
                row(cat, first: moving.isEmpty && cat == staying.first, String(ui: "留在 \(accountName(cat))"), ink: Palette.muted)
            }
        }
        .padding(.horizontal, 14)
        .background(Palette.canvas, in: RoundedRectangle(cornerRadius: 12))
        .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(Palette.hairline))
    }

    private func row(_ cat: AccountSwitchPlan.Cat, first: Bool, _ from: String, ink: Color) -> some View {
        VStack(alignment: .leading, spacing: 3) {
            RowOrColumn(spacing: 12) {
                Text(cat.name).foregroundStyle(ink)
                Spacer(minLength: 0)
                Text(from).foregroundStyle(Palette.muted)
            }
            .font(.body)
            if let reason = cat.reason.flatMap(app.todo.accountReason) { Text(reason).font(Fonts.rowSub).foregroundStyle(Palette.muted) }
        }
        .padding(.vertical, 11)
        .overlay(alignment: .top) { if !first { Palette.hairline.frame(height: 1) } }
        .accessibilityElement(children: .combine)
    }

    private func accountName(_ cat: AccountSwitchPlan.Cat) -> String {
        cat.previousAccountRef.flatMap { app.accounts.usage?.account($0)?.name } ?? cat.previousAccountName ?? cat.previousAccountRef ?? "—"
    }

    // MARK: - Reading and switching

    private var canPress: Bool {
        switch phase {
        case .reading, .switching: false
        case .ready: plan?.moving(to: account.id).isEmpty == false
        case .refused: plan == nil || plan?.moving(to: account.id).isEmpty == false
        case .unknown: true
        }
    }

    private var buttonWords: String {
        switch phase {
        case .reading, .ready: String(ui: "换号")
        case .switching: String(ui: "正在换…")
        case .refused: String(ui: "再试一次")
        case .unknown: String(ui: "再看一眼")
        }
    }

    private func press() {
        Task {
            switch phase {
            case .unknown: await lookAgain()
            case .refused where plan == nil: await read()
            default: await commit()
            }
        }
    }

    private func read() async {
        guard let client = app.client else { return }
        phase = .reading
        do {
            let read = try await client.previewSwitch(to: account.id, family: move.family.id, everyone: everyone)
            guard !Task.isCancelled else { return }
            if !everyone { apart = read.staying(besides: account.id).filter { $0.canSwitch != false } }
            plan = read
            phase = .ready
        } catch {
            guard !Task.isCancelled else { return }
            plan = nil
            phase = .refused(why(error))
        }
    }

    private func commit() async {
        guard let client = app.client, let plan else { return }
        phase = .switching
        await settle(await client.commitSwitch(plan, to: account.id, family: move.family.id, everyone: everyone))
    }

    /// The switch may have gone through while the phone was cut off: where the cats are now says so.
    private func lookAgain() async {
        guard let client = app.client, let plan else { return }
        phase = .switching
        do {
            let done = try await client.hasSwitched(plan, to: account.id, family: move.family.id, everyone: everyone)
            await settle(done ? .done : .refused(reason: nil))
        } catch {
            phase = .unknown
        }
    }

    private func settle(_ outcome: AccountSwitchOutcome) async {
        switch outcome {
        case .done:
            await app.accounts.load(app.client)
            app.toast = String(ui: "\(family) 现在用 \(account.name)")
            dismiss()
            onDone()
        case .refused(let reason):
            // The Mac takes a plan once, and may have refused this one because things had changed: he sees them as they are.
            await read()
            if plan != nil { phase = .refused(reason.flatMap(app.todo.accountReason) ?? String(ui: "没换成，什么都没变。")) }
        case .unknown: phase = .unknown
        }
    }

    private func why(_ error: Error) -> String {
        guard case GatewayError.http(_, _, let reason?) = error else { return AppModel.describe(error) }
        return app.todo.accountReason(reason) ?? AppModel.describe(error)
    }
}

extension TodoStore {
    /// What the Mac says stops a switch, in the web's words for it; nil for one it has no words for.
    func accountReason(_ reason: String) -> String? {
        if copyStore.hasKey("accountErrorsCopy.\(reason)") { return t("accountErrorsCopy.\(reason)") }
        guard let match = reason.wholeMatch(of: #/agy_default_login_(\w+): (.+)/#), copyStore.hasKey("accountRouteErrorsCopy.agyDefaultLogin") else { return nil }
        return t("accountRouteErrorsCopy.agyDefaultLogin", args: [.string(String(match.1)), .string(String(match.2))])
    }
}

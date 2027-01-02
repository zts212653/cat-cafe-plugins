import CatCafeKit
import SwiftUI

/// The line over the field, as the desktop's beside its own: whom the words go to, where a tap asks for another cat, and
/// how hard each of them thinks here, where a tap picks a level (the owner, 01-01: not only on the conversation's page).
struct RecipientLine: View {
    enum Words: Equatable {
        /// `why`: the host's reason, for who listens to the line.
        case to([CatRef], why: String? = nil)
        /// An `@`-ed cat cannot be reached: what happens instead, and the cats it then goes to.
        case warning(String, [CatRef])
        /// The text changed and the host has not answered for it yet.
        case checking
        case unknown

        var cats: [CatRef]? {
            switch self {
            case .to(let cats, _), .warning(_, let cats): cats
            case .checking: nil
            case .unknown: []
            }
        }
    }

    @Environment(AppModel.self) private var app
    @ScaledMetric(relativeTo: .footnote) private var face: CGFloat = 18
    let words: Words
    let efforts: ConversationEfforts?
    let onAsk: () -> Void
    let onEffort: (String, String) -> Void
    /// Whom it went to before the text changed: they stay, paler, until the host answers, so the line does not jump
    /// between words at every pause in his typing.
    @State private var last: [CatRef] = []

    private var cats: [CatRef] { words.cats ?? last }

    var body: some View {
        ViewThatFits(in: .horizontal) {
            row(model: true)
            row(model: false)
            VStack(alignment: .leading, spacing: 0) {
                who(model: false)
                effort
            }
        }
        .font(Fonts.meta)
        .foregroundStyle(Palette.muted)
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.leading, 8)
        .onChange(of: words.cats, initial: true) { _, now in
            if let now { last = now }
        }
    }

    private func row(model: Bool) -> some View {
        HStack(spacing: 10) {
            who(model: model)
            Spacer(minLength: 0)
            effort
        }
    }

    private func who(model: Bool) -> some View {
        Button(action: onAsk) {
            HStack(spacing: 5) {
                switch words {
                case .warning(let warning, _):
                    Image(systemName: "exclamationmark.circle")
                    Text(warning).foregroundStyle(Palette.warningText).lineLimit(2)
                case .unknown:
                    Image(systemName: "questionmark.circle")
                    Text(app.todo.t("composerRoutingCopy.unavailable"))
                case .checking where last.isEmpty:
                    Text(app.todo.t("composerRoutingCopy.confirming"))
                case .to, .checking:
                    names(model: model)
                }
            }
            .frame(minHeight: 32)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .opacity(words == .checking ? 0.45 : 1)
        .animation(.easeOut(duration: 0.15).delay(words == .checking ? 0.4 : 0), value: words == .checking)
        .accessibilityLabel(spoken)
        .accessibilityHint(hint)
        .accessibilityIdentifier("composerRecipient")
    }

    @ViewBuilder private func names(model: Bool) -> some View {
        Text(app.todo.t("composerRoutingCopy.sendTo"))
        HStack(spacing: -5) {
            ForEach(cats.prefix(3), id: \.id) { AvatarView(cat: $0, size: face) }
        }
        Text(model && cats.count == 1 ? cats[0].nameWithModel : cats.map(\.name).listed)
            .foregroundStyle(Palette.body)
            .lineLimit(1)
        Image(systemName: "chevron.down").font(.footnote.weight(.semibold)).imageScale(.small)
    }

    private var spoken: String {
        switch words {
        case .to(let cats, _):
            app.todo.t("composerRoutingCopy.sendTo") + " " + (cats.count == 1 ? cats[0].nameWithModel : cats.map(\.name).listed)
        case .warning(let warning, _): warning
        case .checking: app.todo.t("composerRoutingCopy.confirming")
        case .unknown: app.todo.t("composerRoutingCopy.unavailable")
        }
    }

    private var hint: String {
        if case .to(_, let why?) = words { return why }
        return ""
    }

    // MARK: How hard they think

    @ViewBuilder private var effort: some View {
        let rows = cats.compactMap { efforts?[$0.id] }.filter { !$0.options.isEmpty }
        if !rows.isEmpty {
            let menuRows = efforts?.menuRows(for: cats) ?? rows
            Menu {
                if menuRows.count == 1 {
                    levels(menuRows[0])
                } else {
                    ForEach(menuRows) { row in
                        Menu {
                            levels(row)
                        } label: {
                            Text(cats.first { $0.id == row.catId }?.name ?? row.displayName ?? row.catId)
                            Text(app.effortTitle(row.upcoming))
                        }
                    }
                }
            } label: {
                let set = rows.contains { $0.override != nil }
                HStack(spacing: 4) {
                    Text(label(rows))
                    Image(systemName: "chevron.down").font(.footnote.weight(.semibold)).imageScale(.small)
                }
                // Grey runs at the cat's own; the accent says he changed it here.
                .foregroundStyle(set ? Palette.primaryActive : Palette.muted)
                .padding(.horizontal, 9)
                .frame(minHeight: 26)
                .background(set ? Palette.primarySoft : .clear, in: Capsule())
                .frame(minHeight: 32)
                .contentShape(Rectangle())
            }
            // The levels stand as they are listed, lowest first, whichever way the menu opens.
            .menuOrder(.fixed)
            .fixedSize()
            .accessibilityLabel(app.todo.mobileText("mobile.effort.title"))
            .accessibilityValue(rows.map { app.effortTitle($0.upcoming) }.listed)
            .accessibilityIdentifier("composerEffort")
        }
    }

    private func levels(_ row: MemberEffort) -> some View {
        Section(row.upcoming == row.effective ? app.todo.mobileText("mobile.effort.onlyHere")
            : String(format: app.todo.mobileText("mobile.effort.next"), MemberEffort.title(row.upcoming))) {
            ForEach(row.levels, id: \.self) { level in
                Toggle(isOn: Binding(get: { level == row.upcoming }, set: { _ in onEffort(row.catId, level) })) {
                    Text(app.effortTitle(level))
                    if level == row.inherited, !level.isEmpty {
                        Text(app.todo.mobileText("mobile.effort.default"))
                    } else if level == "persistent" {
                        Text(app.todo.t("effortCopy.persistentHelp"))
                    }
                }
            }
        }
        .disabled(efforts?.isDisabled(row.catId) == true)
    }

    /// Two cats at two levels are both said; more are not read at a glance.
    private func label(_ rows: [MemberEffort]) -> String {
        var levels: [String] = []
        for row in rows where !levels.contains(row.upcoming) { levels.append(row.upcoming) }
        return levels.count > 2 ? app.todo.mobileText("mobile.effort.mixed") : levels.map(app.effortTitle).joined(separator: " · ")
    }
}

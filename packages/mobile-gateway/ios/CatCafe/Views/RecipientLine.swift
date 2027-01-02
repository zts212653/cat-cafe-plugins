import CatCafeKit
import SwiftUI

/// Beside `+`, under the words he writes: whom they go to, where a tap asks for another cat, and how hard each of them
/// thinks here, where a tap picks a level. Both stand as Claude's app has its model: a soft shape, no arrow.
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
            // Several names seldom fit beside their levels: then the faces stand for them.
            if cats.count > 1 { row(model: false, names: false) }
            VStack(alignment: .leading, spacing: 4) {
                who(model: false)
                effort
            }
        }
        .font(Fonts.meta)
        .frame(maxWidth: .infinity, alignment: .leading)
        .onChange(of: words.cats, initial: true) { _, now in
            if let now { last = now }
        }
    }

    private func row(model: Bool, names: Bool = true) -> some View {
        HStack(spacing: 6) {
            who(model: model, names: names)
            effort
        }
    }

    private func who(model: Bool, names: Bool = true) -> some View {
        Button(action: onAsk) {
            HStack(spacing: 5) {
                switch words {
                case .unknown:
                    Image(systemName: "questionmark.circle")
                    Text(app.todo.t("composerRoutingCopy.unavailable"))
                case .checking where last.isEmpty:
                    Text(app.todo.t("composerRoutingCopy.confirming"))
                case .to, .warning, .checking:
                    if case .warning = words {
                        Image(systemName: "exclamationmark.circle").foregroundStyle(Palette.warningText)
                    }
                    if !cats.isEmpty { faces }
                    if names, !cats.isEmpty {
                        Text(model && cats.count == 1 ? cats[0].nameWithModel : cats.map(\.name).listed).lineLimit(1)
                    } else if cats.count > 3 {
                        Text(verbatim: "+\(cats.count - 3)")
                    }
                }
            }
            .foregroundStyle(Palette.body)
            .soft(Palette.surface2)
        }
        .buttonStyle(.plain)
        .opacity(words == .checking ? 0.45 : 1)
        .animation(.easeOut(duration: 0.15).delay(words == .checking ? 0.4 : 0), value: words == .checking)
        .accessibilityLabel(spoken)
        .accessibilityHint(hint)
        .accessibilityIdentifier("composerRecipient")
    }

    private var faces: some View {
        HStack(spacing: -5) {
            ForEach(cats.prefix(3), id: \.id) { AvatarView(cat: $0, size: face) }
        }
    }

    private var spoken: String {
        switch words {
        case .to(let cats, _):
            app.todo.t("composerRoutingCopy.sendTo") + " " + (cats.count == 1 ? cats[0].nameWithModel : cats.map(\.name).listed)
        case .warning(let warning, let cats): cats.isEmpty ? warning : app.todo.t("composerRoutingCopy.sendTo") + " " + cats.map(\.name).listed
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
                // Plain runs at the cat's own; the accent says he changed it here.
                Text(label(rows))
                    .lineLimit(1)
                    .foregroundStyle(set ? Palette.primaryActive : Palette.body)
                    .soft(set ? Palette.primarySoft : Palette.surface2)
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

private extension View {
    /// As tall as `+` beside it.
    func soft(_ color: Color) -> some View {
        padding(.horizontal, 10)
            .padding(.vertical, 4)
            .frame(minHeight: 36)
            .background(color, in: Capsule())
            .contentShape(Capsule())
    }
}

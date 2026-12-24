import CatCafeKit
import SwiftUI

/// Who an approval puts to work: the cat, its model, and how hard it thinks. On the card before anything is opened, since
/// that is what he looks at first when he approves, and in the same words as the desktop's card.
struct ApprovalWhoRow<Effort: View>: View {
    @Environment(AppModel.self) private var app
    let catId: String
    /// 「先开口」, or that the task names no cat.
    var note: String?
    @ViewBuilder var effort: () -> Effort

    var body: some View {
        // Beside the effort, large text broke the name into a column of single letters.
        RowOrColumn(spacing: 10) {
            HStack(spacing: 10) {
                CatAvatarOrBlank(cat: app.approvalCat(catId), size: 30)
                VStack(alignment: .leading, spacing: 1) {
                    HStack(spacing: 6) {
                        Text(app.todo.catDisplayName(catId, fallbackCats: app.mentionCats))
                            .font(.subheadline.weight(.semibold))
                            .foregroundStyle(Palette.ink)
                            .lines(1)
                        if let note {
                            Text(note)
                                .font(.footnote)
                                .foregroundStyle(Palette.muted)
                                .lines(1)
                        }
                    }
                    if let model = app.approvalModel(catId) {
                        Text(verbatim: model)
                            .font(.footnote)
                            .foregroundStyle(Palette.muted)
                            .lines(1)
                    }
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            effort()
        }
        .frame(minHeight: 36)
    }
}

extension AppModel {
    func approvalCat(_ catId: String) -> CatRef? {
        mentionCats.first { $0.id == catId }.map { CatRef(id: $0.id, name: $0.name, model: $0.model, avatarUrl: $0.avatarUrl) }
    }

    func approvalModel(_ catId: String) -> String? {
        let words = mentionCats.first { $0.id == catId }?.model ?? todo.catsMetadata.first { $0.id == catId }?.variantLabel
        return words?.isEmpty == false ? words : nil
    }
}

extension TodoStore {
    /// Who a card puts to work and how hard, for the line that stands for it in a batch: as he has set it on the card.
    func approvalWho(_ item: OwnerAttentionItem) -> [(catId: String, effort: CatEffort?)] {
        guard let approval = item.decision?.approval else { return [] }
        switch approval.sourceFeatureId {
        case "F128":
            let chosen = f128Drafts[approval.proposalId]?.memberEfforts
                ?? (approval.detail["memberEfforts"]?.objectValue ?? [:]).compactMapValues(\.stringValue)
            return (approval.detail["preferredCats"]?.arrayValue ?? []).compactMap(\.stringValue).map { catId in
                (catId, chosen[catId].map(CatEffort.chosen) ?? .inherited)
            }
        case "F139":
            return scheduleRuns.byProposal[approval.proposalId].map { [($0.runner.catId, $0.effort)] } ?? []
        default: return []
        }
    }
}

/// An effort that is only told, as the desktop's `ProposalEffort` words it: the one asked for, else the cat's own.
struct ApprovalEffortWords: View {
    @Environment(AppModel.self) private var app
    let catId: String
    let effort: CatEffort

    var body: some View {
        if let words {
            Text(verbatim: words)
                .font(.footnote.weight(.medium))
                .foregroundStyle(chosen ? Palette.primary : Palette.muted)
                .lineLimit(1)
                .fixedSize()
                .accessibilityIdentifier("approvalEffort-\(catId)")
        }
    }

    private var chosen: Bool { if case .chosen = effort { true } else { false } }

    private var words: String? {
        let options = app.todo.catsMetadata.first { $0.id == catId }?.effortOptions
        return switch effort {
        case .unread: app.todo.t("scheduleApprovalCopy.effortUnread")
        case .chosen(let value):
            options.map { $0.options.contains(value) } ?? true ? value : app.todo.t("effortCopy.unsupported", args: [.string(value)])
        case .inherited: options.map { app.todo.t("effortCopy.shortDefault", args: [.string($0.inherited)]) }
        }
    }
}

/// The effort he can change right on the card; nil choice = the cat's own.
struct ApprovalEffortMenu: View {
    @Environment(AppModel.self) private var app
    let catId: String
    let choice: String?
    /// He changed it from what the cat proposed.
    let changed: Bool
    let identifier: String
    var onChange: (String?) -> Void

    var body: some View {
        let settings = app.todo.catsMetadata.first { $0.id == catId }?.effortOptions
        if let settings {
            Menu {
                Picker(app.todo.t("effortCopy.label", args: [.string(name)]), selection: Binding(get: { choice ?? "" }, set: { onChange($0.isEmpty ? nil : $0) })) {
                    Text(app.todo.t("effortCopy.shortDefault", args: [.string(settings.inherited)])).tag("")
                    if let choice, !settings.options.contains(choice) {
                        Text(app.todo.t("effortCopy.unsupported", args: [.string(choice)])).tag(choice)
                    }
                    ForEach(settings.options, id: \.self) { option in
                        Text(option == "persistent" ? app.todo.t("effortCopy.persistent") : option).tag(option)
                    }
                }
            } label: {
                HStack(spacing: 5) {
                    Text(verbatim: words(settings))
                        .font(.footnote.weight(.medium))
                        .foregroundStyle(choice == nil ? Palette.muted : Palette.ink)
                    Image(systemName: "chevron.down")
                        .font(.footnote.weight(.semibold)).imageScale(.small)
                        .foregroundStyle(Palette.muted)
                }
                .padding(.horizontal, 11)
                .frame(minHeight: 32)
                .background(changed ? Palette.primarySoft : Palette.surface2, in: Capsule())
                .contentShape(Capsule())
                .fixedSize()
            }
            .accessibilityLabel(app.todo.t("effortCopy.label", args: [.string(name)]))
            .accessibilityValue(words(settings))
            .accessibilityIdentifier(identifier)
        } else if let choice {
            ApprovalEffortWords(catId: catId, effort: .chosen(choice))
        }
    }

    private var name: String { app.todo.catDisplayName(catId, fallbackCats: app.mentionCats) }

    private func words(_ settings: CatEffortOptions) -> String {
        guard let choice else { return app.todo.t("effortCopy.shortDefault", args: [.string(settings.inherited)]) }
        return settings.options.contains(choice) ? choice : app.todo.t("effortCopy.unsupported", args: [.string(choice)])
    }
}

/// The same people on a folded line of a batch: who, on which model, and how hard.
struct ApprovalWhoLine: View {
    @Environment(AppModel.self) private var app
    @Environment(\.dynamicTypeSize) private var typeSize
    @ScaledMetric(relativeTo: .footnote) private var avatar: CGFloat = 18
    let who: [(catId: String, effort: CatEffort?)]

    var body: some View {
        // One under another when they do not fit side by side.
        ViewThatFits(in: .horizontal) {
            HStack(spacing: 12) { people }
            VStack(alignment: .leading, spacing: 3) { people }
        }
    }

    private var people: some View {
        ForEach(who, id: \.catId) { one in
            // Large text has room for the name and the effort; the model takes the line under them.
            VStack(alignment: .leading, spacing: 1) {
                if typeSize.isAccessibilitySize {
                    ViewThatFits(in: .horizontal) {
                        HStack(spacing: 12) { name(one.catId); effort(one) }
                        VStack(alignment: .leading, spacing: 1) { name(one.catId); effort(one) }
                    }
                    model(one.catId)
                } else {
                    HStack(spacing: 5) { name(one.catId); model(one.catId); effort(one) }
                }
            }
        }
    }

    private func name(_ catId: String) -> some View {
        HStack(spacing: 5) {
            CatAvatarOrBlank(cat: app.approvalCat(catId), size: min(avatar, 34))
            Text(app.todo.catDisplayName(catId, fallbackCats: app.mentionCats))
                .font(.footnote)
                .foregroundStyle(Palette.body)
                .lines(1)
        }
    }

    @ViewBuilder private func effort(_ one: (catId: String, effort: CatEffort?)) -> some View {
        if let effort = one.effort { ApprovalEffortWords(catId: one.catId, effort: effort) }
    }

    @ViewBuilder private func model(_ catId: String) -> some View {
        if let model = app.approvalModel(catId) {
            Text(verbatim: model)
                .font(.footnote)
                .foregroundStyle(Palette.muted)
                .lines(1)
        }
    }
}

/// Folds a card's long tail away, in one row he can tap.
struct ApprovalFoldRow: View {
    let words: String
    let open: Bool
    let identifier: String
    var toggle: () -> Void

    var body: some View {
        Button(action: toggle) {
            HStack(spacing: 5) {
                Text(verbatim: words).font(.footnote.weight(.medium))
                Image(systemName: open ? "chevron.up" : "chevron.down").font(.footnote.weight(.semibold))
                Spacer(minLength: 0)
            }
            .foregroundStyle(Palette.muted)
            .frame(minHeight: 32)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier(identifier)
    }
}

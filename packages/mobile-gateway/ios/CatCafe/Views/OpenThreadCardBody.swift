import CatCafeKit
import SwiftUI

/// An F128 card between its title and its buttons, as the desktop's `ProposalCardV2` sets it: why, who does it with which
/// effort (changed right here), how it reports and where it goes. The first message and the rest of the settings fold,
/// which only the phone does: open, they are longer than its screen.
struct OpenThreadCardBody: View {
    @Environment(AppModel.self) private var app
    let item: OwnerAttentionItem
    let approval: ApprovalHubItem
    let derivation: ApprovalCardDerivation
    @State private var open = false

    private var todo: TodoStore { app.todo }
    private var proposalId: String { approval.proposalId }
    private var draft: ThreadApproveDraft { todo.f128Drafts[proposalId] ?? ThreadApproveDraft() }
    private var editable: Bool { derivation.mode == "native" && derivation.receiptKeys.isEmpty }
    /// Its approval is on its way, or made and waiting its turn in a batch: what it carries can no longer change.
    private var sent: Bool { todo.writingItemIds.contains(item.id) || todo.roundApprovingItemIds.contains(item.id) }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            if let reason = derivation.context?["reason"]?.stringValue, !reason.isEmpty {
                Text(reason)
                    .font(.system(size: 13.5))
                    .foregroundStyle(Palette.body)
                    .fixedSize(horizontal: false, vertical: true)
            }
            who
            Text(verbatim: [value("proposalCardCopy.report"), value("proposalCardCopy.group")].compactMap(\.self).joined(separator: " · "))
                .font(.system(size: 12.5))
                .foregroundStyle(Palette.muted)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityIdentifier("todoF128Settings-\(proposalId)")
            ApprovalFoldRow(words: todo.mobileText("mobile.todo.firstMessageAndSettings"), open: open, identifier: "todoF128More-\(proposalId)") {
                withAnimation(.easeOut(duration: 0.16)) { open.toggle() }
                holdInPlace()
            }
            if open {
                firstMessage
                if editable { settings }
            }
            if editable, !todo.revisionSentProposalIds.contains(proposalId) { askLine }
        }
    }

    // MARK: Who

    private var members: [String] {
        (field("proposalCardCopy.assigned")?.value.arrayValue ?? []).compactMap(\.stringValue).filter { !$0.isEmpty }
    }

    private func efforts(_ value: JSONValue?) -> [String: String] {
        (value?.objectValue ?? [:]).compactMapValues { $0.stringValue }.filter { !$0.value.isEmpty }
    }

    private var who: some View {
        let proposed = efforts(approval.detail["memberEfforts"])
        let chosen = efforts(derivation.context?["memberEfforts"])
        return VStack(alignment: .leading, spacing: 8) {
            if members.isEmpty {
                Text(todo.t("proposalCardCopy.unspecified")).font(.system(size: 13)).foregroundStyle(Palette.muted)
            }
            ForEach(members, id: \.self) { catId in
                ApprovalWhoRow(catId: catId, note: members.count > 1 && catId == members.first ? todo.t("proposalCardCopy.first") : nil) {
                    if editable {
                        ApprovalEffortMenu(catId: catId, choice: chosen[catId], changed: chosen[catId] != proposed[catId],
                                           identifier: "todoF128Effort-\(proposalId)-\(catId)") { next in
                            var all = chosen
                            all[catId] = next
                            change { $0.memberEfforts = all }
                        }
                        .disabled(sent)
                    } else {
                        ApprovalEffortWords(catId: catId, effort: chosen[catId].map(CatEffort.chosen) ?? .inherited)
                    }
                }
            }
            if members.contains(where: { chosen[$0] == "persistent" }) {
                Text(todo.t("effortCopy.persistentHelp"))
                    .font(.system(size: 12))
                    .foregroundStyle(Palette.muted)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("todoF128Who-\(proposalId)")
    }

    // MARK: Folded

    private var firstMessage: some View {
        VStack(alignment: .leading, spacing: 4) {
            if !members.isEmpty {
                Text(verbatim: members.map { "@" + todo.catDisplayName($0, fallbackCats: app.mentionCats) }.joined(separator: " "))
                    .font(.system(size: 13.5, weight: .semibold))
                    .foregroundStyle(Palette.ink)
            }
            MarkdownView(text: derivation.context?["displayMessage"]?.stringValue ?? "", fontSize: 13.5, fill: true)
        }
        .padding(10)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Palette.surface1, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("todoF128Message-\(proposalId)")
    }

    private var settings: some View {
        VStack(alignment: .leading, spacing: 6) {
            settingRow("proposalCardCopy.project") {
                Picker(todo.t("proposalCardCopy.project"), selection: Binding(
                    get: { project.isEmpty ? "default" : project },
                    set: { next in change { $0.projectPath = next == "default" ? "" : next } }
                )) {
                    Text(todo.t("proposalCardCopy.unclassified")).tag("default")
                    ForEach(projects, id: \.self) { path in
                        Text(verbatim: path.split(separator: "/").last.map(String.init) ?? path).tag(path)
                    }
                }
                .accessibilityIdentifier("todoF128ProjectPicker-\(proposalId)")
            }
            if !todo.attentionGroups.isEmpty {
                settingRow("proposalCardCopy.group") {
                    Picker(todo.t("proposalCardCopy.group"), selection: Binding(
                        get: { field("proposalCardCopy.group")?.value.stringValue ?? "" },
                        set: { next in change { $0.attentionGroupId = next } }
                    )) {
                        Text(todo.t("proposalCardCopy.noGroup")).tag("")
                        ForEach(todo.attentionGroups) { Text($0.name ?? $0.id).tag($0.id) }
                    }
                    .accessibilityIdentifier("todoF128GroupPicker-\(proposalId)")
                }
            }
            Toggle(isOn: Binding(
                get: { field("proposalCardCopy.pinned")?.value.boolValue ?? false },
                set: { next in change { $0.pinned = next } }
            )) {
                Text(todo.t("proposalCardCopy.pinned")).font(.system(size: 13)).foregroundStyle(Palette.muted)
            }
            .tint(Palette.primary)
            .frame(minHeight: 36)
            .accessibilityIdentifier("todoF128PinToggle-\(proposalId)")
        }
        .pickerStyle(.menu)
        .disabled(sent)
    }

    private func settingRow(_ copyKey: String, @ViewBuilder _ choice: () -> some View) -> some View {
        HStack {
            Text(todo.t(copyKey)).font(.system(size: 13)).foregroundStyle(Palette.muted)
            Spacer()
            choice()
        }
        .frame(minHeight: 36)
    }

    private var project: String {
        let path = field("proposalCardCopy.project")?.value.stringValue ?? ""
        return path == "default" ? "" : path
    }

    /// The projects the cards at hand name: this one's, the one he chose, the others'.
    private var projects: [String] {
        var seen = Set<String>()
        let paths = [approval.detail["projectPath"]?.stringValue, project]
            + (todo.snapshot?.items ?? []).map { $0.decision?.approval?.detail["projectPath"]?.stringValue }
        return paths.compactMap { $0?.trimmingCharacters(in: .whitespacesAndNewlines) }
            .filter { !$0.isEmpty && $0 != "default" && seen.insert($0).inserted }
    }

    // MARK: To the cat

    private var askLine: some View {
        let name = todo.catDisplayName(approval.requesterCatId, fallbackCats: app.mentionCats)
        let busy = sent || todo.revisionSendingProposalIds.contains(proposalId)
        return TextField(todo.t("proposalCardCopy.askPrefix") + name + todo.t("proposalCardCopy.askSuffix"), text: Binding(
            get: { todo.f128Instructions[proposalId] ?? "" },
            set: { next in
                guard !busy else { return }
                todo.f128Instructions[proposalId] = next
                holdInPlace()
            }
        ), axis: .vertical)
            .font(.system(size: 13.5))
            .lineLimit(1...4)
            .disabled(busy)
            .padding(.horizontal, 10)
            .padding(.vertical, 8)
            .background(Palette.surface1, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).strokeBorder(Palette.hairline, lineWidth: 1))
            .accessibilityIdentifier("todoF128RevisionInput-\(proposalId)")
    }

    // MARK: Fields

    private func field(_ copyKey: String) -> ApprovalContractField? { derivation.fields.first { $0.copyKey == copyKey } }

    /// A field in the words the desktop gives it; a group by its name.
    private func value(_ copyKey: String) -> String? {
        guard let field = field(copyKey) else { return nil }
        if let key = field.valueCopyKey { return todo.t(key) }
        let raw = field.value.stringValue ?? ""
        if raw.isEmpty { return field.emptyCopyKey.map { todo.t($0) } }
        return todo.attentionGroups.first { $0.id == raw }?.name ?? raw
    }

    private func change(_ edit: (inout ThreadApproveDraft) -> Void) {
        guard !sent else { return } // a menu that was open when he approved the batch
        var next = draft
        edit(&next)
        todo.f128Drafts[proposalId] = next
    }

    /// While he is in the card, a newer list does not move it from under him.
    private func holdInPlace() {
        let asking = !(todo.f128Instructions[proposalId] ?? "").trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        todo.setEditing(item.id, editing: open || asking)
    }
}

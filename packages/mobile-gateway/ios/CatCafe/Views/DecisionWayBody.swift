import CatCafeKit
import SwiftUI

/// F342 AC-A2: the body of a card decided by its way, as the desktop mailbox shows it. A verdict shows why and its points;
/// a full-text kind shows its published card, and the other threads' tasks its approve can bring along, none picked to
/// begin with.
struct DecisionWayBody: View {
    @Environment(AppModel.self) private var app
    let item: OwnerAttentionItem
    let card: ApprovalCardDerivation

    private var todo: TodoStore { app.todo }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            if let reason = card.content?["reason"]?.stringValue {
                Text(verbatim: reason).fixedSize(horizontal: false, vertical: true).textSelection(.enabled)
            }
            if let markdown = card.content?["bodyMarkdown"]?.stringValue, !markdown.isEmpty {
                MarkdownView(text: markdown, size: .beside)
            }
            // An origin card's whole request: the command, where it runs and why, as the card in the chat shows it.
            if let description = card.content?["description"]?.stringValue, !description.isEmpty {
                Text(verbatim: description).fixedSize(horizontal: false, vertical: true).textSelection(.enabled)
                    .accessibilityIdentifier("originCardDescription-\(card.proposalId)")
            }
            ForEach(Array(rows.enumerated()), id: \.offset) { _, row in
                VStack(alignment: .leading, spacing: 2) {
                    Text(verbatim: row.label).font(.footnote).foregroundStyle(Palette.muted)
                    Text(verbatim: row.value).fixedSize(horizontal: false, vertical: true).textSelection(.enabled)
                }
            }
            if let tasks = card.content?["otherThreadTasks"], !(tasks["groups"]?.arrayValue ?? []).isEmpty {
                otherThreadTasks(tasks)
            }
            if let conflict = card.content?["conflict"] {
                EntityConflictBody(item: item, proposalId: card.proposalId, conflict: conflict)
            }
        }
        .font(.subheadline)
        .foregroundStyle(Palette.body)
        .tint(Palette.primary)
    }

    /// The verdict's points, or the published card's fields, label above value.
    private var rows: [(label: String, value: String)] {
        let list = card.content?["points"]?.arrayValue ?? card.content?["originalFields"]?.arrayValue ?? []
        return list.compactMap { row in
            guard let label = row["label"]?.stringValue, let value = row["value"]?.stringValue else { return nil }
            return (label, value)
        }
    }

    @ViewBuilder private func otherThreadTasks(_ tasks: JSONValue) -> some View {
        let groups = tasks["groups"]?.arrayValue ?? []
        let count = (tasks["picked"]?.arrayValue ?? []).count
        let total = groups.reduce(0) { $0 + ($1["tasks"]?.arrayValue?.count ?? 0) }
        let heading = todo.t("threadHandoverCopy.otherConversationsHeading")
        // Like the desktop card: folded until he opens it, and nothing comes along unless he picks it.
        DisclosureGroup {
            VStack(alignment: .leading, spacing: 10) {
                ForEach(Array(groups.enumerated()), id: \.offset) { _, group in
                    VStack(alignment: .leading, spacing: 4) {
                        Text(verbatim: group["threadTitle"]?.stringValue ?? "").font(.footnote).foregroundStyle(Palette.muted)
                        ForEach(Array((group["tasks"]?.arrayValue ?? []).enumerated()), id: \.offset) { _, task in
                            taskRow(task)
                        }
                    }
                }
            }
            .padding(.top, 4)
        } label: {
            // The desktop's `CollapsibleGroup`: its label, then how many tasks it holds.
            HStack(spacing: 6) {
                Text(verbatim: count > 0
                    ? heading + " · " + todo.t("threadHandoverCopy.otherSelectedCount", args: [.int(count)])
                    : heading)
                    .font(.footnote.weight(.semibold))
                Text(verbatim: "\(total)").font(.footnote.monospacedDigit()).foregroundStyle(Palette.muted)
            }
        }
        // Its rows keep their own identifiers: without `.contain` this one is stamped on every row inside.
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("otherThreadTasks-\(card.proposalId)")
    }

    private func taskRow(_ task: JSONValue) -> some View {
        let taskId = task["taskId"]?.stringValue ?? ""
        let picked = todo.isPicked(taskId, on: item)
        let locked = card.mode != "native" || !card.actions.contains { $0.id == "approve" && $0.enabled }
        return Button {
            todo.togglePick(taskId, on: item)
        } label: {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Image(systemName: picked ? "checkmark.square.fill" : "square")
                    .foregroundStyle(picked ? Palette.primary : Palette.muted)
                VStack(alignment: .leading, spacing: 2) {
                    HStack(alignment: .firstTextBaseline, spacing: 8) {
                        Text(verbatim: "#" + (task["shortId"]?.stringValue ?? "")).font(.footnote.monospacedDigit())
                            .foregroundStyle(Palette.muted)
                        Text(status(task["status"]?.stringValue)).font(.footnote).foregroundStyle(Palette.muted)
                        Text(verbatim: task["title"]?.stringValue ?? "").frame(maxWidth: .infinity, alignment: .leading)
                    }
                    if let note = waitNote(task) {
                        HStack(alignment: .firstTextBaseline, spacing: 6) {
                            Circle().fill(Palette.warning).frame(width: 6, height: 6)
                            Text(verbatim: note).font(.footnote).foregroundStyle(Palette.muted)
                                .fixedSize(horizontal: false, vertical: true)
                        }
                    }
                }
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(locked)
        .accessibilityAddTraits(picked ? .isSelected : [])
        .accessibilityIdentifier("otherThreadTask-\(taskId)")
    }

    /// What moving a task with a deployment wait does to that wait, as the desktop card says it: an entrusted one closes and
    /// the new cat registers it again; any other still wakes the cat handing over. Who hands over and to whom is the
    /// proposal's own `fromCatId`/`toCatId` (or their labels), the two ends of moving other threads' tasks.
    private func waitNote(_ task: JSONValue) -> String? {
        guard task["hasActiveDeploymentWait"] == .bool(true) else { return nil }
        let detail = item.decision?.approval?.detail ?? [:]
        func name(_ id: String, _ label: String) -> String {
            if let catId = detail[id]?.stringValue, !catId.isEmpty { return todo.catDisplayName(catId, fallbackCats: app.mentionCats) }
            return detail[label]?.stringValue ?? ""
        }
        return task["isEntrusted"] == .bool(true)
            ? todo.t("threadHandoverCopy.otherEntrustedWaitNote", args: [.string(name("toCatId", "toLabel"))])
            : todo.t("threadHandoverCopy.otherOrdinaryWaitNote", args: [.string(name("fromCatId", "fromLabel"))])
    }

    /// The desktop card's words for a task's state (`formatTaskStatus`).
    private func status(_ value: String?) -> String {
        switch value {
        case "todo": todo.t("threadHandoverCopy.statusTodo")
        case "doing": todo.t("threadHandoverCopy.statusDoing")
        case "blocked": todo.t("threadHandoverCopy.statusBlocked")
        case "done": todo.t("threadHandoverCopy.statusDone")
        default: todo.t("threadHandoverCopy.statusCancelled")
        }
    }
}

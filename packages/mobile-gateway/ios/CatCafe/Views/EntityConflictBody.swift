import CatCafeKit
import SwiftUI

/// F342 AC-A2: a clash on an entity proposal, as the desktop's resolution panel draws it. What is registered now beside
/// what is proposed, then a new main name for each older entity whose name would move. The names he types stay with
/// the proposal and this conflict; which settling is open follows the card's own actions.
struct EntityConflictBody: View {
    @Environment(AppModel.self) private var app
    let item: OwnerAttentionItem
    let proposalId: String
    let conflict: JSONValue

    private var todo: TodoStore { app.todo }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            VStack(alignment: .leading, spacing: 4) {
                Text(verbatim: todo.t(conflict["titleKey"]?.stringValue ?? "entityConflictCopy.collision"))
                    .font(.subheadline.weight(.semibold)).foregroundStyle(Palette.warning)
                Text(verbatim: todo.t(conflict["bodyCopyKey"]?.stringValue ?? "entityConflictCopy.collisionHint"))
                    .font(.footnote).foregroundStyle(Palette.muted).fixedSize(horizontal: false, vertical: true)
            }
            let surfaces = (conflict["conflictingSurfaces"]?.arrayValue ?? []).compactMap(\.stringValue)
            if !surfaces.isEmpty {
                VStack(alignment: .leading, spacing: 2) {
                    Text(verbatim: todo.t("entityConflictCopy.names")).font(.footnote).foregroundStyle(Palette.muted)
                    Text(verbatim: surfaces.joined(separator: " · ")).font(.subheadline.weight(.medium))
                        .fixedSize(horizontal: false, vertical: true).textSelection(.enabled)
                }
            }
            side(todo.t("entityConflictCopy.current"), conflict["current"]?.arrayValue ?? [])
            if let proposed = conflict["proposed"] {
                side(todo.t("entityConflictCopy.proposed"), [proposed])
            }
            let renames = (conflict["renames"]?.arrayValue ?? []).compactMap { $0["entityId"]?.stringValue }
            if !renames.isEmpty {
                VStack(alignment: .leading, spacing: 8) {
                    Text(verbatim: todo.t("entityConflictCopy.renameOld")).font(.footnote).foregroundStyle(Palette.muted)
                        .fixedSize(horizontal: false, vertical: true)
                    ForEach(renames, id: \.self) { entityId in
                        VStack(alignment: .leading, spacing: 4) {
                            Text(verbatim: entityId).font(.footnote.weight(.medium))
                            // Editable however the card stands, as on the desktop: a typed name is kept, only sending waits.
                            TextField(todo.t("entityConflictCopy.newName"), text: Binding(
                                get: { todo.replacement(entityId, on: item) },
                                set: { todo.setReplacement(entityId, $0, on: item) }
                            ))
                            .textFieldStyle(.roundedBorder)
                            .textInputAutocapitalization(.never)
                            .autocorrectionDisabled()
                            .accessibilityIdentifier("conflictRename-\(proposalId)-\(entityId)")
                        }
                    }
                }
            }
        }
        .padding(10)
        .background(RoundedRectangle(cornerRadius: 10).stroke(Palette.warning.opacity(0.6)))
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("entityConflict-\(proposalId)")
    }

    /// One side of the comparison: its heading, then each entity on it.
    private func side(_ heading: String, _ records: [JSONValue]) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(verbatim: heading).font(.footnote.weight(.semibold)).foregroundStyle(Palette.muted)
            ForEach(Array(records.enumerated()), id: \.offset) { _, record in
                snapshot(record)
            }
        }
    }

    /// An entity as the desktop's `EntitySnapshot` shows it: name, id, type and stance, aliases.
    private func snapshot(_ record: JSONValue) -> some View {
        let aliases = (record["aliases"]?.arrayValue ?? []).compactMap(\.stringValue)
        return VStack(alignment: .leading, spacing: 2) {
            Text(verbatim: record["canonicalName"]?.stringValue ?? "").font(.subheadline.weight(.semibold))
                .fixedSize(horizontal: false, vertical: true)
            Text(verbatim: record["entityId"]?.stringValue ?? "").font(.footnote).foregroundStyle(Palette.muted)
            Text(verbatim: typeLabel(record["entityType"]?.stringValue) + " · " + stanceLabel(record["stance"]?.stringValue))
                .font(.footnote).foregroundStyle(Palette.muted)
            if !aliases.isEmpty {
                Text(verbatim: todo.t("entityConflictCopy.aliases", args: [.array(aliases.map { .string($0) })]))
                    .font(.footnote).fixedSize(horizontal: false, vertical: true)
            }
        }
        .textSelection(.enabled)
    }

    /// The desktop's `entityTypeLabel`.
    private func typeLabel(_ type: String?) -> String {
        switch type {
        case "concept": todo.t("domainApprovalCopy.concept")
        case "person": todo.t("domainApprovalCopy.person")
        case "cat": todo.t("domainApprovalCopy.cat")
        case "feature": todo.t("domainApprovalCopy.feature")
        case "external": todo.t("domainApprovalCopy.external")
        default: todo.t("domainApprovalCopy.unknown")
        }
    }

    /// The desktop's `entityStanceLabel`.
    private func stanceLabel(_ stance: String?) -> String {
        switch stance {
        case "endorsed": todo.t("domainApprovalCopy.endorsed")
        case "rejected": todo.t("domainApprovalCopy.rejected")
        case "critique_target": todo.t("domainApprovalCopy.critique_target")
        case "deliverable_only": todo.t("domainApprovalCopy.deliverable_only")
        case "unknown": todo.t("domainApprovalCopy.stanceUnknown")
        default: todo.t("domainApprovalCopy.unknown")
        }
    }
}

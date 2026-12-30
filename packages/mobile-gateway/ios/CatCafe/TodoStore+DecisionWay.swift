import CatCafeKit
import Foundation

/// F342 AC-A2: the kinds the phone decides by their way, never by their name.
extension TodoStore {
    /// The rule of every kind the phone decides by its way right now: the host lists the phone among its surfaces, the
    /// phone supplies the way, and the gateway sends decisions by the manifest.
    func wayRules() -> [String: ApprovalDecisionRule] {
        var rules: [String: ApprovalDecisionRule] = [:]
        for entry in manifest {
            if let rule = DecisionWayContract.entry(
                for: entry.id, manifest: manifest, routes: decisionRoutes, verbs: decisionVerbs
            )?.decision {
                rules[entry.id] = rule
            }
        }
        return rules
    }

    /// Whether this task of another thread is picked to come along on the item's approve.
    func isPicked(_ taskId: String, on item: OwnerAttentionItem) -> Bool {
        guard let approval = item.decision?.approval else { return false }
        return pickedTasks[Self.recordKey(approval.sourceFeatureId, approval.proposalId)]?.contains(taskId) == true
    }

    /// Picks or unpicks one task of another thread; none is picked to begin with, as on the desktop card.
    func togglePick(_ taskId: String, on item: OwnerAttentionItem) {
        guard let approval = item.decision?.approval else { return }
        let key = Self.recordKey(approval.sourceFeatureId, approval.proposalId)
        var list = pickedTasks[key] ?? []
        if let index = list.firstIndex(of: taskId) { list.remove(at: index) } else { list.append(taskId) }
        pickedTasks[key] = list.isEmpty ? nil : list
    }

    /// Whether deciding this way reads the producer's status first: the other threads' tasks an approve can bring
    /// along, or the origin card itself.
    nonisolated static func readsStatus(_ rule: ApprovalDecisionRule) -> Bool {
        rule.otherThreadTasks != nil || rule.input == "origin-card"
    }

    /// The decision past approve and reject an action of a card sends (F342 AC-A2), by its contract id.
    nonisolated static func wayVerb(_ actionId: String) -> DecisionWayVerb? {
        if actionId.hasPrefix("decision:") { return .respond }
        if actionId.hasPrefix("resolve:") { return .resolve }
        return nil
    }

    /// Where the names typed on a clash are kept: this proposal and exactly the conflict they were typed for.
    func conflictKey(_ recordKey: String, _ approval: ApprovalHubItem) -> String {
        recordKey + "#" + (approval.detail["conflict"]?["fingerprint"]?.stringValue ?? "")
    }

    /// The new main name typed for an older entity on this item's clash.
    func replacement(_ entityId: String, on item: OwnerAttentionItem) -> String {
        guard let approval = item.decision?.approval else { return "" }
        return conflictNames[conflictKey(Self.recordKey(approval.sourceFeatureId, approval.proposalId), approval)]?[entityId] ?? ""
    }

    func setReplacement(_ entityId: String, _ name: String, on item: OwnerAttentionItem) {
        guard let approval = item.decision?.approval else { return }
        let key = conflictKey(Self.recordKey(approval.sourceFeatureId, approval.proposalId), approval)
        var names = conflictNames[key] ?? [:]
        names[entityId] = name
        conflictNames[key] = names.values.contains { !$0.isEmpty } ? names : nil
    }
}

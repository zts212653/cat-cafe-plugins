import CatCafeKit
import Foundation

/// F342 AC-A2: the kinds the phone decides by their way, never by their name.
extension TodoStore {
    /// The rule of every kind the phone decides by its way right now: the host lists the phone among its surfaces, the
    /// phone supplies the way, and the gateway sends decisions by the manifest.
    func wayRules() -> [String: ApprovalDecisionRule] {
        var rules: [String: ApprovalDecisionRule] = [:]
        for entry in manifest {
            if let rule = DecisionWayContract.entry(for: entry.id, manifest: manifest, routes: decisionRoutes)?.decision {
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
}

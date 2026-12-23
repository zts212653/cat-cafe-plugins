import CatCafeKit
import Foundation
import Observation

/// Who runs each scheduled task that waits for his approval, and how hard: read beside the original proposals, for the
/// cards and for the folded lines of a batch.
@MainActor @Observable
final class ScheduleRuns {
    struct Run: Equatable {
        var runner: ScheduleRunner
        /// Nil until it is read, or when no run is coming.
        var effort: CatEffort?
    }

    private(set) var byProposal: [String: Run] = [:]
    private var templates: [ScheduleTemplate]?
    @ObservationIgnored private var pairing = 0

    /// Another Mac's tasks are not this one's.
    func reset() {
        pairing += 1
        byProposal = [:]
        templates = nil
    }

    /// A template's name; nil when it cannot be read.
    func templateLabel(_ id: String?) -> String? {
        let label = templates?.first { $0.templateId == id }?.label
        return label?.isEmpty == false ? label : nil
    }

    func read(_ proposals: [JSONValue], cats: [HostCatMetadata], client: GatewayClient) async {
        guard !proposals.isEmpty else { return }
        let asked = pairing
        if templates == nil, let read = try? await client.fetchScheduleTemplates(), asked == pairing { templates = read }
        for proposal in proposals {
            guard asked == pairing else { return }
            guard let id = proposal["proposalId"]?.stringValue else { continue }
            guard let runner = ScheduleRunner(proposal: proposal, templates: templates ?? [], cats: cats) else {
                byProposal[id] = nil
                continue
            }
            let before = byProposal[id]
            byProposal[id] = Run(runner: runner, effort: before?.runner == runner ? before?.effort : nil)
            guard let conversation = runner.effortThreadId else { continue }
            let effort = await client.fetchEffort(of: runner.catId, in: conversation)
            guard asked == pairing else { return }
            byProposal[id]?.effort = effort
        }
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

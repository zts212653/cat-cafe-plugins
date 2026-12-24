import Foundation
import Observation

/// Who runs each scheduled task that waits for his approval, and how hard: read beside the original proposals, for the
/// cards and for the folded lines of a batch.
@MainActor @Observable
public final class ScheduleRuns {
    public struct Run: Equatable, Sendable {
        public var runner: ScheduleRunner
        /// Nil until it is read, or when no run is coming.
        public var effort: CatEffort?
    }

    public private(set) var byProposal: [String: Run] = [:]
    private var templates: [ScheduleTemplate]?
    @ObservationIgnored private var reads = 0
    /// Each proposal's newest read; none after another pairing, so nothing read before it lands.
    @ObservationIgnored private var newest: [String: Int] = [:]

    public init() {}

    /// Another Mac's tasks are not this one's.
    public func reset() {
        newest = [:]
        byProposal = [:]
        templates = nil
    }

    /// A template's name; nil when it cannot be read.
    public func templateLabel(_ id: String?) -> String? {
        let label = templates?.first { $0.templateId == id }?.label
        return label?.isEmpty == false ? label : nil
    }

    /// Starts reading who runs `proposals`. The list is read again and again: a proposal takes only what its newest read
    /// is told, however late an earlier one is answered.
    @discardableResult
    public func read(_ proposals: [JSONValue], cats: [HostCatMetadata], client: GatewayClient) -> Task<Void, Never> {
        reads += 1
        let mine = reads
        let asked = proposals.compactMap { proposal in proposal["proposalId"]?.stringValue.map { (id: $0, proposal: proposal) } }
        for one in asked { newest[one.id] = mine }
        return Task {
            guard !asked.isEmpty else { return }
            if templates == nil, let read = try? await client.fetchScheduleTemplates(), asked.contains(where: { newest[$0.id] == mine }) {
                templates = read
            }
            for (id, proposal) in asked where newest[id] == mine {
                guard let runner = ScheduleRunner(proposal: proposal, templates: templates ?? [], cats: cats) else {
                    byProposal[id] = nil
                    continue
                }
                let before = byProposal[id]
                byProposal[id] = Run(runner: runner, effort: before?.runner == runner ? before?.effort : nil)
                guard let conversation = runner.effortThreadId else { continue }
                let effort = await client.fetchEffort(of: runner.catId, in: conversation)
                if newest[id] == mine { byProposal[id]?.effort = effort }
            }
        }
    }
}

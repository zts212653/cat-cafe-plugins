import Foundation

/// Mailbox first-layer groups in desktop display order (`packages/shared/src/types/owner-attention.ts`).
public enum OwnerAttentionGroup: String, Codable, Sendable, CaseIterable, Hashable {
    case decisions
    case other
    case mentions
    case staleMentions = "stale_mentions"
    case drafts
    case reminders
    case quiet
}

public struct OwnerAttentionSourceState: Codable, Sendable, Hashable {
    public let status: String
    public let exhaustiveness: String

    public init(status: String, exhaustiveness: String) {
        self.status = status
        self.exhaustiveness = exhaustiveness
    }
}

public struct OwnerAttentionSources: Codable, Sendable, Hashable {
    public let decisions: OwnerAttentionSourceState
    public let mentions: OwnerAttentionSourceState
    public let asks: OwnerAttentionSourceState
    public let drafts: OwnerAttentionSourceState
    public let reminders: OwnerAttentionSourceState
}

public struct OwnerAttentionConsistency: Codable, Sendable, Hashable {
    public let state: String
    public let reasons: [String]
}

public struct OwnerAttentionBadgeCount: Codable, Sendable, Hashable {
    public let count: Int?
    public let known: Int
}

public struct OwnerAttentionCounts: Codable, Sendable, Hashable {
    public let badge: OwnerAttentionBadgeCount
    public let groups: [String: Int]

    public func count(for group: OwnerAttentionGroup) -> Int {
        groups[group.rawValue] ?? 0
    }
}

public struct OwnerAttentionHomePlacement: Codable, Sendable, Hashable {
    public let list: String
    public let staleSince: Int64?
}

public struct ApprovalMaterialization: Codable, Sendable, Hashable {
    public let state: String
    public let detail: String?
    public let updatedAt: Int64?
    /// The producer's proof of what the approval wrote; with the record's `detail.canonicalEffectProofRef` it says the
    /// effect happened (desktop `canonicalDomainEffect`).
    public let effectProofRef: String?

    public init(state: String, detail: String? = nil, updatedAt: Int64? = nil, effectProofRef: String? = nil) {
        self.state = state
        self.detail = detail
        self.updatedAt = updatedAt
        self.effectProofRef = effectProofRef
    }
}

public struct ApprovalRoundAnswer: Codable, Sendable, Hashable {
    public let count: Int
    public let at: Int64
}

public struct ApprovalRoundAsk: Codable, Sendable, Hashable {
    public let messageId: String
    public let instruction: String
    public let requestedAt: Int64
    public let answer: ApprovalRoundAnswer?
}

public struct ApprovalRoundReplaced: Codable, Sendable, Hashable {
    public let proposalId: String?
    public let ask: ApprovalRoundAsk?
    public let before: [String: JSONValue]?
}

public struct ApprovalRoundInfo: Codable, Sendable, Hashable {
    public let key: String
    public let ask: ApprovalRoundAsk?
    public let replaced: ApprovalRoundReplaced?
}

public struct ApprovalCardCoordinate: Codable, Sendable, Hashable {
    public let threadId: String
    public let messageId: String
}

public struct ApprovalNavigation: Codable, Sendable, Hashable {
    public let state: String
    public let originRef: JSONValue?
    public let approvalCardRef: ApprovalCardCoordinate?
    public let legacyThreadId: String?

    public var threadId: String? {
        if state == "anchored" {
            if let t = originRef?["threadId"]?.stringValue, !t.isEmpty { return t }
            return approvalCardRef?.threadId
        }
        if state == "legacy_unanchored" {
            return legacyThreadId
        }
        return nil
    }
}

/// Lossless `ApprovalHubItem` matching `packages/shared/src/types/approval-hub.ts`.
/// `ownerUserId` is optional because `UnifiedAttentionItemV1.approval` inherits `ownerUserId` from the parent snapshot.
public struct ApprovalHubItem: Codable, Sendable, Hashable {
    public let proposalId: String
    public let sourceFeatureId: String
    public let ownerUserId: String?
    public let requesterCatId: String
    public let createdAt: Int64
    public let expiresAt: Int64?
    public let inlineApprovable: Bool
    public let decisionMode: String?
    public let summary: String
    public let detail: [String: JSONValue]
    public let navigation: ApprovalNavigation
    public let resolution: String
    public let materialization: ApprovalMaterialization
    public let round: ApprovalRoundInfo?
    /// Its card's key points, the same words on its list item (`approval-points.ts`); not every kind gives them.
    public let points: JSONValue?

    public init(
        proposalId: String,
        sourceFeatureId: String,
        ownerUserId: String?,
        requesterCatId: String,
        createdAt: Int64,
        expiresAt: Int64?,
        inlineApprovable: Bool,
        decisionMode: String?,
        summary: String,
        detail: [String: JSONValue],
        navigation: ApprovalNavigation,
        resolution: String,
        materialization: ApprovalMaterialization,
        round: ApprovalRoundInfo?,
        points: JSONValue? = nil
    ) {
        self.proposalId = proposalId
        self.sourceFeatureId = sourceFeatureId
        self.ownerUserId = ownerUserId
        self.requesterCatId = requesterCatId
        self.createdAt = createdAt
        self.expiresAt = expiresAt
        self.inlineApprovable = inlineApprovable
        self.decisionMode = decisionMode
        self.summary = summary
        self.detail = detail
        self.navigation = navigation
        self.resolution = resolution
        self.materialization = materialization
        self.round = round
        self.points = points
    }

    /// Rebinds the outer snapshot's `ownerUserId` onto a host-projected `decision.approval`
    /// (`companion-decision-items.ts` strips `ownerUserId` onto the outer snapshot).
    /// Preserves any already-present `ownerUserId` so mismatched-owner checks stay strict.
    public func withBoundOwner(_ snapshotOwnerUserId: String) -> ApprovalHubItem {
        guard ownerUserId == nil, !snapshotOwnerUserId.isEmpty else { return self }
        return ApprovalHubItem(
            proposalId: proposalId,
            sourceFeatureId: sourceFeatureId,
            ownerUserId: snapshotOwnerUserId,
            requesterCatId: requesterCatId,
            createdAt: createdAt,
            expiresAt: expiresAt,
            inlineApprovable: inlineApprovable,
            decisionMode: decisionMode,
            summary: summary,
            detail: detail,
            navigation: navigation,
            resolution: resolution,
            materialization: materialization,
            round: round,
            points: points
        )
    }

    public var isExpiredAtNow: Bool {
        guard let expiresAt else { return false }
        return expiresAt < Int64(Date().timeIntervalSince1970 * 1000)
    }

    public func isExpired(at nowMs: Int64) -> Bool {
        guard let expiresAt else { return false }
        return expiresAt < nowMs
    }
}

public struct ApprovalProducerManifestEntry: Codable, Sendable, Hashable, Identifiable {
    public let id: String
    public let badgeLabel: String?
    public let label: String?
    public let cardContractVersion: Int?
    public let lifecycleVersion: Int?
    public let decisionEndpointBase: String?
    /// The catalog's rule for deciding this kind (F342 #7): what it takes and which surfaces can give it.
    public let decision: ApprovalDecisionRule?
    /// Where an origin card is read and answered (`routePrefix`, F342 AC-A2); other kinds use `decisionEndpointBase`.
    public let decisionReceipt: ApprovalDecisionReceipt?

    public init(
        id: String,
        badgeLabel: String? = nil,
        label: String? = nil,
        cardContractVersion: Int? = nil,
        lifecycleVersion: Int? = nil,
        decisionEndpointBase: String? = nil,
        decision: ApprovalDecisionRule? = nil,
        decisionReceipt: ApprovalDecisionReceipt? = nil
    ) {
        self.id = id
        self.badgeLabel = badgeLabel
        self.label = label
        self.cardContractVersion = cardContractVersion
        self.lifecycleVersion = lifecycleVersion
        self.decisionEndpointBase = decisionEndpointBase
        self.decision = decision
        self.decisionReceipt = decisionReceipt
    }
}

/// `approval-producer-catalog.ts`'s `decisionReceipt`, as the manifest carries it.
public struct ApprovalDecisionReceipt: Codable, Sendable, Hashable {
    public let routePrefix: String?

    public init(routePrefix: String? = nil) { self.routePrefix = routePrefix }
}

/// `approval-producer-catalog.ts`'s `ApprovalDecisionRule`, as the manifest carries it.
public struct ApprovalDecisionRule: Codable, Sendable, Hashable {
    public let input: String
    public let conflict: String?
    public let otherThreadTasks: String?
    public let surfaces: [String]

    public init(input: String, conflict: String? = nil, otherThreadTasks: String? = nil, surfaces: [String]) {
        self.input = input
        self.conflict = conflict
        self.otherThreadTasks = otherThreadTasks
        self.surfaces = surfaces
    }
}

public struct ApprovalHubPendingResponse: Codable, Sendable {
    public let items: [ApprovalHubItem]
    public let count: Int
    public let manifest: [ApprovalProducerManifestEntry]
    public let identity: JSONValue?
    public let coverage: JSONValue?
    /// The gateway sends decisions wherever the manifest says (`x-decision-routes`); an older one does not.
    public var decisionRoutes = false
    /// The decisions past approve and reject the gateway forwards (`x-decision-verbs`: `respond`, `resolve`).
    public var decisionVerbs: Set<String> = []

    enum CodingKeys: String, CodingKey { case items, count, manifest, identity, coverage }
}

public struct SettledApprovalHubItem: Codable, Sendable, Hashable, Identifiable {
    public var id: String { "\(sourceFeatureId):\(proposalId)" }
    public let proposalId: String
    public let sourceFeatureId: String
    public let ownerUserId: String
    public let requesterCatId: String?
    public let summary: String
    public let resolution: String
    public let decidedAt: Int64
    public let decidedBy: String?
    public let closedReason: String?
    public let detail: [String: JSONValue]?
    public let navigation: ApprovalNavigation?
    public let materialization: ApprovalMaterialization?
}

public struct ApprovalHistoryPageMeta: Codable, Sendable, Hashable {
    public let limit: Int
    public let nextCursor: String?
    public let hasMore: Bool
}

public struct ApprovalHistoryPage: Codable, Sendable {
    public let items: [SettledApprovalHubItem]
    public let count: Int
    public let manifest: [ApprovalProducerManifestEntry]
    public let page: ApprovalHistoryPageMeta
    public let identity: JSONValue?
    public let coverage: JSONValue?
}

public enum ApprovalHistoryPageResult: Sendable {
    case ready(ApprovalHistoryPage)
    case preparing
}

/// Structured work detail extracted from `linkedNeedsMe` matching desktop `work-detail.ts`.
public struct NonApprovalWorkDetail: Sendable, Hashable {
    public let workTitle: String?
    public let recommendation: String?
    public let systemRecommendationKey: String?
    public let goal: String?
    public let ownerCatId: String?
    public let hasPreparedWork: Bool

    public var isEmpty: Bool {
        workTitle == nil && recommendation == nil && systemRecommendationKey == nil && goal == nil && !hasPreparedWork
    }
}

/// Lossless `UnifiedAttentionItemV1` wrapper for `OwnerAttentionDecisionItem.decision`.
public struct UnifiedAttentionDecision: Codable, Sendable, Hashable {
    public let approval: ApprovalHubItem?
    public let runtimeInteraction: JSONValue?
    public let choiceRequest: JSONValue?
    public let collectiveAccountabilityRequest: JSONValue?
    public let collectiveProjectAttention: JSONValue?
    public let linkedNeedsMe: [JSONValue]?
    public let raw: JSONValue

    private enum CodingKeys: String, CodingKey {
        case approval
        case runtimeInteraction
        case choiceRequest
        case collectiveAccountabilityRequest
        case collectiveProjectAttention
        case linkedNeedsMe
    }

    public init(from decoder: Decoder) throws {
        let rawVal = try JSONValue(from: decoder)
        self.raw = rawVal
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.approval = try c.decodeIfPresent(ApprovalHubItem.self, forKey: .approval)
        self.runtimeInteraction = try c.decodeIfPresent(JSONValue.self, forKey: .runtimeInteraction)
        self.choiceRequest = try c.decodeIfPresent(JSONValue.self, forKey: .choiceRequest)
        self.collectiveAccountabilityRequest = try c.decodeIfPresent(JSONValue.self, forKey: .collectiveAccountabilityRequest)
        self.collectiveProjectAttention = try c.decodeIfPresent(JSONValue.self, forKey: .collectiveProjectAttention)
        self.linkedNeedsMe = try c.decodeIfPresent([JSONValue].self, forKey: .linkedNeedsMe)
    }

    public func encode(to encoder: Encoder) throws {
        try raw.encode(to: encoder)
    }

    /// Full untruncated host decision summary (unlike `OwnerAttentionItem.ask` which the host clips to 80 chars).
    public var fullSummary: String? {
        guard let s = raw["summary"]?.stringValue?.trimmingCharacters(in: .whitespacesAndNewlines), !s.isEmpty else {
            return nil
        }
        return s
    }

    public var decisionRef: String? {
        raw["decisionRef"]?.stringValue
    }

    public var preferenceCoordinate: JSONValue? {
        raw["preferenceCoordinate"]
    }

    /// Mirrors `readWorkDetail` + `readWorkSystemRecommendation` in desktop `work-detail.ts`.
    public var workDetail: NonApprovalWorkDetail {
        let rowKind = raw["kind"]?.stringValue
        guard let linkedNeedsMe, let rowKind else {
            return NonApprovalWorkDetail(
                workTitle: nil,
                recommendation: nil,
                systemRecommendationKey: nil,
                goal: nil,
                ownerCatId: nil,
                hasPreparedWork: false
            )
        }
        let found = linkedNeedsMe.first { entry in
            entry["receipt"]?["eligible"]?.boolValue == true
                && entry["receipt"]?["kind"]?.stringValue == rowKind
                && entry["ownerRead"]?.objectValue != nil
        }
        guard let entry = found,
              let receipt = entry["receipt"],
              let ownerRead = entry["ownerRead"]
        else {
            return NonApprovalWorkDetail(
                workTitle: nil,
                recommendation: nil,
                systemRecommendationKey: nil,
                goal: nil,
                ownerCatId: nil,
                hasPreparedWork: false
            )
        }
        func nonBlank(_ v: JSONValue?) -> String? {
            guard let s = v?.stringValue, !s.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return nil }
            return s
        }
        let outcome = ownerRead["brief"]?["outcome"]
        let goal = outcome?["state"]?.stringValue == "known" ? nonBlank(outcome?["value"]) : nil
        let prepared = ownerRead["preparedArtifact"]
        let preparedFields = ["artifactRef", "artifactRevision", "completenessRef", "previewRef", "openInWorkspaceRef"]
        let hasPreparedWork = prepared?.objectValue != nil && preparedFields.allSatisfy { nonBlank(prepared?[$0]) != nil }
        let producerId = receipt["producer"]?["producerId"]?.stringValue
        let subjectRef = receipt["producer"]?["subjectRef"]?.stringValue
        let sysKey: String? = (producerId == "f290.collective_work_result"
            && subjectRef != nil
            && decisionRef == "\(producerId!):\(subjectRef!)")
            ? "mailboxEntryCopy.collectiveResultReady"
            : nil
        return NonApprovalWorkDetail(
            workTitle: nonBlank(ownerRead["work"]?["title"]),
            recommendation: nonBlank(receipt["recommendation"]),
            systemRecommendationKey: sysKey,
            goal: goal,
            ownerCatId: nonBlank(ownerRead["work"]?["ownerCatId"]),
            hasPreparedWork: hasPreparedWork
        )
    }

    /// Mirrors `decisionKindKey` in `host-attention-decision-kind.ts`.
    public var decisionKindKey: String {
        if let approval { return "approval:\(approval.sourceFeatureId)" }
        if let runtime = runtimeInteraction {
            switch runtime["kind"]?.stringValue {
            case "conversation_decision": return "conversation_decision"
            case "approval": return "runtime_approval"
            case "elicitation": return "runtime_elicitation"
            default: return "runtime_question"
            }
        }
        if choiceRequest != nil { return "runtime_question" }
        if collectiveAccountabilityRequest != nil || collectiveProjectAttention != nil { return "collective" }
        if hasLinkedProducer("f290.collective_work_result") { return "collective" }
        if hasLinkedProducer("f309.content_review") { return "content_review" }
        return "other"
    }

    private func hasLinkedProducer(_ producerId: String) -> Bool {
        guard let linkedNeedsMe else { return false }
        return linkedNeedsMe.contains { $0["receipt"]?["producer"]?["producerId"]?.stringValue == producerId }
    }
}

public struct OwnerAttentionMentionAfter: Codable, Sendable, Hashable {
    public let messages: Int
    public let lastAt: Int64?
}

public struct OwnerAttentionMentionThread: Codable, Sendable, Hashable {
    public let leadId: String
    public let open: Int
}

public struct OwnerAttentionMentionPayload: Codable, Sendable, Hashable {
    public let messageId: String
    public let content: String
    /// Names those words, as `WaitingItem.sourceHash` does.
    public let sourceHash: String?
    public let judgement: JSONValue?
    public let after: OwnerAttentionMentionAfter?
    public let thread: OwnerAttentionMentionThread?
    public let snoozedUntil: Int64?
    public let expectedRevision: Int?
}

public struct OwnerAttentionDraftPayload: Codable, Sendable, Hashable {
    public let revision: Int
    public let updatedAt: Int64
    public let preview: String
    public let length: Int
    public let hasAttachments: Bool
    public let isPrivate: Bool

    private enum CodingKeys: String, CodingKey {
        case revision, updatedAt, preview, length, hasAttachments
        case isPrivate = "private"
    }
}

/// A cat answered him and its turn ended without calling him (cat-cafe 「答完就亮」): one per conversation, the newest. Nothing
/// to press on it; it leaves once he has the conversation in front of him. Its item's `group` is nil where an @ of the same
/// conversation has its row in 「@你」: the answer is then a line of that row.
public struct OwnerAttentionAnswerPayload: Codable, Sendable, Hashable {
    /// The reply: opening it lands on the answer.
    public let messageId: String
    /// How the answer opens, plain text.
    public let line: String
    /// His words it answers; empty when they had no text.
    public let asked: String
}

public struct OwnerAttentionReminderPayload: Codable, Sendable, Hashable {
    public let key: String
    public let category: String
    public let title: String
    public let detail: String?
}

/// Lossless `OwnerAttentionItem` matching `packages/shared/src/types/owner-attention.ts`.
public struct OwnerAttentionItem: Codable, Sendable, Hashable, Identifiable {
    public let id: String
    public let version: String
    public let group: OwnerAttentionGroup?
    public let threadId: String?
    public let threadTitle: String?
    public let catId: String?
    public let ask: String?
    public let at: Int64?
    public let home: OwnerAttentionHomePlacement?
    public let kind: String
    /// On a decision: names what its card says, as `WaitingItem.sourceHash` does.
    public let sourceHash: String?
    /// On a decision: put off until then; off Home, still his to decide here.
    public let snoozedUntil: Int64?
    public let decision: UnifiedAttentionDecision?
    public let mention: OwnerAttentionMentionPayload?
    public let draft: OwnerAttentionDraftPayload?
    public let reminder: OwnerAttentionReminderPayload?
    public let answer: OwnerAttentionAnswerPayload?
}

extension OwnerAttentionItem {
    /// A cat's answer he has not seen (`answer` is set): not an @, asks nothing of him.
    public var isAnswer: Bool { kind == "answer" && answer != nil }

    /// An @ from the conversation `conversationId` (never when it is nil): it is in front of him already, so the
    /// arrival banner over that conversation leaves it out. The mailbox lists it like any other.
    public func isMention(in conversationId: String?) -> Bool {
        guard let conversationId else { return false }
        return kind == "mention" && threadId == conversationId
    }
}

public struct OwnerAttentionSnapshotV1: Codable, Sendable {
    public let v: Int
    public let ownerUserId: String
    public let snapshotVersion: Int
    public let generatedAt: Int64
    public let status: String
    public let sources: OwnerAttentionSources
    public let consistency: OwnerAttentionConsistency
    public let counts: OwnerAttentionCounts
    public let items: [OwnerAttentionItem]

    public init(
        v: Int,
        ownerUserId: String,
        snapshotVersion: Int,
        generatedAt: Int64,
        status: String,
        sources: OwnerAttentionSources,
        consistency: OwnerAttentionConsistency,
        counts: OwnerAttentionCounts,
        items: [OwnerAttentionItem]
    ) {
        self.v = v
        self.ownerUserId = ownerUserId
        self.snapshotVersion = snapshotVersion
        self.generatedAt = generatedAt
        self.status = status
        self.sources = sources
        self.consistency = consistency
        self.counts = counts
        self.items = items
    }

    public func items(in group: OwnerAttentionGroup) -> [OwnerAttentionItem] {
        items.filter { $0.group == group }
    }
}

public struct OwnerAttentionActionTarget: Codable, Sendable, Hashable {
    public let id: String
    public let version: String

    public init(id: String, version: String) {
        self.id = id
        self.version = version
    }
}

public struct OwnerAttentionActionRequest: Encodable, Sendable, Hashable {
    public let action: String
    public let items: [OwnerAttentionActionTarget]
    public let undoId: String?
    public let needsOwner: Bool?

    public init(action: String, items: [OwnerAttentionActionTarget], undoId: String? = nil, needsOwner: Bool? = nil) {
        self.action = action
        self.items = items
        self.undoId = undoId
        self.needsOwner = needsOwner
    }
}

public struct OwnerAttentionAttemptQuery: Sendable, Hashable {
    public let intent: String?
    public let decisionId: String?
    public let selectedDraftIds: [String]?
    public let decisionDigest: String?
    public let operationId: String?

    public init(
        intent: String? = nil,
        decisionId: String? = nil,
        selectedDraftIds: [String]? = nil,
        decisionDigest: String? = nil,
        operationId: String? = nil
    ) {
        self.intent = intent
        self.decisionId = decisionId
        self.selectedDraftIds = selectedDraftIds
        self.decisionDigest = decisionDigest
        self.operationId = operationId
    }

    public var queryItems: [URLQueryItem] {
        var out: [URLQueryItem] = []
        if let intent { out.append(URLQueryItem(name: "intent", value: intent)) }
        if let decisionId { out.append(URLQueryItem(name: "decisionId", value: decisionId)) }
        if let selectedDraftIds, !selectedDraftIds.isEmpty {
            out.append(URLQueryItem(name: "selectedDraftIds", value: selectedDraftIds.joined(separator: ",")))
        }
        if let decisionDigest { out.append(URLQueryItem(name: "decisionDigest", value: decisionDigest)) }
        if let operationId { out.append(URLQueryItem(name: "operationId", value: operationId)) }
        return out
    }
}

public struct OwnerAttentionAttemptResult: Codable, Sendable, Hashable {
    public let outcome: String
    public let reason: String?
}

public struct OwnerAttentionItemReadV1: Codable, Sendable {
    public let v: Int
    public let ownerUserId: String
    public let id: String
    public let readAt: Int64
    public let state: String
    public let item: OwnerAttentionItem?
    public let hiddenBy: String?
    public let settled: JSONValue?
    public let reason: String?
    public let attempt: OwnerAttentionAttemptResult?
}

/// Where a write stands among the gateway's homes: every home that orders above it shows it (`HomeLedger`).
public struct HomeWrite: Sendable, Hashable {
    public let run: Int64
    public let version: Int64

    public init(run: Int64, version: Int64) {
        self.run = run
        self.version = version
    }

    /// `x-home-run` and `x-home-version`, on an answer that took something off Home.
    init?(_ http: HTTPURLResponse) {
        guard let run = http.value(forHTTPHeaderField: "x-home-run").flatMap(Int64.init),
              let version = http.value(forHTTPHeaderField: "x-home-version").flatMap(Int64.init) else { return nil }
        self.init(run: run, version: version)
    }
}

public struct OwnerAttentionActionResponse: Codable, Sendable {
    public let ok: Bool?
    public let outcome: String?
    public let reason: String?
    public let undoId: String?
    public let items: [OwnerAttentionItemReadV1]?
    public internal(set) var home: HomeWrite?

    private enum CodingKeys: String, CodingKey { case ok, outcome, reason, undoId, items }

    public var isDone: Bool { outcome == "done" || (outcome == nil && ok == true) }

    /// The action that takes `request` back: 「忽略」 and 「处理了」 are undone, a decision's 「忽略」 is restored.
    public func undo(of request: OwnerAttentionActionRequest) -> OwnerAttentionActionRequest? {
        guard isDone else { return nil }
        switch request.action {
        case "ignore", "mark_done": return undoId.map { OwnerAttentionActionRequest(action: "undo_ignore", items: request.items, undoId: $0) }
        case "ignore_decision": return OwnerAttentionActionRequest(action: "restore_decision", items: request.items)
        default: return nil
        }
    }
}

public struct ThreadAttentionGroup: Codable, Sendable, Hashable, Identifiable {
    public let id: String
    public let name: String?
    public let threadIds: [String]?
}

public struct ThreadAttentionConfigResponse: Codable, Sendable {
    public let groups: [ThreadAttentionGroup]
}

public struct CatEffortOptions: Sendable, Hashable {
    public let inherited: String
    public let options: [String]

    public init(inherited: String, options: [String]) {
        self.inherited = inherited
        self.options = options
    }
}

public struct HostCatMetadata: Codable, Sendable, Hashable, Identifiable {
    public let id: String
    public let displayName: String?
    public let nickname: String?
    public let variantLabel: String?
    public let defaultModel: String?
    public let mentionPatterns: [String]?
    /// The efforts his model takes and the one he uses when nobody asks, as the host worked them out. The phone keeps no table of models.
    public let effortOptions: [String]?
    public let defaultEffort: String?
    /// The cat a message or a scheduled task that names none goes to.
    public let isDefaultResponder: Bool?
    // Read by the `@` panel, as the desktop's picker reads them (`MentionPanelCatalog`).
    public let breedId: String?
    public let breedDisplayName: String?
    public let name: String?
    public let avatar: String?
    public let roleDescription: String?
    public let personality: String?
    public let provider: String?
    public let color: JSONValue?
    public let roster: JSONValue?

    public var label: String {
        if let nickname, !nickname.isEmpty { return nickname }
        if let displayName, !displayName.isEmpty { return displayName }
        return id
    }

    /// The cat's secondary tint hex from host metadata (`color.secondary`), if present and non-empty.
    public var secondaryColorHex: String? {
        guard let raw = color?["secondary"]?.stringValue?.trimmingCharacters(in: .whitespacesAndNewlines),
              !raw.isEmpty
        else { return nil }
        return raw
    }

    /// Nil for a cat whose model takes no effort.
    public var efforts: CatEffortOptions? {
        effortOptions.map { CatEffortOptions(inherited: defaultEffort ?? "", options: $0) }
    }
}

public struct HostCatsMetadataResponse: Codable, Sendable {
    public let cats: [HostCatMetadata]
}

public struct AttentionChangedEvent: Codable, Sendable, Hashable {
    public let snapshotVersion: Int?
    public let generatedAt: Int64
}

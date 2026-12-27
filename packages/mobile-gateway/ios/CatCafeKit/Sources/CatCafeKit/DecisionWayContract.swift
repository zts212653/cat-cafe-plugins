import Foundation

/// F342 AC-A2: a kind the phone has no card of its own for, decided by its way alone (the host's
/// `decision-way-contract.ts`, replayed from `decision-<way>.v1.json`). Registering a kind once in the host's catalog is
/// what lets the phone decide it; nothing here names a kind.
public enum DecisionWayContract {
    /// The ways a kind without a card of its own is drawn by.
    static let ways: Set<String> = ["verdict", "full-text", "origin-card"]
    /// The options of those ways the phone offers or honours; a rule with any other stays read-only here.
    static let otherThreadTasks: Set<String> = ["optional"]
    static let conflicts: Set<String> = ["resolve-on-card"]

    /// The manifest entry the phone decides this kind by, or nil when it shows the kind read-only: the gateway sends
    /// decisions by the manifest, the host lists the phone among the kind's surfaces (an older host does not), and the
    /// way and every option of it are ones the phone supplies. An origin card is answered at its producer's route, and
    /// only through a gateway that forwards an answer (`respond` in `x-decision-verbs`).
    public static func entry(
        for producerId: String, manifest: [ApprovalProducerManifestEntry], routes: Bool, verbs: Set<String> = []
    ) -> ApprovalProducerManifestEntry? {
        // One `/api/<name>` segment, the shape the gateway forwards (`DECISION_BASE` in decision-routes.ts).
        func isHostApiBase(_ base: String?) -> Bool {
            base?.range(of: "^/api/[a-z0-9-]+$", options: .regularExpression) != nil
        }
        guard routes, ApprovalCardVersionGate.supportedVersion(for: producerId) == nil,
              let entry = manifest.first(where: { $0.id == producerId }), let rule = entry.decision,
              rule.surfaces.contains("phone"), ways.contains(rule.input),
              rule.otherThreadTasks.map(otherThreadTasks.contains) ?? true,
              rule.conflict.map(conflicts.contains) ?? true
        else { return nil }
        if rule.input == "origin-card" {
            return verbs.contains("respond") && isHostApiBase(entry.decisionReceipt?.routePrefix) ? entry : nil
        }
        return isHostApiBase(entry.decisionEndpointBase) ? entry : nil
    }

    /// The card, or nil when this item is shown read-only: a clash the gateway cannot settle (`resolve`) or the
    /// conflict does not fully describe, or the full text it is decided on did not come with it.
    public static func derive(
        _ input: ApprovalCardContractInput, entry: ApprovalProducerManifestEntry, verbs: Set<String> = []
    ) -> ApprovalCardDerivation? {
        guard let rule = entry.decision else { return nil }
        let item = input.item
        if item.resolution == "open" {
            if rule.conflict == "resolve-on-card", truthy(item.detail["conflict"]) {
                return verbs.contains("resolve") ? entityConflict(input, entry: entry) : nil
            }
            if rule.input == "origin-card" { return originCard(input, entry: entry) }
        }
        let version = entry.cardContractVersion ?? 1
        func card(
            title: String, mode: String, read: String? = nil, content: JSONValue? = nil,
            actions: [ApprovalContractAction] = [], receiptKeys: [String] = []
        ) -> ApprovalCardDerivation {
            ApprovalCardDerivation(
                producerId: item.sourceFeatureId, cardContractVersion: version, proposalId: item.proposalId, title: title,
                mode: mode, read: read, fields: [], context: nil, changes: nil, noticeKeys: nil, content: content,
                originalText: nil, actions: actions, receiptKeys: receiptKeys, isVersionFallback: false
            )
        }
        guard item.resolution == "open" else {
            let words = ApprovalResultWords.keys(
                resolution: item.resolution, effectUnknown: false, sourceFeatureId: item.sourceFeatureId,
                originalEffect: nil, materialization: item.materialization
            )
            return card(title: item.summary, mode: "native", receiptKeys: words)
        }
        guard let base = entry.decisionEndpointBase else { return nil }
        let fullText = rule.input == "full-text"
        let block = fullText ? originalBlock(item, proof: input.originalCard) : nil
        if fullText && block == nil { return nil }
        let read = rule.otherThreadTasks == nil ? nil : statusRead(input.statusRead, proposalId: item.proposalId)
        let known = input.ui.verified && (rule.otherThreadTasks == nil || read != nil)
        let enabled = known && input.ui.busy != true && input.ui.writeBlocked != true
        let stale = item.expiresAt.map { $0 < input.ui.now } ?? false
        let picked = input.ui.picked ?? []

        let approveBody: JSONValue?
        if !fullText {
            approveBody = nil
        } else if let read, read["status"] == .string("pending"), !picked.isEmpty {
            approveBody = .object(["includeTaskIds": .array(picked.map { .string($0) })])
        } else {
            approveBody = .object([:])
        }
        var content: [String: JSONValue]
        if fullText {
            content = ["bodyMarkdown": block?["bodyMarkdown"] ?? .string(""), "originalFields": block?["fields"] ?? .array([])]
            if rule.otherThreadTasks != nil {
                content["otherThreadTasks"] = .object([
                    "groups": read?["groups"] ?? .array([]),
                    "picked": .array(picked.map { .string($0) }),
                ])
            }
        } else {
            content = ["reason": reason(item).map { .string($0) } ?? .null, "points": item.points ?? .array([])]
        }
        let path = "\(base)/\(item.proposalId)"
        let actions = [
            ApprovalContractAction(
                id: "approve", enabled: enabled, copyKey: "mailboxEntryCopy.approve",
                request: ApprovalContractRequest(path: path + "/approve", body: approveBody)
            ),
            ApprovalContractAction(
                id: "reject", enabled: enabled, copyKey: stale ? "mailboxEntryCopy.clear" : "mailboxEntryCopy.reject",
                request: ApprovalContractRequest(path: path + "/reject")
            ),
        ]
        let encoded = item.proposalId.addingPercentEncoding(withAllowedCharacters: segment) ?? item.proposalId
        return card(
            title: block?["title"]?.stringValue ?? item.summary,
            mode: known ? "native" : "read-only",
            read: rule.otherThreadTasks == nil ? nil : "\(base)/\(encoded)",
            content: .object(content),
            actions: actions
        )
    }

    /// The tasks of other threads its status read lists, with the status they were listed in; nil when the read is not
    /// this proposal's.
    static func statusRead(_ value: JSONValue?, proposalId: String) -> [String: JSONValue]? {
        guard let proposal = value?["proposal"], proposal["proposalId"] == .string(proposalId),
              let status = proposal["status"], status.stringValue != nil else { return nil }
        return ["status": status, "groups": value?["livePreview"]?["otherConversations"] ?? .array([])]
    }

    /// The published card the mailbox reads this item from (`originalApprovalSource`): the anchored card of this very
    /// proposal, stamped by the host, with exactly its approve and reject. The host re-read it before sending it.
    static func originalBlock(_ item: ApprovalHubItem, proof: JSONValue?) -> JSONValue? {
        let suffix = "-" + item.proposalId
        guard item.navigation.state == "anchored", let ref = item.navigation.approvalCardRef,
              let cardRef = proof?["cardRef"], let block = proof?["block"],
              cardRef["threadId"] == .string(ref.threadId), cardRef["messageId"] == .string(ref.messageId),
              let blockId = cardRef["blockId"]?.stringValue, blockId.hasSuffix(suffix), blockId.count > suffix.count,
              block["id"] == .string(blockId), block["kind"] == .string("card"), block["v"] == .int(1),
              block["title"]?.stringValue != nil,
              block["meta"]?["approval"] == .object([
                  "producerId": .string(item.sourceFeatureId), "canonicalProposalId": .string(item.proposalId),
              ]),
              let actions = block["actions"]?.arrayValue, actions.count == 2
        else { return nil }
        let prefix = String(blockId.dropLast(suffix.count))
        let both = ["approve", "reject"].allSatisfy { verb in
            actions.filter {
                $0["action"] == .string(prefix + ":" + verb) && $0["payload"] == .object(["proposalId": .string(item.proposalId)])
            }.count == 1
        }
        return both ? block : nil
    }

    /// The proposal's own words for why (the mailbox's `approvalReason`).
    static func reason(_ item: ApprovalHubItem) -> String? {
        for key in ["reason", "rationale", "takeaway", "description"] {
            if let text = item.detail[key]?.stringValue, !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                return text
            }
        }
        return nil
    }

    /// JavaScript truthiness, as the host's `Boolean(item.detail.conflict)` reads it.
    static func truthy(_ value: JSONValue?) -> Bool {
        switch value {
        case .none, .some(.null): false
        case .some(.bool(let flag)): flag
        case .some(.string(let text)): !text.isEmpty
        case .some(.number(let number)): number != 0 && !number.isNaN
        default: true
        }
    }

    /// `encodeURIComponent`'s unreserved characters.
    static let segment = CharacterSet(
        charactersIn: "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-_.!~*'()"
    )
}

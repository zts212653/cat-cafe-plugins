import Foundation

/// F342 AC-A2: the two cards the phone draws apart from a way's generic rules, each the host's own rules
/// (`decision-way-origin-card.ts`, `decision-way-conflict.ts`), replayed from `decision-origin-card.v1.json` and
/// `decision-conflict.v1.json`.
extension DecisionWayContract {
    // MARK: - Origin card (F306)

    /// The interaction in a producer read, when it is this owner's interaction with this id (`runtimeInteractionBody`).
    static func interaction(_ read: JSONValue?, owner: String, id: String) -> JSONValue? {
        guard let record = read?["interaction"], let request = record["request"],
              request["interactionId"] == .string(id), request["owner"]?["userId"] == .string(owner),
              request["kind"]?.stringValue != nil, request["title"]?.stringValue != nil,
              record["revision"]?.intValue != nil, record["status"]?.stringValue != nil
        else { return nil }
        return record
    }

    /// The decisions an approval lists, when every one is whole (id, label and how it ends the request).
    static func decisions(_ request: JSONValue) -> [JSONValue]? {
        guard let list = request["decisions"]?.arrayValue, !list.isEmpty else { return nil }
        let outcomes: Set<String> = ["accept", "decline", "cancel"]
        let whole = list.allSatisfy { decision in
            decision["id"]?.stringValue?.isEmpty == false && decision["label"]?.stringValue?.isEmpty == false
                && outcomes.contains(decision["outcome"]?.stringValue ?? "")
        }
        return whole ? list : nil
    }

    /// What a settled interaction's card says about how it ended (`runtimeTerminalKey`).
    static func terminalKey(_ record: JSONValue) -> String {
        if record["status"] == .string("answered") {
            return record["request"]?["kind"] == .string("question") ? "answered" : "handled"
        }
        switch record["terminal"]?["reasonCode"]?.stringValue {
        case "user_rejected": return "rejected"
        case "user_cancelled": return "cancelled"
        case "host_restarted": return "restarted"
        case "transport_lost": return "lost"
        case "confirmation_unavailable": return "unavailable"
        case "surface_publication_failed": return "publicationFailed"
        default: return "invalid"
        }
    }

    /// The origin card drawn from its producer's read and answered as the card in Chat answers it: one of the decisions
    /// it lists, with the card's own `cardRef` and the revision read. Only this item's own pending approval card is
    /// answered; anything else is read-only with what the card itself would say.
    static func originCard(_ input: ApprovalCardContractInput, entry: ApprovalProducerManifestEntry) -> ApprovalCardDerivation? {
        guard let prefix = entry.decisionReceipt?.routePrefix else { return nil }
        let item = input.item
        let encoded = item.proposalId.addingPercentEncoding(withAllowedCharacters: segment) ?? item.proposalId
        let read = "\(prefix)/\(encoded)"
        let record = item.ownerUserId.flatMap { interaction(input.statusRead, owner: $0, id: item.proposalId) }
        let request = record?["request"]
        let cardRef = record?["cardRef"]
        let anchor = item.navigation.state == "anchored" ? item.navigation.approvalCardRef : nil
        let own: Bool = {
            guard let request, request["kind"] == JSONValue.string("approval"), let cardRef, let anchor,
                  let thread = cardRef["threadId"]?.stringValue, let message = cardRef["messageId"]?.stringValue,
                  let ownerThread = request["owner"]?["threadId"]?.stringValue
            else { return false }
            return thread == ownerThread && thread == anchor.threadId && message == anchor.messageId
        }()
        let title = request?["title"]?.stringValue ?? item.summary
        let description = request?["description"]?.stringValue ?? ""
        func card(mode: String, content: JSONValue, actions: [ApprovalContractAction], notice: String?) -> ApprovalCardDerivation {
            ApprovalCardDerivation(
                producerId: item.sourceFeatureId, cardContractVersion: entry.cardContractVersion ?? 1,
                proposalId: item.proposalId, title: title, mode: mode, read: read, fields: [], context: nil,
                changes: nil, noticeKeys: notice.map { [$0] }, content: content, originalText: nil, actions: actions,
                receiptKeys: [], isVersionFallback: false, onConflict: "reread"
            )
        }
        guard own, let record, let request, let cardRef, record["status"]?.stringValue == "pending",
              let listed = decisions(request)
        else {
            let notice: String
            if let record, own {
                notice = record["status"]?.stringValue == "staged"
                    ? "mailboxRuntimeCopy.preparing" : "mailboxRuntimeCopy.terminal.\(terminalKey(record))"
            } else {
                notice = "mailboxRuntimeCopy.readonly"
            }
            let empty: [String: JSONValue] = ["description": JSONValue.string(description), "decisions": JSONValue.array([])]
            return card(mode: "read-only", content: JSONValue.object(empty), actions: [], notice: notice)
        }
        let ui = input.ui
        let enabled = ui.verified && ui.busy != true && ui.writeBlocked != true
        let revision = record["revision"] ?? .null
        let actions = listed.map { decision -> ApprovalContractAction in
            let id = decision["id"]?.stringValue ?? ""
            let response: [String: JSONValue] = ["kind": JSONValue.string("decision"), "decisionId": JSONValue.string(id)]
            let body: [String: JSONValue] = [
                "cardRef": cardRef, "expectedRevision": revision, "response": JSONValue.object(response),
            ]
            var action = ApprovalContractAction(
                id: "decision:\(id)", enabled: enabled, copyKey: "",
                request: ApprovalContractRequest(path: read + "/respond", body: JSONValue.object(body))
            )
            action.label = decision["label"]?.stringValue
            action.outcome = decision["outcome"]?.stringValue
            return action
        }
        let shown = listed.map { decision -> JSONValue in
            let detail: JSONValue = decision["description"]?.stringValue.map { JSONValue.string($0) } ?? JSONValue.null
            let fields: [String: JSONValue] = [
                "id": decision["id"] ?? JSONValue.null, "label": decision["label"] ?? JSONValue.null,
                "description": detail, "outcome": decision["outcome"] ?? JSONValue.null,
            ]
            return JSONValue.object(fields)
        }
        let content: [String: JSONValue] = ["description": JSONValue.string(description), "decisions": JSONValue.array(shown)]
        return card(
            mode: ui.verified ? "native" : "read-only", content: JSONValue.object(content), actions: actions, notice: nil
        )
    }

    // MARK: - A clash waiting for its resolution (F260)

    /// The resolutions that move a name off an older entity, which then needs a new main name.
    static let renames: Set<String> = ["correct", "transfer"]

    /// The desktop's conflict panel (`EntityConflictResolutionPanel`): what is registered beside what is proposed, one
    /// action per allowed resolution and a reject. A rename waits for each older entity's new main name; every
    /// resolution carries the fingerprint read. Nil when the conflict is not fully described: it is then read-only.
    static func entityConflict(_ input: ApprovalCardContractInput, entry: ApprovalProducerManifestEntry) -> ApprovalCardDerivation? {
        let item = input.item
        guard let endpoint = entry.decisionEndpointBase, let conflict = item.detail["conflict"],
              conflict["version"] == .int(1), let fingerprint = conflict["fingerprint"]?.stringValue,
              let incoming = conflict["incoming"], let candidates = conflict["candidates"]?.arrayValue,
              let allowed = conflict["allowedActions"]?.arrayValue,
              let surfaces = conflict["conflictingSurfaces"]?.arrayValue,
              let required = conflict["canonicalReplacementRequiredFor"]?.arrayValue
        else { return nil }
        let ui = input.ui
        let names = ui.replacements ?? [:]
        let renamed = required.compactMap(\.stringValue)
        func trimmed(_ id: String) -> String { (names[id] ?? "").trimmingCharacters(in: .whitespacesAndNewlines) }
        let ready = renamed.allSatisfy { !trimmed($0).isEmpty }
        let enabled = ui.verified && ui.busy != true && ui.writeBlocked != true
        let encoded = item.proposalId.addingPercentEncoding(withAllowedCharacters: segment) ?? item.proposalId
        let existing = conflict["reason"] == .string("existing-entity-change")
        var actions: [ApprovalContractAction] = allowed.compactMap(\.stringValue).filter { $0 != "reject" }.map { action in
            let rename = renames.contains(action)
            var body: [String: JSONValue] = ["action": .string(action), "fingerprint": .string(fingerprint)]
            if rename && !renamed.isEmpty {
                body["replacementCanonicalNames"] = .object(Dictionary(
                    uniqueKeysWithValues: renamed.map { ($0, JSONValue.string(trimmed($0))) }
                ))
            }
            return ApprovalContractAction(
                id: "resolve:\(action)", enabled: enabled && (!rename || ready),
                copyKey: "entityConflictCopy.actions.\(action)",
                request: ApprovalContractRequest(path: "\(endpoint)/\(encoded)/resolve", body: .object(body))
            )
        }
        actions.append(ApprovalContractAction(
            id: "reject", enabled: enabled, copyKey: "entityConflictCopy.reject",
            request: ApprovalContractRequest(path: "\(endpoint)/\(item.proposalId)/reject")
        ))
        let renameRows: [JSONValue] = renamed.map { id in
            let row: [String: JSONValue] = ["entityId": JSONValue.string(id), "value": JSONValue.string(names[id] ?? "")]
            return JSONValue.object(row)
        }
        let titleKey = existing ? "entityConflictCopy.existing" : "entityConflictCopy.collision"
        let bodyKey = existing ? "entityConflictCopy.existingHint" : "entityConflictCopy.collisionHint"
        let panel: [String: JSONValue] = [
            "titleKey": JSONValue.string(titleKey),
            "bodyCopyKey": JSONValue.string(bodyKey),
            "conflictingSurfaces": JSONValue.array(surfaces),
            "current": JSONValue.array(candidates),
            "proposed": incoming,
            "renames": JSONValue.array(renameRows),
        ]
        let why: JSONValue = reason(item).map { JSONValue.string($0) } ?? JSONValue.null
        let fields: [String: JSONValue] = [
            "reason": why, "points": item.points ?? JSONValue.array([]), "conflict": JSONValue.object(panel),
        ]
        let content = JSONValue.object(fields)
        return ApprovalCardDerivation(
            producerId: item.sourceFeatureId, cardContractVersion: entry.cardContractVersion ?? 1,
            proposalId: item.proposalId, title: item.summary, mode: ui.verified ? "native" : "read-only", read: nil,
            fields: [], context: nil, changes: nil, noticeKeys: nil, content: content, originalText: nil,
            actions: actions, receiptKeys: [], isVersionFallback: false
        )
    }
}

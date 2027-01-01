import CatCafeKit
import SwiftUI

/// Renders either a version-gated native approval card (F128 / F139 / F221 / F225 / F231), a read-only fallback card
/// for unimplemented/mismatched-version producers, or a non-approval decision item (other pending).
struct TodoDecisionCardView: View {
    @Environment(AppModel.self) private var app
    @Environment(\.leavePanel) private var leavePanel
    let item: OwnerAttentionItem
    let onOpenThread: (String, String?) -> Void
    /// Drawn inside this conversation: no link back to it.
    var conversationInView: String? = nil

    @State private var rejectingHandoff: HandoffRejectionDraft?
    @State private var f221OriginalExpanded: Bool? = nil

    private var todo: TodoStore { app.todo }

    var body: some View {
        let knownHandles = app.mentionCats.flatMap { cat -> [String] in
            var out = ["@\(cat.id)"]
            if !cat.handle.isEmpty { out.append(cat.handle) }
            return out
        }
        if let approval = item.decision?.approval,
           let derivation = todo.deriveCard(for: item, nowMs: app.nowMs, knownHandles: knownHandles) {
            if derivation.isVersionFallback {
                fallbackCard(approval: approval, derivation: derivation)
            } else {
                nativeCard(approval: approval, derivation: derivation)
            }
        } else {
            genericNonApprovalCard
        }
    }

    // MARK: - Read-only Fallback Card (unknown producer or cardContractVersion mismatch)

    private func fallbackCard(approval: ApprovalHubItem, derivation: ApprovalCardDerivation) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            headerRow(
                badge: todo.producerLabel(approval.sourceFeatureId),
                catId: approval.requesterCatId,
                title: derivation.content?["titleKey"]?.stringValue.map { todo.t($0) } ?? derivation.title,
                threadId: OriginalApprovalProducer(rawValue: approval.sourceFeatureId) == nil
                    ? (approval.navigation.threadId ?? item.threadId) : (approval.navigation.approvalCardRef?.threadId ?? item.threadId),
                messageId: approval.navigation.approvalCardRef?.messageId
            )

            // Full lossless original detail text — never truncated or rewritten.
            if let originalText = derivation.originalText, !originalText.isEmpty {
                VStack(alignment: .leading, spacing: 6) {
                    let original = OriginalApprovalProducer(rawValue: approval.sourceFeatureId) != nil
                    if original, let title = originalText["original.title"]?.stringValue, title != derivation.title {
                        Text(verbatim: title).fontWeight(.medium)
                    }
                    if original, let body = originalText["original.bodyMarkdown"]?.stringValue {
                        Text(verbatim: body).font(.body).textSelection(.enabled)
                    }
                    if original, let fields = originalText["original.fields"]?.arrayValue {
                        ForEach(Array(fields.enumerated()), id: \.offset) { _, field in
                            fallbackField(field["label"]?.stringValue ?? "", field["value"] ?? field)
                        }
                    }
                    ForEach(approval.detail.keys.sorted(), id: \.self) { key in
                        if let val = approval.detail[key], !val.isNull { fallbackField(key, val) }
                    }
                }
                .padding(10)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(Palette.surface2, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
            }

            if let openNotice = todo.noticesByItemId[item.id], !openNotice.isEmpty {
                Text(openNotice)
                    .font(.footnote.weight(.medium))
                    .foregroundStyle(Palette.warningText)
                    .fixedSize(horizontal: false, vertical: true)
                    .padding(.horizontal, 10)
                    .padding(.vertical, 7)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(Palette.warningSoft, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
            }

            if let receipt = todo.receiptsByItemId[item.id] {
                receiptPill(receipt.text, isError: receipt.isError, isUnconfirmed: receipt.isUnconfirmed)
            }

            // Mobile-only fallback notice: zero write buttons on unknown/mismatched contracts.
            HStack(spacing: 6) {
                Image(systemName: "desktopcomputer")
                    .font(.footnote.weight(.medium))
                    .foregroundStyle(Palette.muted)
                Text(todo.mobileText("mobile.todo.unsupportedCardNotice"))
                    .font(.footnote.weight(.medium))
                    .foregroundStyle(Palette.muted)
            }
            .padding(.horizontal, 10)
            .padding(.vertical, 7)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Palette.surface2, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
            .accessibilityElement(children: .combine)
            .accessibilityIdentifier("todoFallbackNotice-\(approval.proposalId)")
        }
        .padding(14)
        .background(Palette.canvas, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 14, style: .continuous)
                .strokeBorder(Palette.hairline, lineWidth: 1)
        )
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("todoFallbackCard-\(approval.proposalId)")
    }

    // MARK: - Native Cards (F128 / F139 / F221 / F225 / F231)

    @ViewBuilder
    private func nativeCard(approval: ApprovalHubItem, derivation: ApprovalCardDerivation) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            headerRow(
                badge: todo.producerLabel(approval.sourceFeatureId),
                catId: approval.requesterCatId,
                title: derivation.content?["titleKey"]?.stringValue.map { todo.t($0) } ?? derivation.title,
                threadId: OriginalApprovalProducer(rawValue: approval.sourceFeatureId) == nil
                    ? (approval.navigation.threadId ?? item.threadId) : (approval.navigation.approvalCardRef?.threadId ?? item.threadId),
                messageId: approval.navigation.approvalCardRef?.messageId
            )

            switch derivation.producerId {
            case "F128":
                OpenThreadCardBody(item: item, approval: approval, derivation: derivation)
            case "F139":
                ScheduleCardBody(approval: approval, derivation: derivation)
            case "F221":
                f221Body(approval: approval, derivation: derivation)
            case "F225", "F231":
                OriginalApprovalBody(item: item, card: derivation)
            default:
                // Every other native card is one decided by its way (F342 AC-A2).
                DecisionWayBody(item: item, card: derivation)
            }

            // Once a confirmed result line says it was answered or declined, the origin card's own "handled" / "you
            // declined" says it again; its other endings (connection lost, cancelled, restarted) say why and stay. A
            // result still unconfirmed says nothing yet, so the card keeps its own words.
            let confirmed = todo.receiptsByItemId[item.id].map { !$0.isUnconfirmed } ?? false
            let notices = (derivation.noticeKeys ?? []).filter { key in
                !confirmed || !["mailboxRuntimeCopy.terminal.handled", "mailboxRuntimeCopy.terminal.rejected"].contains(key)
            }
            if !notices.isEmpty {
                VStack(alignment: .leading, spacing: 4) {
                    ForEach(notices, id: \.self) { noticeKey in
                        Text(todo.t(noticeKey))
                            .font(.footnote.weight(.medium))
                            .foregroundStyle(Palette.warningText)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
                .padding(.horizontal, 10)
                .padding(.vertical, 7)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(Palette.warningSoft, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
            }

            if let openNotice = todo.noticesByItemId[item.id], !openNotice.isEmpty {
                Text(openNotice)
                    .font(.footnote.weight(.medium))
                    .foregroundStyle(Palette.warningText)
                    .fixedSize(horizontal: false, vertical: true)
                    .padding(.horizontal, 10)
                    .padding(.vertical, 7)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(Palette.warningSoft, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
            }

            if let receipt = todo.receiptsByItemId[item.id] {
                receiptPill(receipt.text, isError: receipt.isError, isUnconfirmed: receipt.isUnconfirmed)
            } else if !derivation.receiptKeys.isEmpty {
                let text = derivation.receiptKeys.map { todo.t($0) }.joined(separator: " · ")
                receiptPill(text, isError: false, isUnconfirmed: false)
            } else if derivation.mode == "read-only" && derivation.actions.allSatisfy({ !$0.enabled })
                        && !(derivation.onConflict != nil && !(derivation.noticeKeys ?? []).isEmpty) {
                // An origin card that says why it cannot be answered here needs no second line about reading it.
                Text(todo.t("mailboxV2Copy.unconfirmedRead"))
                    .font(.footnote)
                    .foregroundStyle(Palette.warningText)
            }

            if !derivation.actions.isEmpty
                && !todo.decidedItemIds.contains(item.id)
                && todo.receiptsByItemId[item.id]?.isUnconfirmed != true {
                actionBar(derivation.actions, details: Self.decisionDetails(derivation))
            }
        }
        .sheet(item: $rejectingHandoff, onDismiss: { todo.setEditing(item.id, editing: false) }) { presented in
            HandoffFeedbackSheet(draft: presented)
        }
        .padding(14)
        .background(Palette.canvas, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 14, style: .continuous)
                .strokeBorder(Palette.hairline, lineWidth: 1)
        )
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("todoNativeCard-\(approval.sourceFeatureId)-\(approval.proposalId)")
    }

    // MARK: - F221 Taste Body

    private func f221Body(approval: ApprovalHubItem, derivation: ApprovalCardDerivation) -> some View {
        let takeaway = derivation.content?["takeaway"]?.stringValue ?? ""
        let quotes = (derivation.content?["quotes"]?.arrayValue ?? []).compactMap(\.stringValue).filter { !$0.isEmpty }
        let originalOpen = derivation.content?["originalOpen"]?.boolValue ?? false
        let isOriginalExpanded = f221OriginalExpanded ?? originalOpen
        let rawCorrectionReason = derivation.content?["correctionReason"]?.stringValue
        let localizedCorrectionReason: String? = rawCorrectionReason.map { code in
            let key = "domainApprovalCopy.corrections.\(code)"
            return todo.copyStore.hasKey(key) ? todo.t(key) : todo.t("domainApprovalCopy.unknown")
        }
        let patchObj = derivation.content?["patch"]?.objectValue
        let patchRows: [(label: String?, value: String)] = {
            guard let patchObj else { return [] }
            let ordered: [(key: String, labelKey: String?)] = [
                ("takeaway", nil),
                ("scene", "domainApprovalCopy.scene"),
                ("quotes", nil),
                ("tags", "domainApprovalCopy.tags"),
                ("dimension", "domainApprovalCopy.dimension"),
            ]
            var rows: [(String?, String)] = []
            for (key, labelKey) in ordered {
                guard let rawVal = patchObj[key], !rawVal.isNull else { continue }
                let formatted: String
                if case .array(let arr) = rawVal {
                    formatted = arr.compactMap(\.stringValue).filter { !$0.isEmpty }.joined(separator: "\n\n")
                } else if key == "dimension", let dim = rawVal.stringValue {
                    let dimKey = "domainApprovalCopy.dimensions.\(dim)"
                    formatted = todo.copyStore.hasKey(dimKey) ? todo.t(dimKey) : dim
                } else {
                    formatted = rawVal.stringValue ?? rawVal.compactText
                }
                guard !formatted.isEmpty else { continue }
                let label = labelKey.flatMap { todo.copyStore.hasKey($0) ? todo.t($0) : nil }
                rows.append((label, formatted))
            }
            return rows
        }()
        let hasOriginalSection = !quotes.isEmpty || localizedCorrectionReason != nil || !patchRows.isEmpty
        let writeFailureText: String? = {
            guard !todo.decidedItemIds.contains(item.id),
                  let key = ApprovalCardContract.tasteWriteFailureCopyKey(for: approval),
                  todo.copyStore.hasKey(key)
            else { return nil }
            let text = todo.t(key)
            return text.isEmpty ? nil : text
        }()

        return VStack(alignment: .leading, spacing: 8) {
            if !takeaway.isEmpty {
                Text(takeaway)
                    .font(.body.weight(.medium))
                    .foregroundStyle(Palette.ink)
                    .fixedSize(horizontal: false, vertical: true)
            }

            VStack(alignment: .leading, spacing: 5) {
                ForEach(Array(derivation.fields.enumerated()), id: \.offset) { _, field in
                    let label = todo.t(field.copyKey)
                    let val: String = {
                        if field.kind == "copy", let copyKey = field.value.stringValue {
                            return todo.t(copyKey)
                        }
                        return field.value.stringValue ?? ""
                    }()
                    if !val.isEmpty {
                        RowOrColumn(alignment: .firstTextBaseline, spacing: 8) {
                            Text(label)
                                .font(.footnote.weight(.medium))
                                .foregroundStyle(Palette.faint)
                                .frame(minWidth: 52, alignment: .leading)
                            Text(val)
                                .font(.subheadline)
                                .foregroundStyle(Palette.ink)
                                .fixedSize(horizontal: false, vertical: true)
                        }
                    }
                }
            }
            .padding(10)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Palette.surface2, in: RoundedRectangle(cornerRadius: 10, style: .continuous))

            // Collapsible original quote + localized correction reason + patch (respects `originalOpen` for sensitive privacy).
            if hasOriginalSection {
                VStack(alignment: .leading, spacing: 6) {
                    Button {
                        withAnimation(.easeOut(duration: 0.16)) {
                            f221OriginalExpanded = !isOriginalExpanded
                        }
                    } label: {
                        HStack(spacing: 6) {
                            Image(systemName: isOriginalExpanded ? "chevron.down" : "chevron.right")
                                .font(.footnote.weight(.semibold)).imageScale(.small)
                                .foregroundStyle(Palette.faint)
                            Text(todo.t("domainApprovalCopy.original"))
                                .font(.footnote.weight(.semibold))
                                .foregroundStyle(Palette.ink)
                            Spacer()
                        }
                    }
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("todoF221OriginalToggle-\(approval.proposalId)")

                    if isOriginalExpanded {
                        VStack(alignment: .leading, spacing: 6) {
                            if !quotes.isEmpty {
                                VStack(alignment: .leading, spacing: 4) {
                                    ForEach(Array(quotes.enumerated()), id: \.offset) { _, q in
                                        Text("“\(q)”")
                                            .font(.subheadline)
                                            .foregroundStyle(Palette.body)
                                            .fixedSize(horizontal: false, vertical: true)
                                            .padding(.leading, 8)
                                            .overlay(alignment: .leading) {
                                                Rectangle().fill(Palette.primary.opacity(0.45)).frame(width: 2)
                                            }
                                    }
                                }
                            }

                            if let reasonText = localizedCorrectionReason, !reasonText.isEmpty {
                                Text(reasonText)
                                    .font(.footnote.weight(.medium))
                                    .foregroundStyle(Palette.warningText)
                                    .fixedSize(horizontal: false, vertical: true)
                            }

                            if !patchRows.isEmpty {
                                VStack(alignment: .leading, spacing: 4) {
                                    ForEach(Array(patchRows.enumerated()), id: \.offset) { _, row in
                                        VStack(alignment: .leading, spacing: 2) {
                                            if let label = row.label {
                                                Text(label)
                                                    .font(.footnote.weight(.medium))
                                                    .foregroundStyle(Palette.faint)
                                            }
                                            Text(row.value)
                                                .font(.subheadline)
                                                .foregroundStyle(Palette.ink)
                                                .fixedSize(horizontal: false, vertical: true)
                                        }
                                    }
                                }
                                .padding(.top, 2)
                            }
                        }
                        .padding(.top, 2)
                    }
                }
                .padding(10)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(Palette.surface1, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                .overlay(
                    RoundedRectangle(cornerRadius: 10, style: .continuous)
                        .strokeBorder(Palette.hairline, lineWidth: 1)
                )
            }

            if let writeFailureText {
                Text(writeFailureText)
                    .font(.footnote)
                    .foregroundStyle(Palette.criticalText)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("todoF221WriteFailure-\(approval.proposalId)")
            }
        }
    }

    // MARK: - Generic Non-Approval Decision Card (`other` / review / runtime / collective)

    private var genericNonApprovalCard: some View {
        let decision = item.decision
        let kindKey = decision?.decisionKindKey ?? "other"
        let badge = todo.t("mailboxV2Copy.nonApprovalKinds.\(kindKey)")
        // Use the full untruncated `decision.summary` (host clips `item.ask` to 80 chars).
        let fullSummary = decision?.fullSummary ?? item.ask ?? item.threadTitle ?? badge
        let work = decision?.workDetail
        let recommendation: String? = {
            if let sysKey = work?.systemRecommendationKey, todo.copyStore.hasKey(sysKey) {
                return todo.t(sysKey)
            }
            return work?.recommendation
        }()
        let runtimePrompt: String? = {
            let src = decision?.runtimeInteraction ?? decision?.choiceRequest
            return src?["prompt"]?.stringValue
                ?? src?["question"]?.stringValue
                ?? src?["description"]?.stringValue
        }()
        let projectAttentionTitle = decision?.collectiveProjectAttention?["projectTitle"]?.stringValue
        let accountabilityProject = decision?.collectiveAccountabilityRequest?["projectTitle"]?.stringValue
        let accountabilityRequester = decision?.collectiveAccountabilityRequest?["requestedByDisplayName"]?.stringValue

        return VStack(alignment: .leading, spacing: 8) {
            headerRow(
                badge: badge,
                catId: item.catId ?? work?.ownerCatId,
                title: fullSummary,
                threadId: item.threadId,
                messageId: nil
            )

            if let projectAttentionTitle, !projectAttentionTitle.isEmpty {
                detailLine(label: todo.t("mailboxEntryCopy.accountabilityProject"), value: projectAttentionTitle)
            }
            if let accountabilityProject, !accountabilityProject.isEmpty {
                VStack(alignment: .leading, spacing: 4) {
                    detailLine(label: todo.t("mailboxEntryCopy.accountabilityProject"), value: accountabilityProject)
                    if let accountabilityRequester, !accountabilityRequester.isEmpty {
                        detailLine(label: todo.t("mailboxEntryCopy.accountabilityRequester"), value: accountabilityRequester)
                    }
                    Text(todo.t("mailboxEntryCopy.accountabilityHint"))
                        .font(.footnote)
                        .foregroundStyle(Palette.muted)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
            if let runtimePrompt, !runtimePrompt.isEmpty, runtimePrompt != fullSummary {
                MarkdownView(text: runtimePrompt)
                    .padding(10)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(Palette.surface2, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
            }
            if let work, !work.isEmpty {
                VStack(alignment: .leading, spacing: 5) {
                    if let title = work.workTitle, title != fullSummary {
                        Text(title)
                            .font(.footnote.weight(.semibold))
                            .foregroundStyle(Palette.ink)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                    if let recommendation, !recommendation.isEmpty {
                        detailLine(label: todo.t("mailboxEntryCopy.suggestion"), value: recommendation)
                    }
                    if let goal = work.goal, !goal.isEmpty {
                        detailLine(label: todo.t("mailboxEntryCopy.goal"), value: goal)
                    }
                    if work.hasPreparedWork {
                        detailLine(label: todo.t("mailboxEntryCopy.artwork"), value: todo.t("mailboxEntryCopy.artwork"))
                    }
                }
                .padding(10)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(Palette.surface2, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
            }

            HStack(spacing: 6) {
                Image(systemName: "desktopcomputer")
                    .font(.footnote)
                    .foregroundStyle(Palette.muted)
                Text(todo.mobileText("mobile.todo.unsupportedCardNotice"))
                    .font(.footnote)
                    .foregroundStyle(Palette.muted)
            }
            .padding(.horizontal, 10)
            .padding(.vertical, 6)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Palette.surface2, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
        }
        .padding(14)
        .background(Palette.canvas, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 14, style: .continuous)
                .strokeBorder(Palette.hairline, lineWidth: 1)
        )
    }

    private func detailLine(label: String, value: String) -> some View {
        RowOrColumn(alignment: .firstTextBaseline, spacing: 6) {
            Text("\(label)：")
                .font(.footnote.weight(.medium))
                .foregroundStyle(Palette.faint)
            Text(value)
                .font(.subheadline)
                .foregroundStyle(Palette.body)
                .fixedSize(horizontal: false, vertical: true)
        }
    }

    // MARK: - Shared Chrome

    private func headerRow(badge: String, catId: String?, title: String, threadId: String?, messageId: String?) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 6) {
                Text(badge)
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(Palette.primary)
                    .padding(.horizontal, 7)
                    .padding(.vertical, 2)
                    .background(Palette.primarySoft, in: Capsule())

                if let catId, !catId.isEmpty {
                    CatAvatarOrBlank(cat: app.approvalCat(catId), size: 20)
                    Text(todo.catDisplayName(catId, fallbackCats: app.mentionCats))
                        .font(.footnote.weight(.medium))
                        .foregroundStyle(Palette.catNameColor(catId))
                }

                Spacer(minLength: 4)

                if let threadId, !threadId.isEmpty, threadId != conversationInView {
                    Button {
                        onOpenThread(threadId, messageId)
                    } label: {
                        Text(todo.t("mailboxV2Copy.openShort"))
                            .font(.footnote.weight(.medium))
                            .foregroundStyle(Palette.muted)
                    }
                    .buttonStyle(.plain)
                }
            }

            Text(title)
                .font(.body.weight(.semibold))
                .foregroundStyle(Palette.ink)
                .fixedSize(horizontal: false, vertical: true)
        }
    }

    /// What each of an origin card's decisions grants, by its action id (F342 AC-A2), shown under its button.
    private static func decisionDetails(_ derivation: ApprovalCardDerivation) -> [String: String] {
        var details: [String: String] = [:]
        for decision in derivation.content?["decisions"]?.arrayValue ?? [] {
            if let id = decision["id"]?.stringValue, let text = decision["description"]?.stringValue, !text.isEmpty {
                details["decision:" + id] = text
            }
        }
        return details
    }

    /// Side by side; an origin card's own decisions or a clash's resolutions (F342 AC-A2) one under another at full
    /// width so every label reads whole, each with what it grants beneath it.
    @ViewBuilder
    private func actionBar(_ actions: [ApprovalContractAction], details: [String: String] = [:]) -> some View {
        if actions.contains(where: { $0.label != nil || $0.id.hasPrefix("resolve:") }) {
            VStack(alignment: .leading, spacing: 8) {
                ForEach(actions) { action in
                    VStack(alignment: .leading, spacing: 4) {
                        actionButton(action)
                        if let detail = details[action.id] {
                            Text(verbatim: detail)
                                .font(.footnote)
                                .foregroundStyle(Palette.muted)
                                .fixedSize(horizontal: false, vertical: true)
                        }
                    }
                }
            }
        } else {
            HStack(spacing: 8) {
                ForEach(actions) { action in actionButton(action) }
            }
        }
    }

    private func actionButton(_ action: ApprovalContractAction) -> some View {
        // An origin card's decision looks like its outcome: accepting is the primary look, declining warns, stopping is
        // quiet. Nothing is chosen ahead.
        let isPrimary = action.outcome.map { $0 == "accept" } ?? (action.id == "approve" || action.id == "request-revision")
        let declines = action.outcome == "decline"
        return Button {
            if item.decision?.approval?.sourceFeatureId == "F225" && action.id == "reject" {
                guard let draft = todo.handoffRejection(for: item) else { return }
                leavePanel {
                    todo.setEditing(item.id, editing: true)
                    rejectingHandoff = draft
                }
            } else {
                Task { await todo.executeCardAction(action, for: item, client: app.client) }
            }
        } label: {
            Text(verbatim: action.label ?? todo.t(action.copyKey))
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(isPrimary ? Color.white : declines ? Palette.critical : Palette.ink)
                .multilineTextAlignment(.center)
                .padding(.horizontal, 14)
                .padding(.vertical, 8)
                .frame(maxWidth: .infinity)
                .background(
                    isPrimary ? Palette.primary : Palette.surface2,
                    in: RoundedRectangle(cornerRadius: 10, style: .continuous)
                )
                .overlay(
                    RoundedRectangle(cornerRadius: 10, style: .continuous)
                        .strokeBorder(declines ? Palette.critical : Color.clear, lineWidth: 1)
                )
                .opacity(action.enabled ? 1 : 0.45)
        }
        .buttonStyle(.plain)
        .disabled(!action.enabled)
        .accessibilityIdentifier("todoAction-\(item.decision?.approval?.proposalId ?? item.id)-\(action.id)")
    }

    private func receiptPill(_ text: String, isError: Bool, isUnconfirmed: Bool) -> some View {
        HStack(spacing: 6) {
            Image(systemName: isError ? "exclamationmark.triangle.fill" : "checkmark.circle.fill")
                .font(.footnote)
                .foregroundStyle(isError ? Palette.critical : Palette.success)
            Text(text)
                .font(.footnote.weight(.medium))
                .foregroundStyle(isError ? Palette.criticalText : Palette.successText)
                .fixedSize(horizontal: false, vertical: true)
            if isUnconfirmed {
                Spacer(minLength: 4)
                Button {
                    Task { await todo.rereadItem(item.id, client: app.client) }
                } label: {
                    Text(todo.t("mailboxV2Copy.reread"))
                        .font(.footnote.weight(.semibold))
                        .foregroundStyle(Palette.primary)
                        .opacity(todo.rereadingItemIds.contains(item.id) ? 0.45 : 1)
                }
                .buttonStyle(.plain)
                .disabled(todo.rereadingItemIds.contains(item.id))
                .accessibilityIdentifier("todoReread-\(item.id)")
            }
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 6)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(isError ? Palette.criticalSoft : Palette.surface2, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
    }

    @ViewBuilder private func fallbackField(_ label: String, _ value: JSONValue) -> some View {
        let text = formatFallbackValue(value)
        if !text.isEmpty {
            VStack(alignment: .leading, spacing: 2) {
                if !label.isEmpty {
                    Text(verbatim: label)
                        .font(.footnote.weight(.semibold))
                        .foregroundStyle(Palette.faint)
                }
                MarkdownView(text: text, size: .beside)
            }
        }
    }

    private func formatFallbackValue(_ value: JSONValue) -> String {
        switch value {
        case .string(let s): return s
        case .bool(let b): return b ? "true" : "false"
        case .number: return ShellCopyEvaluator.jsString(value)
        case .array(let arr):
            return arr.map { formatFallbackValue($0) }.filter { !$0.isEmpty }.joined(separator: "\n")
        case .object:
            return value.canonicalJSONString()
        case .null:
            return ""
        }
    }
}

/// Grouped round card matching desktop `MailboxV2RoundCard`:
/// 2+ cards sharing `approval.round.key` render in one grouped card with per-card expansion,
/// revision diff badges, `Approve all` / `Approve the other N`, and `Tell X what to change on these N…`.
struct TodoRoundCardView: View {
    @Environment(AppModel.self) private var app
    @Environment(\.dynamicTypeSize) private var typeSize
    let roundKey: String
    let items: [OwnerAttentionItem]
    let onOpenThread: (String, String?) -> Void

    var focusId: String? = nil
    @State private var expandedCardIds: Set<String> = []

    private var todo: TodoStore { app.todo }

    @ViewBuilder private func marks(isNew: Bool, isWaiting: Bool) -> some View {
        if isNew {
            Text(todo.t("mailboxV2RoundCopy.newVersion"))
                .font(.footnote.weight(.semibold))
                .foregroundStyle(Palette.infoText)
                .padding(.horizontal, 6)
                .padding(.vertical, 2)
                .background(Palette.infoSoft, in: Capsule())
        }
        if isWaiting {
            Text(todo.t("mailboxV2RoundCopy.waitingNew"))
                .font(.footnote.weight(.medium))
                .foregroundStyle(Palette.warningText)
                .padding(.horizontal, 6)
                .padding(.vertical, 2)
                .background(Palette.warningSoft, in: Capsule())
        }
    }

    var body: some View {
        let plan = todo.deriveRound(for: items, roundKey: roundKey, nowMs: app.nowMs)
        let firstCatId = items.first?.decision?.approval?.requesterCatId ?? items.first?.catId
        let catName = todo.catDisplayName(firstCatId, fallbackCats: app.mentionCats)
        let hasVerifiedActionable = plan.approve != nil || plan.revision != nil || !plan.waitingIds.isEmpty
        let canNativeRound = ApprovalCardVersionGate.canRenderNatively(producerId: plan.producerId, manifest: todo.manifest) && hasVerifiedActionable

        let titleKey: String = {
            if plan.producerId == "F128" { return "mailboxV2RoundCopy.titleThreads" }
            if plan.producerId == "F139" { return "mailboxV2RoundCopy.titleSchedules" }
            return "mailboxV2RoundCopy.titleCards"
        }()
        let roundTitle = todo.t(titleKey, args: [.string(catName), .int(items.count)])

        VStack(alignment: .leading, spacing: 10) {
            RowOrColumn {
                Text(roundTitle)
                    .font(.body.weight(.semibold))
                    .foregroundStyle(Palette.ink)
                    .frame(maxWidth: .infinity, alignment: .leading)
                if let threadTitle = items.first?.threadTitle, !threadTitle.isEmpty {
                    Text(threadTitle)
                        .font(.footnote)
                        .foregroundStyle(Palette.faint)
                        .lines(1)
                }
            }

            // Per-card rows in round order, with expandable full native card + revision diff tags.
            VStack(alignment: .leading, spacing: 8) {
                ForEach(items) { item in
                    let approval = item.decision?.approval
                    let isExpanded = expandedCardIds.contains(item.id)
                    let isNew = approval?.round?.replaced != nil
                    let isWaiting = plan.waitingIds.contains(item.id)
                    let changes = plan.changesByItemId.first(where: { $0.id == item.id })?.changes ?? []

                    VStack(alignment: .leading, spacing: 6) {
                        Button {
                            withAnimation(.easeOut(duration: 0.16)) {
                                if isExpanded { expandedCardIds.remove(item.id) }
                                else { expandedCardIds.insert(item.id) }
                            }
                        } label: {
                            let large = typeSize.isAccessibilitySize
                            HStack(alignment: large ? .firstTextBaseline : .center, spacing: 8) {
                                Image(systemName: isExpanded ? "chevron.down" : "chevron.right")
                                    .font(.footnote.weight(.semibold)).imageScale(.small)
                                    .foregroundStyle(Palette.faint)
                                VStack(alignment: .leading, spacing: 3) {
                                    Text(approval?.summary ?? item.ask ?? item.id)
                                        .font(.subheadline.weight(.medium))
                                        .foregroundStyle(Palette.ink)
                                        .lines(2)
                                        .multilineTextAlignment(.leading)
                                    if large { marks(isNew: isNew, isWaiting: isWaiting) } // beside it they split its words
                                }
                                Spacer(minLength: 4)
                                if !large { marks(isNew: isNew, isWaiting: isWaiting) }
                            }
                        }
                        .buttonStyle(.plain)

                        // Folded, a card still says who does it and how hard; open, the card itself does.
                        if !isExpanded {
                            let who = todo.approvalWho(item)
                            if !who.isEmpty {
                                ApprovalWhoLine(who: who)
                                    .padding(.leading, 19)
                                    .accessibilityElement(children: .combine)
                                    .accessibilityIdentifier("todoRoundWho-\(item.id)")
                            }
                        }

                        if !changes.isEmpty {
                            let summary = formatRoundChanges(changes)
                            if !summary.isEmpty {
                                Text("\(todo.t("mailboxV2RoundCopy.changed"))\(summary)")
                                    .font(.footnote)
                                    .foregroundStyle(Palette.infoText)
                                    .padding(.leading, 19)
                            }
                        }

                        if isExpanded {
                            TodoDecisionCardView(item: item, onOpenThread: onOpenThread)
                        }
                    }
                    .padding(10)
                    .background(Palette.surface1, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                    .id(item.id)
                    .onChange(of: focusId, initial: true) { _, target in
                        if target == item.id { expandedCardIds.insert(item.id) }
                    }
                }
            }

            // Round footer: Approve all / Approve the other N + Tell X what to change on these N…
            if canNativeRound {
                VStack(alignment: .leading, spacing: 8) {
                    if plan.askPhase == "sent-unlisted" {
                        Text(todo.t("mailboxV2RoundCopy.waitingNew"))
                            .font(.footnote.weight(.medium))
                            .foregroundStyle(Palette.warningText)
                            .padding(.horizontal, 10)
                            .padding(.vertical, 6)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .background(Palette.warningSoft, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
                    }

                    if let revision = plan.revision {
                        let placeholder = todo.t(revision.copyKey, args: [.string(catName), .int(revision.count)])
                        let binding = Binding<String>(
                            get: { todo.roundInstructions[roundKey] ?? "" },
                            set: { next in
                                guard !revision.inputDisabled else { return }
                                todo.roundInstructions[roundKey] = next
                            }
                        )
                        VStack(alignment: .leading, spacing: 8) {
                            TextField(placeholder, text: binding, axis: .vertical)
                                .font(.body)
                                .lineLimit(1...3)
                                .disabled(revision.inputDisabled)
                                .padding(.horizontal, 10)
                                .padding(.vertical, 8)
                                .background(Palette.surface1, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                                .overlay(
                                    RoundedRectangle(cornerRadius: 10, style: .continuous)
                                        .strokeBorder(Palette.hairline, lineWidth: 1)
                                )
                                .accessibilityIdentifier("todoRoundRevisionInput-\(roundKey)")

                            if revision.clear != nil || revision.send != nil {
                                HStack(spacing: 8) {
                                    if let clear = revision.clear {
                                        Button {
                                            todo.roundInstructions[roundKey] = ""
                                        } label: {
                                            Text(todo.t(clear.copyKey))
                                                .font(.footnote.weight(.medium))
                                                .foregroundStyle(Palette.body)
                                                .padding(.horizontal, 12)
                                                .padding(.vertical, 7)
                                                .background(Palette.surface2, in: RoundedRectangle(cornerRadius: 9, style: .continuous))
                                                .opacity(clear.enabled ? 1 : 0.45)
                                        }
                                        .buttonStyle(.plain)
                                        .disabled(!clear.enabled)
                                        .accessibilityIdentifier("todoRoundRevisionClear-\(roundKey)")
                                    }
                                    Spacer()
                                    if let send = revision.send {
                                        Button {
                                            Task { await todo.executeRoundRevision(roundKey: roundKey, items: items, client: app.client) }
                                        } label: {
                                            Text(todo.t(send.copyKey, args: [.string(catName)]))
                                                .font(.footnote.weight(.semibold))
                                                .foregroundStyle(Color.white)
                                                .padding(.horizontal, 14)
                                                .padding(.vertical, 7)
                                                .background(Palette.primary, in: RoundedRectangle(cornerRadius: 9, style: .continuous))
                                                .opacity(send.enabled ? 1 : 0.45)
                                        }
                                        .buttonStyle(.plain)
                                        .disabled(!send.enabled || revision.request == nil)
                                        .accessibilityIdentifier("todoRoundRevisionSend-\(roundKey)")
                                    }
                                }
                            }
                        }
                    }

                    if let approve = plan.approve {
                        let label = todo.t(approve.copyKey, args: approve.parameters.map { .int($0) })
                        Button {
                            Task { await todo.executeRoundApprove(roundKey: roundKey, items: items, client: app.client) }
                        } label: {
                            Text(label)
                                .font(.subheadline.weight(.semibold))
                                .foregroundStyle(Color.white)
                                .padding(.vertical, 10)
                                .frame(maxWidth: .infinity)
                                .background(Palette.primary, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                                .opacity(approve.enabled ? 1 : 0.5)
                        }
                        .buttonStyle(.plain)
                        .disabled(!approve.enabled)
                        .accessibilityIdentifier("todoRoundApproveAll-\(roundKey)")
                    }
                }
            } else {
                HStack(spacing: 6) {
                    Image(systemName: "desktopcomputer")
                        .font(.footnote)
                        .foregroundStyle(Palette.muted)
                    Text(todo.mobileText("mobile.todo.unsupportedCardNotice"))
                        .font(.footnote)
                        .foregroundStyle(Palette.muted)
                }
                .padding(.horizontal, 10)
                .padding(.vertical, 7)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(Palette.surface2, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
            }
        }
        .padding(14)
        .background(Palette.canvas, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 14, style: .continuous)
                .strokeBorder(Palette.hairlineStrong, lineWidth: 1)
        )
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("todoRoundCard-\(roundKey)")
    }

    private func formatRoundChanges(_ changes: [JSONValue]) -> String {
        var parts: [String] = []
        for change in changes {
            let field = change["field"]?.stringValue ?? ""
            switch field {
            case "preferredCats":
                let added = (change["added"]?.arrayValue ?? []).compactMap(\.stringValue).map { todo.catDisplayName($0, fallbackCats: app.mentionCats) }
                if !added.isEmpty {
                    parts.append(todo.t("mailboxV2RoundCopy.changeCats") + added.listed)
                } else {
                    parts.append(todo.t("mailboxV2RoundCopy.changeCats"))
                }
            case "memberEfforts":
                let cat = todo.catDisplayName(change["catId"]?.stringValue, fallbackCats: app.mentionCats)
                let after = change["after"]?.stringValue ?? ""
                parts.append("\(cat) → \(after)")
            case "title":
                parts.append(todo.t("mailboxV2RoundCopy.changeTitle"))
            case "projectPath":
                parts.append(todo.t("mailboxV2RoundCopy.changeProject") + (change["after"]?.stringValue ?? ""))
            case "suggestedGroupId":
                parts.append(todo.t("mailboxV2RoundCopy.changeGroup"))
            case "reportingMode":
                parts.append(todo.t("mailboxV2RoundCopy.changeReporting") + (change["after"]?.stringValue ?? ""))
            case "initialMessage":
                parts.append(todo.t("mailboxV2RoundCopy.changeMessage"))
            default:
                break
            }
        }
        return parts.joined(separator: " · ")
    }
}

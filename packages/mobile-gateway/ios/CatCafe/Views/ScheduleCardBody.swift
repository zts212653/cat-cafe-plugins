import CatCafeKit
import SwiftUI

/// An F139 card between its title and its buttons, as the desktop's `ScheduleApprovalContent` sets it: who will run it and
/// how hard, when and where, what an update changes, and the task's own words with every setting folded under them.
struct ScheduleCardBody: View {
    @Environment(AppModel.self) private var app
    let approval: ApprovalHubItem
    let derivation: ApprovalCardDerivation
    /// Nil until he folds or opens it: a time rule of its own is only told in there, so it starts open then.
    @State private var opened: Bool?

    private var todo: TodoStore { app.todo }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            if let run = todo.scheduleRuns.byProposal[approval.proposalId] {
                ApprovalWhoRow(catId: run.runner.catId, note: run.runner.isDefault ? todo.t("scheduleApprovalCopy.runnerDefault").trimmingCharacters(in: .whitespaces) : nil) {
                    if let effort = run.effort { ApprovalEffortWords(catId: run.runner.catId, effort: effort) }
                }
                .accessibilityElement(children: .combine)
                .accessibilityIdentifier("todoF139Runner-\(approval.proposalId)")
            }
            if derivation.receiptKeys.isEmpty, todo.copyStore.hasKey(reasonKey) {
                Text(todo.t(reasonKey))
                    .font(.system(size: 13))
                    .foregroundStyle(Palette.body)
                    .fixedSize(horizontal: false, vertical: true)
            }
            VStack(alignment: .leading, spacing: 5) {
                ForEach(Array(derivation.fields.enumerated()), id: \.offset) { _, field in
                    if field.copyKey != "scheduleApprovalCopy.details" { row(field) }
                }
            }
            .padding(10)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Palette.surface2, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
            if let changes = derivation.changes, !changes.isEmpty { changed(changes) }
            if hasDetails {
                ApprovalFoldRow(words: todo.t("scheduleApprovalCopy.details"), open: open, identifier: "todoF139DetailsToggle-\(approval.proposalId)") {
                    withAnimation(.easeOut(duration: 0.16)) { opened = !open }
                }
                if open { details }
            }
        }
    }

    // MARK: Before and after

    /// 「每次最多 5 → 10」: what an update changes, one line each.
    private func changed(_ changes: [JSONValue]) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            ForEach(Array(changes.enumerated()), id: \.offset) { _, change in
                let name = change["name"]?.stringValue ?? ""
                let before = parameter(name, change["before"]), after = parameter(name, change["after"])
                (Text(verbatim: name).foregroundColor(Palette.muted)
                    + Text(verbatim: "  ")
                    + Text(verbatim: before.isEmpty ? "—" : before).strikethrough(!before.isEmpty).foregroundColor(Palette.muted)
                    + Text(verbatim: " → ").foregroundColor(Palette.muted)
                    + Text(verbatim: after.isEmpty ? "—" : after).foregroundColor(Palette.ink).fontWeight(.semibold))
                    .font(.system(size: 13))
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityLabel(Text(verbatim: "\(name), \(todo.t("scheduleApprovalCopy.before")): \(before), \(todo.t("scheduleApprovalCopy.after")): \(after)"))
            }
        }
        .padding(10)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Palette.surface1, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("todoF139Changes-\(approval.proposalId)")
    }

    // MARK: The task's own words

    private var detail: JSONValue? { derivation.fields.first { $0.copyKey == "scheduleApprovalCopy.details" }?.value }
    private var words: String { detail?["description"]?.stringValue ?? "" }
    private var params: [String: JSONValue] { detail?["params"]?.objectValue ?? [:] }
    private var trigger: JSONValue? { detail?["trigger"].flatMap { $0.isNull ? nil : $0 } }
    private var hasDetails: Bool { !words.isEmpty || trigger != nil || !params.isEmpty }
    private var open: Bool {
        opened ?? (derivation.fields.first { $0.copyKey == "scheduleApprovalCopy.time" }?.value["kind"]?.stringValue == "custom-cron")
    }

    private var details: some View {
        VStack(alignment: .leading, spacing: 6) {
            if !words.isEmpty {
                Text(words)
                    .font(.system(size: 13))
                    .foregroundStyle(Palette.body)
                    .fixedSize(horizontal: false, vertical: true)
            }
            if let trigger, trigger["type"]?.stringValue == "cron" {
                let zone = trigger["timezone"]?.stringValue ?? todo.t("scheduleApprovalCopy.localTimezone")
                HStack(alignment: .firstTextBaseline, spacing: 6) {
                    Text("\(todo.t("scheduleApprovalCopy.cron"))：")
                        .font(.system(size: 12, weight: .medium))
                        .foregroundStyle(Palette.faint)
                    Text("\(trigger["expression"]?.stringValue ?? "") · \(zone)")
                        .font(.system(size: 12.5, design: .monospaced))
                        .foregroundStyle(Palette.ink)
                        .fixedSize(horizontal: false, vertical: true)
                }
                .accessibilityElement(children: .combine)
                .accessibilityIdentifier("todoF139CronLine-\(approval.proposalId)")
            }
            ForEach(params.keys.sorted(), id: \.self) { name in
                let words = parameter(name, params[name])
                VStack(alignment: .leading, spacing: 2) {
                    Text(verbatim: name)
                        .font(.system(size: 11.5, weight: .medium))
                        .foregroundStyle(Palette.faint)
                    Text(verbatim: words.isEmpty ? "—" : words)
                        .font(.system(size: 13))
                        .foregroundStyle(Palette.ink)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
        }
        .padding(10)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Palette.surface1, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
    }

    // MARK: Fields

    private var reasonKey: String {
        let kind = approval.detail["mutationKind"]?.stringValue
            ?? derivation.fields.first?.copyKey.split(separator: ".").last.map(String.init) ?? "create"
        return "scheduleApprovalCopy.\(kind)Reason"
    }

    private func row(_ field: ApprovalContractField) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            Text(todo.t(field.copyKey))
                .font(.system(size: 12, weight: .medium))
                .foregroundStyle(Palette.faint)
                .frame(minWidth: 58, alignment: .leading)
            Text(value(field))
                .font(.system(size: 13))
                .foregroundStyle(Palette.ink)
                .fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: 0)
        }
    }

    private func value(_ field: ApprovalContractField) -> String {
        let words: String = switch field.copyKey {
        case "scheduleApprovalCopy.time": time(field.value)
        case "scheduleApprovalCopy.destination": destination(field.value.stringValue ?? "")
        case "scheduleApprovalCopy.template":
            todo.scheduleRuns.templateLabel(field.value.stringValue) ?? todo.t("scheduleApprovalCopy.unavailableTemplate")
        case "scheduleApprovalCopy.state":
            todo.t(field.value.boolValue == true ? "scheduleApprovalCopy.enabled" : "scheduleApprovalCopy.paused")
        default: field.value.compactText
        }
        return words.isEmpty ? "—" : words
    }

    private func destination(_ id: String) -> String {
        guard !id.isEmpty else { return todo.t("scheduleApprovalCopy.noDestination") }
        return app.knownConversation(id)?.title ?? id
    }

    private func parameter(_ name: String, _ value: JSONValue?) -> String {
        guard let value, !value.isNull else { return "" }
        guard case .string(let text) = value else { return value.compactText }
        let lower = name.lowercased()
        if lower.contains("thread"), let title = app.knownConversation(text)?.title, !title.isEmpty { return title }
        return lower.hasSuffix("catid") ? todo.catDisplayName(text, fallbackCats: app.mentionCats) : text
    }

    private func time(_ model: JSONValue) -> String {
        func t(_ key: String) -> String { todo.t("scheduleApprovalCopy.\(key)") }
        let count = ShellCopyEvaluator.jsString(model["duration"]?["count"])
        let unit = t(model["duration"]?["unitKey"]?.stringValue ?? "minutes")
        switch model["kind"]?.stringValue {
        case "relative": return "\(t("afterApproval")) \(count) \(unit) \(t("later"))"
        case "interval": return "\(t("every")) \(count) \(unit)"
        case "once": return model["fireAt"]?.int64Value.map { "\(t("at")) \(TimeText.short($0))" } ?? t("at")
        case "cron":
            let day = model["day"]?.stringValue ?? "*"
            let when = day == "*" ? t("daily") : "\(t("weekday")) \(t("weekdays.\(day)"))"
            return "\(when) \(model["clock"]?.stringValue ?? "") · \(model["timezone"]?.stringValue ?? t("localTimezone"))"
        default: return t("customCron")
        }
    }
}

extension JSONValue {
    /// A setting's value on one line, nothing left out.
    var compactText: String {
        switch self {
        case .string(let text): text
        case .bool(let on): on ? "true" : "false"
        case .number: ShellCopyEvaluator.jsString(self)
        case .array(let values): values.map(\.compactText).joined(separator: ", ")
        case .object: canonicalJSONString()
        case .null: ""
        }
    }
}

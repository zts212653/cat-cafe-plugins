import CatCafeKit
import SwiftUI

// The helpers a cat sent off (PROTOCOL.md `subagents`): one line at the end of its reply, the same for every cat,
// folded or not; the list opens over the conversation, never inside it, and a helper opens to its report.

/// The reply whose helpers are open, and the cat that sent them.
struct SubagentsTarget: Identifiable, Hashable {
    let messageId: String
    let cat: CatRef
    var id: String { messageId }
}

private extension AppModel {
    func subagentCopy(_ key: String, _ args: JSONValue...) -> String {
        todo.t("subexecutionCopy." + key, args: args)
    }

    func words(_ part: ReplySubagents.SummaryPart) -> String {
        switch part {
        case .total(let n): subagentCopy("total", .int(n))
        case .allFinished: subagentCopy("allFinished")
        case .running(let n): subagentCopy("runningCount", .int(n))
        case .failed(let n): subagentCopy("failedCount", .int(n))
        case .interrupted(let n): subagentCopy("interruptedCount", .int(n))
        }
    }

    /// What a running helper is on, in the words the desktop uses: 「正在搜索 · 9 次工具调用」.
    func activity(_ helper: ReplySubagents.Helper) -> String? {
        let doing: String? = helper.action.map { action in
            switch action.kind {
            case "run": return todo.t("replyLayersCopy.status.run")
            case "edit": return todo.t("replyLayersCopy.status.edit")
            case "read": return todo.t("replyLayersCopy.status.read")
            case "search": return todo.t("replyLayersCopy.status.search")
            case "web": return todo.t("replyLayersCopy.status.web")
            case "memory": return todo.t("replyLayersCopy.status.memory")
            case "subagents": return todo.t("replyLayersCopy.status.subagents")
            default:
                return action.tool.isEmpty
                    ? todo.t("replyLayersCopy.status.compact.other")
                    : todo.t("replyLayersCopy.status.calling", args: [.string(action.tool)])
            }
        }
        let calls = helper.toolUses.map { subagentCopy("toolCalls", .int($0)) }
        let parts = [doing, calls].compactMap { $0 }
        return parts.isEmpty ? nil : parts.joined(separator: " · ")
    }
}

/// 「子代理 3 · 1 个运行中 · 1 个失败」: the last line of a reply that sent helpers off.
struct SubagentsLine: View {
    @Environment(AppModel.self) private var app
    let subagents: ReplySubagents
    let messageId: String
    /// A rule sets it off from the reply above it; a cat still without a word has nothing to set it off from.
    var ruled = true
    var open: () -> Void

    var body: some View {
        Button(action: open) {
            HStack(alignment: .firstTextBaseline, spacing: 6) {
                SubagentDot(status: tone)
                summary
                    .font(.footnote)
                    .monospacedDigit()
                    .multilineTextAlignment(.leading)
                    .fixedSize(horizontal: false, vertical: true)
                Spacer(minLength: 4)
                Image(systemName: "chevron.right")
                    .font(.footnote.weight(.semibold)).imageScale(.small)
                    .foregroundStyle(Palette.muted)
            }
            .frame(minHeight: 44)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .overlay(alignment: .top) { if ruled { Rectangle().fill(Palette.hairline).frame(height: 1) } }
        .accessibilityIdentifier("subagents-\(messageId)")
    }

    private var summary: Text {
        subagents.summary.enumerated().reduce(Text("")) { line, item in
            let failed = if case .failed = item.element { true } else { false }
            let words = Text(app.words(item.element))
                .fontWeight(item.offset == 0 ? .medium : .regular)
                .foregroundColor(item.offset == 0 ? Palette.ink : failed ? Palette.criticalText : Palette.muted)
            return item.offset == 0 ? words : line + Text(" · ").foregroundColor(Palette.muted) + words
        }
    }

    private var tone: ReplySubagents.Status {
        if subagents.running > 0 { return .running }
        if subagents.failed > 0 { return .failed }
        return subagents.interrupted > 0 ? .interrupted : .completed
    }
}

private struct SubagentDot: View {
    let status: ReplySubagents.Status

    var body: some View {
        Circle()
            .fill(colour)
            .frame(width: 7, height: 7)
            .alignmentGuide(.firstTextBaseline) { $0[.bottom] + 1.5 }
            .phaseAnimator(status == .running ? [1, 0.35] : [1]) { dot, opacity in
                dot.opacity(opacity)
            } animation: { _ in .easeInOut(duration: 0.8) }
            // Only the opacity breathes: without this the dot also eases to its new place each time the
            // answer above grows a line, and floats over the rule meanwhile.
            .geometryGroup()
            .accessibilityHidden(true)
    }

    private var colour: Color {
        switch status {
        case .running: Palette.info
        case .completed: Palette.success
        case .failed: Palette.critical
        case .interrupted: Palette.muted
        }
    }
}

/// Everything one reply sent off, kept up while they run.
struct SubagentsSheet: View {
    @Environment(AppModel.self) private var app
    @Environment(\.dismiss) private var dismiss
    let target: SubagentsTarget
    let store: ConversationStore

    var body: some View {
        let subagents = store.subagents(of: target.messageId)
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    if let title = subagents?.title {
                        Text(title).font(.headline).foregroundStyle(Palette.ink).padding(.horizontal, 4)
                    }
                    ForEach(Array((subagents?.phases ?? []).enumerated()), id: \.offset) { _, phase in
                        SubagentPhaseView(phase: phase, cat: target.cat)
                    }
                }
                .padding(.horizontal, 14)
                .padding(.top, 6)
                .padding(.bottom, 28)
            }
            .pageBackground()
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .principal) {
                    HStack(spacing: 7) {
                        AvatarView(cat: target.cat, size: 22)
                        Text("\(target.cat.name) · \(app.todo.t("subexecutionCopy.title"))")
                            .font(.body.weight(.semibold))
                            .foregroundStyle(Palette.ink)
                            .lineLimit(1)
                    }
                    .accessibilityElement(children: .combine)
                    .accessibilityIdentifier("subagentsTitle")
                }
                ToolbarItem(placement: .topBarTrailing) {
                    Button(app.todo.t("newConversationCopy.done")) { dismiss() }.accessibilityIdentifier("subagentsDone")
                }
            }
            .navigationDestination(for: String.self) { key in
                SubagentReportView(target: target, key: key, store: store)
            }
        }
        .presentationDetents([.medium, .large])
        .presentationDragIndicator(.visible)
        .presentationBackground(Palette.surface1)
        // The reply is gone (its run ended without one): there is nothing left to show.
        .onChange(of: subagents == nil) { _, gone in if gone { dismiss() } }
    }
}

private struct SubagentPhaseView: View {
    @Environment(AppModel.self) private var app
    let phase: ReplySubagents.Phase
    let cat: CatRef
    @State private var unfolded = false

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            if let title = phase.title {
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Text(title).font(.footnote.weight(.semibold)).foregroundStyle(Palette.ink)
                    Text(app.todo.t("subexecutionCopy.finishedOf", args: [.int(phase.finished), .int(phase.total)]))
                        .font(.footnote).monospacedDigit().foregroundStyle(Palette.muted)
                }
                .padding(.horizontal, 4)
            }
            VStack(spacing: 0) {
                ForEach(Array(phase.shown.enumerated()), id: \.element.id) { index, helper in
                    if index > 0 { divider }
                    SubagentRowView(helper: helper, cat: cat)
                }
                if !phase.folded.isEmpty {
                    if !phase.shown.isEmpty { divider }
                    Button {
                        withAnimation(.easeOut(duration: 0.18)) { unfolded.toggle() }
                    } label: {
                        HStack {
                            Text(app.todo.t("subexecutionCopy.finishedCount", args: [.int(phase.folded.count)]))
                                .font(.subheadline).monospacedDigit()
                            Spacer(minLength: 4)
                            Image(systemName: unfolded ? "chevron.up" : "chevron.down")
                                .font(.footnote.weight(.semibold)).imageScale(.small)
                        }
                        .foregroundStyle(Palette.muted)
                        .padding(.horizontal, 12)
                        .frame(minHeight: 44)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("subagentsFinished")
                    if unfolded {
                        ForEach(phase.folded) { helper in
                            divider
                            SubagentRowView(helper: helper, cat: cat)
                        }
                    }
                }
            }
            .background(Palette.canvas, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(Palette.hairline))
        }
    }

    private var divider: some View { Rectangle().fill(Palette.hairline).frame(height: 1).padding(.leading, 12) }
}

private struct SubagentRowView: View {
    @Environment(AppModel.self) private var app
    let helper: ReplySubagents.Helper
    let cat: CatRef

    var body: some View {
        Group {
            if helper.opens {
                NavigationLink(value: helper.key) { row }.buttonStyle(.plain)
            } else {
                row
            }
        }
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("subagent-\(helper.taskId)")
    }

    private var row: some View {
        HStack(spacing: 8) {
            VStack(alignment: .leading, spacing: 4) {
                SubagentTitle(helper: helper).font(.subheadline).lines(2)
                SubagentMeta(helper: helper, cat: cat)
                if let note = helper.status == .running ? app.activity(helper) : helper.reason {
                    Text(note)
                        .font(.footnote)
                        .monospacedDigit()
                        .foregroundStyle(helper.status == .failed ? Palette.criticalText : Palette.muted)
                        .lines(2)
                }
            }
            Spacer(minLength: 4)
            if helper.opens {
                Image(systemName: "chevron.right")
                    .font(.footnote.weight(.semibold)).imageScale(.small)
                    .foregroundStyle(Palette.muted)
            }
        }
        .padding(.leading, 12 + CGFloat(min(helper.depth, 3)) * 14)
        .padding(.trailing, 12)
        .padding(.vertical, 10)
        .contentShape(Rectangle())
    }
}

/// What the cat called the work; a provider that gives no words leaves its task id, set as the code it is.
private struct SubagentTitle: View {
    let helper: ReplySubagents.Helper

    var body: some View {
        Text(helper.title ?? helper.taskId)
            .fontDesign(helper.title == nil ? .monospaced : nil)
            .foregroundStyle(Palette.ink)
    }
}

/// Its kind or nickname, how it is doing, and for how long.
private struct SubagentMeta: View {
    @Environment(AppModel.self) private var app
    let helper: ReplySubagents.Helper
    let cat: CatRef

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 6) {
            if let name = helper.name {
                // The colour is its cat's: a helper has none.
                Text(name)
                    .font(.footnote.weight(.medium))
                    .foregroundStyle(Palette.catNameColor(cat.id))
                    .lines(1)
                    .padding(.horizontal, 6)
                    .padding(.vertical, 1)
                    .background(Palette.catColor(cat.id).opacity(0.13), in: RoundedRectangle(cornerRadius: 5))
            }
            HStack(alignment: .firstTextBaseline, spacing: 5) {
                SubagentDot(status: helper.status)
                Text(app.todo.t("subexecutionCopy." + helper.status.rawValue)).foregroundStyle(Palette.body)
            }
            .fixedSize()
            if helper.status == .running {
                TimelineView(.periodic(from: .now, by: 1)) { _ in time(at: app.nowMs) }
            } else {
                time(at: 0)
            }
        }
        .font(.footnote)
    }

    @ViewBuilder private func time(at now: EpochMs) -> some View {
        if let ms = helper.elapsed(at: now) {
            Text(app.todo.t("replyLayersCopy.record.duration", args: [.int64(ms)]))
                .monospacedDigit()
                .foregroundStyle(Palette.muted)
                .fixedSize()
        }
    }
}

/// What one helper reported, fetched when it is opened: the one to read first, the earlier ones behind a line.
private struct SubagentReportView: View {
    @Environment(AppModel.self) private var app
    let target: SubagentsTarget
    let key: String
    let store: ConversationStore
    @State private var reports: SubagentReports?
    @State private var failure: String?
    @State private var showEarlier = false

    var body: some View {
        let helper = store.subagents(of: target.messageId)?.helper(key)
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                if let helper {
                    VStack(alignment: .leading, spacing: 6) {
                        SubagentTitle(helper: helper).font(.headline)
                        SubagentMeta(helper: helper, cat: target.cat)
                        if let reason = helper.reason {
                            Text(reason)
                                .font(.subheadline)
                                .foregroundStyle(helper.status == .failed ? Palette.criticalText : Palette.muted)
                                .textSelection(.enabled)
                        }
                    }
                    if let failure {
                        RetryNote(text: failure) { Task { await read() } }
                    } else if helper.reports > 0, reports == nil {
                        ProgressView().frame(maxWidth: .infinity).padding(.top, 24)
                    }
                }
                if let current = reports?.current {
                    report(current, first: true)
                } else if reports != nil {
                    // Sent out again and not back yet: what it said the last time is not its answer now.
                    Text(app.todo.t("subexecutionCopy.noMessage")).font(.footnote).foregroundStyle(Palette.muted)
                }
                if let earlier = reports?.earlier, !earlier.isEmpty {
                    Button {
                        withAnimation(.easeOut(duration: 0.18)) { showEarlier.toggle() }
                    } label: {
                        HStack(spacing: 5) {
                            Text(app.todo.t("subexecutionCopy.earlier", args: [.int(earlier.count)]))
                            Image(systemName: showEarlier ? "chevron.up" : "chevron.down")
                                .font(.footnote.weight(.semibold)).imageScale(.small)
                        }
                        .font(.footnote.weight(.medium))
                        .foregroundStyle(Palette.muted)
                        .frame(minHeight: 44)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    if showEarlier { ForEach(earlier) { report($0, first: false) } }
                }
            }
            .padding(.horizontal, 18)
            .padding(.top, 8)
            .padding(.bottom, 32)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .pageBackground()
        .navigationBarTitleDisplayMode(.inline)
        // Another report came in while it is open: read them again.
        .task(id: helper?.reports) { if (helper?.reports ?? 0) > 0 { await read() } }
    }

    private func report(_ report: SubagentReports.Report, first: Bool) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(label(report.phase, first: first)).font(.footnote.weight(.medium)).foregroundStyle(Palette.muted)
            MarkdownView(text: report.content, size: first ? .main : .beside)
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("subagentReport-\(report.id)")
    }

    private func label(_ phase: SubagentReports.Report.Phase, first: Bool) -> String {
        switch phase {
        case .final: app.todo.t("subexecutionCopy.final")
        case .commentary: app.todo.t(first ? "subexecutionCopy.latest" : "subexecutionCopy.progress")
        case .unknown: app.todo.t("subexecutionCopy.unknown")
        }
    }

    private func read() async {
        guard let client = app.client else { return }
        failure = nil
        do {
            reports = try await client.subagentReports(conversationId: store.id, messageId: target.messageId, key: key)
        } catch is CancellationError {
        } catch {
            guard !Task.isCancelled else { return }
            app.handle(error)
            if reports == nil { failure = AppModel.describe(error) }
        }
    }
}

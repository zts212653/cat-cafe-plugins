import CatCafeKit
import SwiftUI

/// What a cat did before it answered, on one grey line above its words: 「Worked for 42s」. A tap opens it where it
/// stands: what the cat thought, what it said on the way, then each tool call, fetched when it is first opened.
/// It stays open while the list scrolls (`OpenedBodies`), and the list keeps its place (`foldToggle`).
struct ProcessLine: View {
    @Environment(AppModel.self) private var app
    @Environment(\.foldToggle) private var foldToggle
    let message: Message
    let store: ConversationStore
    var onQuote: ((QuoteSelection) -> Void)?
    @State private var anchor = FoldAnchorBox()

    private var key: String { "process:" + message.id }

    var body: some View {
        if message.hasProcess {
            let open = OpenedBodies.shared.keys.contains(key)
            VStack(alignment: .leading, spacing: 4) {
                Button(action: toggle) {
                    HStack(spacing: 5) {
                        Text(headline).monospacedDigit()
                        Image(systemName: "chevron.right")
                            .font(.footnote.weight(.semibold)).imageScale(.small)
                            .rotationEffect(.degrees(open ? 90 : 0))
                    }
                    .font(.subheadline)
                    .foregroundStyle(Palette.muted)
                    .frame(minHeight: 30)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityValue(app.todo.t(open ? "replyLayersCopy.settings.expanded" : "replyLayersCopy.settings.collapsed"))
                .accessibilityIdentifier("process-\(message.id)")
                if open { opened }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(alignment: .topLeading) { FoldAnchor(box: anchor).frame(width: 1, height: 1) }
        } else if let thinking = message.thinking {
            ReplyThinkingRow(text: thinking, messageId: message.id)
        }
    }

    private var headline: String {
        if let ms = message.process?.durationMs {
            // The phrase is English in both languages, so the time in it is too.
            return String(format: app.todo.mobileText("mobile.reply.workedFor"),
                          app.todo.copyStore.text("replyLayersCopy.record.duration", args: [.int64(ms)], language: .en))
        }
        if let calls = message.process?.toolCalls, calls > 0 {
            return app.todo.t("replyLayersCopy.record.toolCalls", args: [.int(calls)])
        }
        return app.todo.t("replyLayersCopy.record.title")
    }

    private func toggle() {
        let body = key
        guard let foldToggle else { return OpenedBodies.shared.toggle(body) }
        foldToggle.run(anchor.view, !OpenedBodies.shared.keys.contains(body)) { OpenedBodies.shared.toggle(body) }
    }

    private var hasSteps: Bool { (message.process?.toolCalls ?? 0) > 0 }

    private var opened: some View {
        VStack(alignment: .leading, spacing: 12) {
            if let thinking = message.thinking {
                VStack(alignment: .leading, spacing: 3) {
                    Text(app.todo.t("replyLayersCopy.record.thinking")).font(.footnote.weight(.semibold)).foregroundStyle(Palette.muted)
                    Text(verbatim: thinking)
                        .font(.footnote)
                        .foregroundStyle(Palette.body)
                        .lineSpacing(3)
                        .fixedSize(horizontal: false, vertical: true)
                        .textSelection(.enabled)
                        .accessibilityIdentifier("thinkingText-\(message.id)")
                }
            }
            if !message.earlierIsTheAnswer {
                ForEach(Array(message.earlier.enumerated()), id: \.offset) { index, part in
                    MarkdownView(text: part.text, size: .beside, onQuote: onQuote.map { quote in { quote($0.inEarlier(index)) } })
                }
            }
            if hasSteps { steps }
            // What he opened can run past the screen: it folds from its end too.
            if isLong {
                Button(app.todo.t("replyLayersCopy.record.collapseThinking"), action: toggle)
                    .font(.footnote.weight(.medium))
                    .foregroundStyle(Palette.muted)
                    .frame(minHeight: 30)
                    .accessibilityIdentifier("processFold-\(message.id)")
            }
        }
        .padding(.leading, 12)
        .overlay(alignment: .leading) { Rectangle().fill(Palette.hairlineStrong).frame(width: 2) }
        .padding(.bottom, 4)
        .task { if hasSteps { store.loadProcessDetail(message.id) } }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("processBody-\(message.id)")
    }

    private var isLong: Bool {
        (message.thinking.map(ThinkingText.isLong) ?? false) || message.earlier.count > 3 || (message.process?.toolCalls ?? 0) > 8
    }

    @ViewBuilder private var steps: some View {
        switch store.processDetails[message.id] {
        case .loaded(let detail)?:
            VStack(alignment: .leading, spacing: 5) {
                ForEach(Array(detail.steps.enumerated()), id: \.offset) { index, step in
                    ProcessStepRow(number: index + 1, step: step)
                        .accessibilityIdentifier("processStep-\(message.id)-\(index + 1)")
                }
                if detail.more > 0 {
                    Text(app.todo.t("trajectoryCopy.hidden", args: [.int(detail.more)]))
                        .font(.footnote)
                        .foregroundStyle(Palette.muted)
                        .padding(.leading, 18)
                        .accessibilityIdentifier("processMore-\(message.id)")
                }
            }
        case .failed(let reason)?:
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Text(app.todo.t("replyLayersCopy.status.failedBecause", args: [.string(reason)]))
                    .font(.footnote)
                    .foregroundStyle(Palette.criticalText)
                    .fixedSize(horizontal: false, vertical: true)
                Spacer(minLength: 4)
                Button(app.todo.t("messageReadingCopy.retry")) { store.loadProcessDetail(message.id) }
                    .font(.footnote.weight(.medium))
                    .foregroundStyle(Palette.primaryActive)
                    .accessibilityIdentifier("processRetry-\(message.id)")
            }
        case .loading?, nil:
            HStack(spacing: 7) {
                ProgressView().controlSize(.small)
                Text(app.todo.t("processTalkCopy.loading")).font(.footnote).foregroundStyle(Palette.muted)
            }
            .accessibilityIdentifier("processLoading-\(message.id)")
        }
    }
}

/// One tool call: its number, the tool, what it did; a mark when it failed or is still running.
struct ProcessStepRow: View {
    @Environment(AppModel.self) private var app
    let number: Int
    let step: ProcessStep

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 6) {
            Text("\(number)")
                .font(.footnote)
                .monospacedDigit()
                .foregroundStyle(Palette.muted)
                .frame(minWidth: 12, alignment: .trailing)
            (Text(step.toolCopyKey.flatMap { app.todo.copyStore.hasKey($0) ? app.todo.t($0) : nil } ?? step.tool).fontWeight(.medium).foregroundColor(Palette.ink)
                + Text(step.summary.isEmpty ? "" : "  \(step.summary)").foregroundColor(Palette.body))
                .font(.subheadline)
                .lineSpacing(2)
                .fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: 0)
            switch step.status {
            case .error:
                Image(systemName: "exclamationmark.circle.fill")
                    .font(.footnote)
                    .foregroundStyle(Palette.critical)
                    .accessibilityLabel(app.todo.t("trajectoryCopy.error"))
            case .running:
                ProgressView().controlSize(.mini).accessibilityLabel(app.todo.t("trajectoryCopy.running"))
            case .ok, .unknown:
                EmptyView()
            }
        }
        .accessibilityElement(children: .combine)
    }
}

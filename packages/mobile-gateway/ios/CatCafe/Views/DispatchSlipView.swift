import CatCafeKit
import SwiftUI

/// The words of the slips on screen (`GET /v1/glance`), read together and again only when what home says about a
/// conversation changes (its state, or someone spoke there), as the desktop's `thread-glance-store`.
@MainActor
@Observable
final class GlanceStore {
    /// What each conversation was last read to be up to; an empty glance when the gateway left it out.
    private(set) var items: [String: ConversationGlance] = [:]
    /// Bumped when the app comes back: what changed while it was away is read again.
    private(set) var generation = 0

    /// Which reads are wanted, sent and still count (`GlanceAsks`): once a newer state is wanted, an earlier read's
    /// answer is dropped, even when it lands first.
    @ObservationIgnored private var asks = GlanceAsks()
    @ObservationIgnored private var flush: Task<Void, Never>?

    /// The slip of `id` is on screen at `key`. Nothing is asked when that very state was the last one asked.
    func want(_ id: String, key: String, client: GatewayClient?) {
        guard let client, asks.want(id, key: "\(generation)|\(key)") else { return }
        // Slips that come on screen together are read together.
        flush = flush ?? Task { [weak self] in
            try? await Task.sleep(for: .milliseconds(80))
            await self?.send(client)
        }
    }

    func cameBack() {
        generation += 1
    }

    private func send(_ client: GatewayClient) async {
        flush = nil
        for batch in asks.send(batchesOf: DispatchSlip.maxIdsPerRead) {
            do {
                let answer = try await client.glance(batch.map(\.id))
                for (id, ask) in batch where asks.counts(id, ask) {
                    items[id] = answer.first { $0.conversationId == id } ?? ConversationGlance(conversationId: id)
                }
            } catch {
                // Not read: asked again the next time the slip wants it.
                for (id, ask) in batch { asks.failed(id, ask) }
            }
        }
    }
}

/// The slip under an approved open-thread card (F124 b+d②): who is on that conversation, whether it runs or waits
/// for him, the last thing a cat said there and the work it just delivered — as on the desktop, inside the card.
struct DispatchSlipView: View {
    @Environment(AppModel.self) private var app
    let conversationId: String
    /// The name the card's result gave it, until home knows the conversation by its own name.
    let fallbackTitle: String?
    var onLink: (InAppLink) -> Void

    var body: some View {
        let working = app.home?.working ?? []
        let waiting = app.home?.waiting ?? []
        let glance = app.glance.items[conversationId]
        let facts = DispatchSlip.facts(conversationId: conversationId, working: working, waiting: waiting, glance: glance)
        let lastActiveAt = DispatchSlip.lastActiveAt(conversationId: conversationId, stars: app.home?.stars ?? [])
        let key = DispatchSlip.readKey(conversationId: conversationId, working: working, waiting: waiting,
                                       lastActiveAt: lastActiveAt)
        let when = facts.lineAt.map { TimeText.agoPhrase($0, nowMs: app.nowMs) }

        HStack(alignment: .top, spacing: 8) {
            ToneMark(tone: facts.tone)
                .frame(width: 12, height: 18)
            VStack(alignment: .leading, spacing: 4) {
                Button {
                    onLink(.conversation(id: conversationId, messageId: nil))
                } label: {
                    HStack(spacing: 4) {
                        Text(title)
                            .font(.subheadline.weight(.semibold))
                            .foregroundStyle(Palette.ink)
                            .lines(1)
                        Text("›")
                            .font(.subheadline)
                            .foregroundStyle(Palette.muted)
                    }
                }
                .buttonStyle(.plain)
                .accessibilityLabel("进这条线：\(title)")
                .accessibilityIdentifier("dispatchSlipTitle-\(conversationId)")

                HStack(spacing: 5) {
                    if let cat = facts.cat {
                        AvatarView(cat: cat, size: 16, ring: false)
                        Text(cat.name)
                            .foregroundStyle(Palette.body)
                        Text("·")
                    }
                    Text(status(facts, when: when))
                        .foregroundStyle(toneColor(facts.tone))
                        .accessibilityIdentifier("dispatchSlipStatus-\(conversationId)")
                }
                .font(.footnote)
                .foregroundStyle(Palette.muted)

                if let line = glance?.line {
                    Button {
                        onLink(.conversation(id: conversationId, messageId: line.messageId))
                    } label: {
                        (Text(latestLabel(facts.tone, when: when))
                            .font(.footnote)
                            .foregroundStyle(Palette.muted)
                         + Text("  ")
                         + Text(line.text)
                            .font(.subheadline)
                            .foregroundStyle(Palette.body))
                            .lines(2)
                            .multilineTextAlignment(.leading)
                            .frame(maxWidth: .infinity, alignment: .leading)
                    }
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("dispatchSlipLatest-\(conversationId)")
                }

                if let work = glance?.work {
                    Button {
                        openWork(work)
                    } label: {
                        Label(work.title, systemImage: "square.on.square")
                            .font(.footnote.weight(.medium))
                            .foregroundStyle(Palette.body)
                            .lines(1)
                            .padding(.horizontal, 9)
                            .padding(.vertical, 5)
                            .background(Palette.canvas, in: RoundedRectangle(cornerRadius: 8))
                            .overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(Palette.hairline))
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("打开作品：\(work.title)")
                    .accessibilityIdentifier("dispatchSlipWork-\(conversationId)")
                }
            }
            Spacer(minLength: 0)
        }
        .padding(.horizontal, 10)
        .padding(.top, 7)
        .padding(.bottom, 8)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(background(facts.tone), in: RoundedRectangle(cornerRadius: 10))
        .overlay {
            if background(facts.tone) == Palette.canvas { RoundedRectangle(cornerRadius: 10).strokeBorder(Palette.hairline) }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("dispatchSlip-\(conversationId)")
        .task(id: "\(app.glance.generation)|\(key)") {
            app.glance.want(conversationId, key: key, client: app.client)
        }
    }

    private var title: String {
        if let known = app.knownConversation(conversationId)?.title, !known.isEmpty { return known }
        if let fallbackTitle, !fallbackTitle.isEmpty { return fallbackTitle }
        return String(ui: "这条对话")
    }

    /// 「最新」, with when it was said unless the status already says it.
    private func latestLabel(_ tone: DispatchSlip.Tone, when: String?) -> String {
        guard tone != .quiet, let when else { return String(ui: "最新") }
        return String(ui: "最新 · \(when)")
    }

    /// A command or a silent turn is told as the list of sub-threads tells it.
    private func status(_ facts: DispatchSlip.Facts, when: String?) -> String {
        switch facts.tone {
        case .waiting: String(ui: "等你")
        case .running: String(ui: "在做")
        case .look, .job: facts.run.map { app.todo.happening.line($0, now: app.nowMs) } ?? ""
        case .quiet: when ?? String(ui: "没在做")
        }
    }

    private func toneColor(_ tone: DispatchSlip.Tone) -> Color {
        switch tone {
        case .running: Palette.info
        case .job: Palette.job
        case .look, .waiting: Palette.warning
        case .quiet: Palette.muted
        }
    }

    private func background(_ tone: DispatchSlip.Tone) -> Color {
        switch tone {
        case .running: Palette.infoSoft
        case .job: Palette.jobSoft
        case .look, .waiting: Palette.warningSoft
        case .quiet: Palette.canvas
        }
    }

    /// A saved work opens in the work viewer; a work its message carries opens the conversation at that message.
    private func openWork(_ work: ConversationGlance.Work) {
        if let block = work.block {
            app.openWork(block: block, threadId: conversationId, threadTitle: title, cat: nil)
        } else {
            onLink(.conversation(id: conversationId, messageId: work.messageId))
        }
    }
}

/// What runs turns, a cat at work or a command; everything else is a dot, as the desktop slip marks them.
private struct ToneMark: View {
    let tone: DispatchSlip.Tone
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var turning = false

    var body: some View {
        switch tone {
        case .running, .job:
            Circle()
                .trim(from: 0, to: 0.75)
                .stroke(tone == .job ? Palette.job : Palette.info, style: StrokeStyle(lineWidth: 1.5, lineCap: .round))
                .frame(width: 11, height: 11)
                .rotationEffect(.degrees(turning ? 360 : 0))
                .animation(.linear(duration: 1).repeatForever(autoreverses: false), value: turning)
                .onAppear { turning = !reduceMotion }
                .accessibilityHidden(true)
        case .look, .waiting:
            Circle().fill(Palette.warning).frame(width: 7, height: 7).accessibilityHidden(true)
        case .quiet:
            Circle().fill(Palette.muted).frame(width: 7, height: 7).accessibilityHidden(true)
        }
    }
}

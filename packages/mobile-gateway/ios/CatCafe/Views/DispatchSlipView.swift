import CatCafeKit
import SwiftUI

/// The words of the slips on screen (`GET /v1/glance`), read together and only when what home says about a
/// conversation changes, as the desktop's `thread-glance-store`.
@MainActor
@Observable
final class GlanceStore {
    /// What each conversation was last read to be up to; an empty glance when the gateway left it out.
    private(set) var items: [String: ConversationGlance] = [:]
    /// Bumped when the app comes back: what changed while it was away is read again.
    private(set) var generation = 0

    /// One ask per conversation: its state and its own serial. Only its own answer is kept, so an older read
    /// landing late never replaces a newer one, even for the same state asked twice.
    private struct Ask: Equatable {
        var key: String
        var serial: Int
    }

    @ObservationIgnored private var wanted: [String: String] = [:]
    @ObservationIgnored private var asked: [String: Ask] = [:]
    @ObservationIgnored private var serial = 0
    @ObservationIgnored private var flush: Task<Void, Never>?

    /// The slip of `id` is on screen at `key`. Nothing is asked when that very state was the last one asked.
    func want(_ id: String, key: String, client: GatewayClient?) {
        let tagged = "\(generation)|\(key)"
        guard let client, asked[id]?.key != tagged else { return }
        wanted[id] = tagged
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
        let batch = wanted
        wanted = [:]
        let ids = Array(batch.keys)
        for start in stride(from: 0, to: ids.count, by: DispatchSlip.maxIdsPerRead) {
            let chunk = Array(ids[start..<min(start + DispatchSlip.maxIdsPerRead, ids.count)])
            var asks: [String: Ask] = [:]
            for id in chunk {
                serial += 1
                asks[id] = Ask(key: batch[id] ?? "", serial: serial)
            }
            asked.merge(asks) { _, new in new }
            do {
                let answer = try await client.glance(chunk)
                for id in chunk where asked[id] == asks[id] {
                    items[id] = answer.first { $0.conversationId == id } ?? ConversationGlance(conversationId: id)
                }
            } catch {
                // Not read: asked again the next time the slip wants it.
                for id in chunk where asked[id] == asks[id] { asked[id] = nil }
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
        let key = DispatchSlip.readKey(conversationId: conversationId, working: working, waiting: waiting)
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
                            .font(.system(size: 14.5, weight: .semibold))
                            .foregroundStyle(Palette.ink)
                            .lineLimit(1)
                        Text("›")
                            .font(.system(size: 14.5))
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
                    Text(status(facts.tone, when: when))
                        .foregroundStyle(facts.tone == .quiet ? Palette.muted : toneColor(facts.tone))
                        .accessibilityIdentifier("dispatchSlipStatus-\(conversationId)")
                }
                .font(.system(size: 12.5))
                .foregroundStyle(Palette.muted)

                if let line = glance?.line {
                    Button {
                        onLink(.conversation(id: conversationId, messageId: line.messageId))
                    } label: {
                        (Text(latestLabel(facts.tone, when: when))
                            .font(.system(size: 12))
                            .foregroundStyle(Palette.muted)
                         + Text("  ")
                         + Text(line.text)
                            .font(.system(size: 13.5))
                            .foregroundStyle(Palette.body))
                            .lineLimit(2)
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
                            .font(.system(size: 12.5, weight: .medium))
                            .foregroundStyle(Palette.body)
                            .lineLimit(1)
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
            if facts.tone == .quiet { RoundedRectangle(cornerRadius: 10).strokeBorder(Palette.hairline) }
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
        return "这条对话"
    }

    /// 「最新」, with when it was said unless the status already says it.
    private func latestLabel(_ tone: DispatchSlip.Tone, when: String?) -> String {
        guard tone != .quiet, let when else { return "最新" }
        return "最新 · \(when)"
    }

    private func status(_ tone: DispatchSlip.Tone, when: String?) -> String {
        switch tone {
        case .waiting: "等你"
        case .running: "在做"
        case .quiet: when ?? "没在做"
        }
    }

    private func toneColor(_ tone: DispatchSlip.Tone) -> Color {
        switch tone {
        case .running: Palette.info
        case .waiting: Palette.warning
        case .quiet: Palette.muted
        }
    }

    private func background(_ tone: DispatchSlip.Tone) -> Color {
        switch tone {
        case .running: Palette.infoSoft
        case .waiting: Palette.warningSoft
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

/// Running turns; waiting and quiet are a dot, as the desktop slip marks them.
private struct ToneMark: View {
    let tone: DispatchSlip.Tone
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var turning = false

    var body: some View {
        switch tone {
        case .running:
            Circle()
                .trim(from: 0, to: 0.75)
                .stroke(Palette.info, style: StrokeStyle(lineWidth: 1.5, lineCap: .round))
                .frame(width: 11, height: 11)
                .rotationEffect(.degrees(turning ? 360 : 0))
                .animation(.linear(duration: 1).repeatForever(autoreverses: false), value: turning)
                .onAppear { turning = !reduceMotion }
                .accessibilityHidden(true)
        case .waiting:
            Circle().fill(Palette.warning).frame(width: 7, height: 7).accessibilityHidden(true)
        case .quiet:
            Circle().fill(Palette.muted).frame(width: 7, height: 7).accessibilityHidden(true)
        }
    }
}

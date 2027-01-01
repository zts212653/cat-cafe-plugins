import CatCafeKit
import SwiftUI

/// One conversation row on the v6 home list: lead cat avatar, pin icon when pinned,
/// title (bold when unread), running cat glyph, relative time, terracotta unread dot,
/// and 2-line summary (amber 「需要你」 and what he is asked, when something waits for him there).
struct StarRow: View {
    @Environment(AppModel.self) private var app
    @Environment(\.dynamicTypeSize) private var typeSize
    let star: HomeStar
    let nowMs: EpochMs
    /// What waits for him here, oldest first as the host lists it.
    var asks: [WaitingItem] = []
    /// The first thing waiting for him here.
    private var waiting: WaitingItem? { asks.first }

    private var running: Bool {
        if let count = star.homeFields?.ownRunningCount { return count > 0 }
        return star.conversation.running > 0 || star.conversation.status.kind.isActive
    }
    private var activityAt: EpochMs {
        if !star.folded, let lastOther = star.homeFields?.lastOtherAt, lastOther > 0 { return lastOther }
        return star.lastActiveAt
    }
    private var unread: Bool { star.conversation.unread > 0 }
    /// A cat's answer he has not seen, unless an @ that waits on him came after it (cat-cafe 「答完就亮」).
    private var answer: StarAnswer? { star.shownAnswer(over: asks) }
    /// 「需要你」: something waits on him and the row does not say the answer instead; it is back once the answer is read.
    private var asksHim: Bool { star.waiting != nil && answer == nil }

    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            CatAvatarOrBlank(cat: star.conversation.cat, size: 40)
            VStack(alignment: .leading, spacing: 2) {
                HStack(alignment: typeSize.isAccessibilitySize ? .firstTextBaseline : .center, spacing: 5) {
                    if star.homePinned {
                        Image(systemName: "pin.fill")
                            .font(.footnote).imageScale(.small)
                            .foregroundStyle(Palette.muted)
                            .accessibilityLabel(app.todo.t("homeConstellationCopy.pinned"))
                    }
                    Text(star.name)
                        .font(.body.weight((asksHim || star.conversation.status.kind == .error) ? .bold : .medium))
                        .foregroundStyle(Palette.ink)
                        .lines(1)
                        .multilineTextAlignment(.leading)
                    Spacer(minLength: 4)
                    // Large text leaves the name no room beside these: they go under what the row says.
                    if !typeSize.isAccessibilitySize { signs }
                }
                line
                    .font(.subheadline)
                    .lineSpacing(2)
                    .lines(2)
                    .multilineTextAlignment(.leading)
                    .fixedSize(horizontal: false, vertical: true)
                if typeSize.isAccessibilitySize { HStack(spacing: 5) { signs } }
            }
        }
        .padding(.vertical, 10)
        .padding(.horizontal, 16)
        .contentShape(Rectangle())
    }

    /// That something runs there, when it was last spoken in, and that something is new. The cat is blue for a cat at work,
    /// violet for a command that runs without one, amber for one to look at.
    @ViewBuilder private var signs: some View {
        if running {
            let run = star.conversation.saidRun
            Text("ᓚᘏᗢ")
                .font(.footnote)
                .foregroundStyle(run.map { Palette.run($0.kind) } ?? Palette.info)
                .lineLimit(1)
                .accessibilityLabel(run.map { app.todo.happening.line($0, now: nowMs) } ?? app.todo.t("threadSignalsCopy.working"))
        }
        Text(HomeWords.activityTime(activityAt, now: nowMs, copy: app.todo))
            .font(.footnote)
            .foregroundStyle(Palette.faint)
            .monospacedDigit()
            .lineLimit(1)
        if unread {
            Circle()
                .fill(Palette.primary)
                .frame(width: 8, height: 8)
                .accessibilityLabel(app.todo.t("threadSignalsCopy.unreadBadge"))
        }
    }

    private var line: Text {
        if let answer {
            // 「回答了「你那句话」」: which of his words, as the desktop row says it; the card and the mailbox say the rest.
            return Text(app.todo.t("homeConstellationCopy.answered", args: [.string(answer.asked)]))
                .foregroundColor(Palette.body).fontWeight(.medium)
        }
        if asksHim {
            // What he is asked, as on the desktop; else where the conversation stands, else the cat's first line.
            let asked = waiting?.ask.flatMap { $0.isEmpty ? nil : $0 }
            let rest = asked ?? star.note?.text ?? waiting.map { MarkdownBlock.plainLine($0.line) }
            return Text("● ").foregroundColor(Palette.waitingDot)
                + Text(app.todo.t("homeConstellationCopy.needsYou")).foregroundColor(Palette.waitingLabel).fontWeight(.medium)
                + Text(rest.map { " · \($0)" } ?? "").foregroundColor(Palette.muted)
        }
        if let note = star.note?.text { return Text(note).foregroundColor(Palette.muted) }
        let status = star.conversation.status
        let name = star.conversation.displayCat.map { Text("\($0.name) · ").foregroundColor(Palette.body) } ?? Text("")
        return name + Text(status.displayText).foregroundColor(Palette.statusColor(status.kind))
    }
}

/// The row that folds stars past the first twelve.
struct MoreStarsRow: View {
    let count: Int
    let expanded: Bool
    var toggle: () -> Void

    var body: some View {
        Button(action: toggle) {
            HStack(spacing: 6) {
                Text(expanded ? LocalizedStringKey("收起") : LocalizedStringKey("更多 \(count) 条")).font(.subheadline.weight(.medium))
                Image(systemName: expanded ? "chevron.up" : "chevron.down").font(.footnote.weight(.semibold))
                Spacer()
            }
            .foregroundStyle(Palette.muted)
            .padding(.horizontal, 16)
            .padding(.vertical, 12)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("moreStars")
    }
}

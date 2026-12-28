import CatCafeKit
import SwiftUI

/// One line of Home for everyone outside, built like the rows around it (the desktop's `PluginHomeLineRow`). When one
/// came it says who and leads straight to him; when several came it unfolds in place.
struct OutsideLineRow: View {
    @Environment(AppModel.self) private var app
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.dynamicTypeSize) private var typeSize
    let line: OutsideLine
    let nowMs: EpochMs
    /// Those under it in the order they had when he unfolded it; nil while it is folded.
    @Binding var shown: [String]?

    /// How many unfold at once, as on the desktop; whoever came is always among them.
    private static let atOnce = 5

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 0) {
                Button(action: press) { head }
                    .buttonStyle(RowButtonStyle())
                    .accessibilityElement(children: .combine)
                    .accessibilityIdentifier("outside-\(line.id)")
                fold
            }
            if let shown {
                let under = line.under(shown)
                ForEach(under) { talk in
                    Button { open(talk) } label: { OutsideTalkRow(talk: talk, nowMs: nowMs) }
                        .buttonStyle(RowButtonStyle())
                        .accessibilityElement(children: .combine)
                        .accessibilityIdentifier("outside-talk-\(talk.id)")
                }
                let rest = line.conversations.count - under.count
                if rest > 0 {
                    Button { turn(to: shown + line.conversations.map(\.id).filter { !shown.contains($0) }) } label: {
                        Text(app.todo.t("homeConstellationCopy.showMoreInBucket", args: [.int(rest)]))
                            .font(.subheadline)
                            .foregroundStyle(Palette.muted)
                            .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                            .padding(.leading, 68)
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(RowButtonStyle())
                    .accessibilityIdentifier("outside-rest-\(line.id)")
                }
            }
        }
    }

    private var label: String { line.label.said(in: app.todo.language) }

    private var head: some View {
        HStack(alignment: saysWho ? .top : .center, spacing: 12) {
            OutsideMark(path: line.iconPath)
            VStack(alignment: .leading, spacing: 4) {
                HStack(alignment: .firstTextBaseline, spacing: 5) {
                    Text(label).font(.body.weight(saysWho ? .bold : .medium)).foregroundStyle(Palette.ink)
                    Spacer(minLength: 4)
                    if !typeSize.isAccessibilitySize { time }
                }
                if saysWho { who }
                // Under what the row says, as in the rows around it.
                if typeSize.isAccessibilitySize { time }
            }
        }
        .padding(.vertical, 10)
        .padding(.horizontal, 16)
        .contentShape(Rectangle())
    }

    @ViewBuilder private var time: some View {
        if shown == nil { OutsideTime(at: line.at, nowMs: nowMs) }
    }

    /// Unfolded, each of them says it himself.
    private var saysWho: Bool { shown == nil && !line.came.isEmpty }

    private var who: some View {
        HStack(spacing: 7) {
            HStack(spacing: -7) {
                ForEach(line.came.prefix(3)) { talk in
                    OutsideFace(talk: talk, size: 22)
                        .overlay(Circle().stroke(Palette.surface1, lineWidth: 1.5))
                }
            }
            Text(line.onlyOne?.waits?.said(in: app.todo.language) ?? app.todo.t("threadSignalsCopy.toSee", args: [.int(line.came.count)]))
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(Palette.primaryActive)
                .lines(1)
        }
    }

    private var fold: some View {
        Button { toggle() } label: {
            Image(systemName: "chevron.right")
                .font(.footnote.weight(.semibold))
                .rotationEffect(.degrees(shown == nil ? 0 : 90))
                .frame(width: 44, height: 44)
                .barTextSize()
                .foregroundStyle(Palette.faint)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(app.todo.t(shown == nil ? "threadSignalsCopy.expandGroup" : "threadSignalsCopy.collapseGroup", args: [.string(label)]))
        .accessibilityIdentifier("outside-fold-\(line.id)")
    }

    private func press() {
        if shown == nil, let one = line.onlyOne { open(one) } else { toggle() }
    }

    private func toggle() {
        turn(to: shown == nil ? line.conversations.prefix(max(line.came.count, Self.atOnce)).map(\.id) : nil)
    }

    private func turn(to ids: [String]?) {
        withAnimation(reduceMotion ? nil : .easeOut(duration: 0.2)) { shown = ids }
    }

    private func open(_ talk: OutsideLine.Talk) {
        app.open(conversationId: talk.id, title: talk.title)
    }
}

/// One conversation under the line: his face, what it is called, and that he came, or who writes from there.
private struct OutsideTalkRow: View {
    @Environment(AppModel.self) private var app
    let talk: OutsideLine.Talk
    let nowMs: EpochMs

    var body: some View {
        HStack(spacing: 12) {
            OutsideFace(talk: talk, size: 28).frame(width: 40)
            ViewThatFits(in: .horizontal) {
                HStack(alignment: .firstTextBaseline, spacing: 8) { words }
                VStack(alignment: .leading, spacing: 2) { words }
            }
            Spacer(minLength: 4)
            OutsideTime(at: talk.at, nowMs: nowMs)
        }
        .padding(.vertical, 5)
        .frame(minHeight: 44)
        .padding(.leading, 16)
        // The times stand under those of the rows, which leave this much to their menus.
        .padding(.trailing, 60)
        .contentShape(Rectangle())
    }

    @ViewBuilder private var words: some View {
        Text(talk.title.isEmpty ? app.todo.t("threadSignalsCopy.untitled") : talk.title)
            .font(.subheadline.weight(talk.waits == nil ? .regular : .medium))
            .foregroundStyle(talk.waits == nil ? Palette.body : Palette.ink)
            .lines(1)
            .multilineTextAlignment(.leading)
        if let waits = talk.waits {
            Text(waits.said(in: app.todo.language)).font(.footnote.weight(.semibold)).foregroundStyle(Palette.primaryActive).lineLimit(1)
        } else if let by = talk.by {
            Text(by.said(in: app.todo.language)).font(.footnote).foregroundStyle(Palette.muted).lineLimit(1)
        }
    }
}

private struct OutsideTime: View {
    @Environment(AppModel.self) private var app
    let at: EpochMs
    let nowMs: EpochMs

    var body: some View {
        Text(HomeWords.activityTime(at, now: nowMs, copy: app.todo))
            .font(.footnote)
            .foregroundStyle(Palette.faint)
            .monospacedDigit()
            .lineLimit(1)
            .fixedSize()
    }
}

private struct OutsideFace: View {
    @Environment(AppModel.self) private var app
    let talk: OutsideLine.Talk
    let size: CGFloat

    var body: some View {
        AvatarView(cat: CatRef(id: talk.id, name: talk.by?.said(in: app.todo.language) ?? talk.title, avatarUrl: talk.facePath), size: size, ring: false)
    }
}

/// The plugin's own mark where the other rows have a cat's face.
private struct OutsideMark: View {
    @Environment(AppModel.self) private var app
    let path: String?

    var body: some View {
        ZStack {
            Circle().fill(Palette.surface2).overlay(Circle().strokeBorder(Palette.hairlineStrong))
            (path.flatMap { app.avatars.image(for: $0) }.map { Image(uiImage: $0).renderingMode(.template) } ?? Image(systemName: "person.2"))
                .resizable()
                .scaledToFit()
                .frame(width: 22, height: 22)
        }
        .foregroundStyle(Palette.muted)
        .frame(width: 40, height: 40)
        .task(id: path) { if let path { await app.avatars.load(path) } }
        .accessibilityHidden(true)
    }
}

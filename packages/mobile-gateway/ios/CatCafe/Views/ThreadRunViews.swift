import CatCafeKit
import SwiftUI

extension TodoStore {
    /// The words of Home's "Happening now", in the owner's language.
    var happening: HappeningWords { HappeningWords { self.t($0, args: $1) } }

    /// 「子对话 239 · 1 项待看 · 3 在干活 · 2 后台」, read aloud for the planet.
    func childrenLabel(_ children: ChildrenSummary) -> String {
        ([childrenTitle(children.total)] + (children.runs.map(happening.parts) ?? []).map(\.text)).joined(separator: " · ")
    }

    func childrenTitle(_ total: Int?) -> String {
        [t("headerCountsCopy.subThreads"), total.map(String.init)].compactMap(\.self).joined(separator: " ")
    }
}

extension Palette {
    /// Blue is a cat spending tokens, violet a command that runs on its own, amber asks for a look, as on the desktop.
    static func run(_ kind: ThreadRun.Kind) -> Color {
        switch kind {
        case .needsLook: warningText
        case .working: infoText
        case .jobs: job
        }
    }
}

extension HappeningWords {
    /// `1 to look at · 3 working · 2 jobs`, each in its colour; `nil` when nothing runs.
    func coloured(_ counts: ThreadRunCounts?) -> Text? {
        let each = (counts.map(parts) ?? []).map { Text($0.text).foregroundColor(Palette.run($0.kind)).fontWeight(.medium) }
        return each.reduce(nil) { line, part in line.map { $0 + Text(" · ").foregroundColor(Palette.muted) + part } ?? part }
    }
}

/// What runs in a sub-thread when that is not a cat at work. A command names no cat: none is in a turn.
struct ThreadRunLine: View {
    @Environment(AppModel.self) private var app
    let run: ThreadRun

    var body: some View {
        TimelineView(.periodic(from: .now, by: 30)) { _ in
            let name = run.job == nil ? run.cats.first.map(\.name) : nil
            (Text(name.map { "\($0) · " } ?? "").foregroundColor(Palette.body)
                + Text(app.todo.happening.line(run, now: app.nowMs)).foregroundColor(Palette.run(run.kind)))
                .font(Fonts.rowSub)
                .monospacedDigit()
                .lines(2)
                .multilineTextAlignment(.leading)
        }
    }
}

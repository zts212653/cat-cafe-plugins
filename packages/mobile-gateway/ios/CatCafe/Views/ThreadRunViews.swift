import CatCafeKit
import SwiftUI

extension TodoStore {
    /// The words of Home's "Happening now", in the owner's language.
    var happening: HappeningWords { HappeningWords { self.t($0, args: $1) } }

    /// 「子对话 239 · 1 项待看 · 3 在干活 · 2 后台」, for a menu, which shows no colours.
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
    /// `1 to look at · 3 working · 2 jobs`, each in its colour; `nil` when nothing runs. `folded` puts the last one on a line of its own.
    func coloured(_ counts: ThreadRunCounts?, folded: Bool = false) -> Text? {
        let each = (counts.map(parts) ?? []).map { Text($0.text).foregroundColor(Palette.run($0.kind)).fontWeight(.medium) }
        return each.enumerated().reduce(nil) { line, part in
            let gap = folded && part.offset == each.count - 1 ? "\n" : " · "
            return line.map { $0 + Text(gap).foregroundColor(Palette.muted) + part.element } ?? part.element
        }
    }
}

/// 「子对话 239 · 1 项待看 · 3 在干活 · 2 后台」 on one line; where that does not fit, what runs goes under the total,
/// its last count under the others when it has to: cut short to "1…" it does not say what there is one of.
struct ThreadRunSummary: View {
    @Environment(AppModel.self) private var app
    let children: ChildrenSummary

    var body: some View {
        let total = Text(app.todo.childrenTitle(children.total))
        Group {
            if let runs = app.todo.happening.coloured(children.runs),
               let folded = app.todo.happening.coloured(children.runs, folded: true) {
                ViewThatFits(in: .horizontal) {
                    (total + Text(" · ") + runs).lineLimit(1)
                    VStack(alignment: .leading, spacing: 2) {
                        total
                        runs
                    }
                    VStack(alignment: .leading, spacing: 2) {
                        total
                        folded.lineLimit(nil).fixedSize(horizontal: false, vertical: true)
                    }
                }
            } else {
                total
            }
        }
        .monospacedDigit()
        .multilineTextAlignment(.leading)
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

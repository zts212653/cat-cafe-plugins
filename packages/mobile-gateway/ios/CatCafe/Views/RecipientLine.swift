import CatCafeKit
import SwiftUI

/// Beside `+`, under the words he writes: whom they go to and how hard that cat thinks, in one soft shape without an
/// arrow, as Claude's app has its model. Held, it opens the picker under the finger; a tap opens it to stay.
struct RecipientLine: View {
    enum Words: Equatable {
        /// `why`: the host's reason, for who listens to the line.
        case to([CatRef], why: String? = nil)
        /// An `@`-ed cat cannot be reached: what happens instead, and the cats it then goes to.
        case warning(String, [CatRef])
        /// The text changed and the host has not answered for it yet.
        case checking
        case unknown

        var cats: [CatRef]? {
            switch self {
            case .to(let cats, _), .warning(_, let cats): cats
            case .checking: nil
            case .unknown: []
            }
        }
    }

    @Environment(AppModel.self) private var app
    @ScaledMetric(relativeTo: .footnote) private var face: CGFloat = 18
    let words: Words
    let efforts: ConversationEfforts?
    let onTap: ([CatRef]) -> Void
    let onHold: (HoldAndSlide.Phase, [CatRef]) -> Void
    /// Whom it went to before the text changed: they stay, paler, until the host answers, so the line does not jump
    /// between words at every pause in his typing.
    @State private var last: [CatRef] = []

    private var cats: [CatRef] { words.cats ?? last }

    var body: some View {
        ViewThatFits(in: .horizontal) {
            shape(model: true)
            shape(model: false)
            // Several names seldom fit beside their levels: then the faces stand for them.
            shape(model: false, names: cats.count < 2)
        }
        .font(Fonts.meta)
        .contentShape(Capsule())
        .onTapGesture { onTap(cats) }
        .gesture(HoldAndSlide { onHold($0, cats) })
        .opacity(words == .checking ? 0.45 : 1)
        .animation(.easeOut(duration: 0.15).delay(words == .checking ? 0.4 : 0), value: words == .checking)
        .accessibilityElement()
        .accessibilityLabel(spoken)
        .accessibilityValue(levels.map { app.effortTitle($0.upcoming) }.listed)
        .accessibilityHint(hint)
        .accessibilityAddTraits(.isButton)
        .accessibilityAction { onTap(cats) }
        .accessibilityIdentifier("composerRecipient")
        .frame(maxWidth: .infinity, alignment: .leading)
        .onChange(of: words.cats, initial: true) { _, now in
            if let now { last = now }
        }
    }

    private func shape(model: Bool, names: Bool = true) -> some View {
        HStack(spacing: 5) {
            switch words {
            case .unknown:
                Image(systemName: "questionmark.circle")
                Text(app.todo.t("composerRoutingCopy.unavailable"))
            case .checking where last.isEmpty:
                Text(app.todo.t("composerRoutingCopy.confirming"))
            case .to, .warning, .checking:
                if case .warning = words {
                    Image(systemName: "exclamationmark.circle").foregroundStyle(Palette.warningText)
                }
                if !cats.isEmpty { faces }
                if names, !cats.isEmpty {
                    Text(model && cats.count == 1 ? cats[0].nameWithModel : cats.map(\.name).listed).lineLimit(1)
                } else if cats.count > 3 {
                    Text(verbatim: "+\(cats.count - 3)")
                }
                if !levels.isEmpty {
                    // Plain runs at the cat's own; the accent says he changed it here.
                    Text(label)
                        .foregroundStyle(levels.contains { $0.override != nil } ? Palette.primary : Palette.muted)
                        .lineLimit(1)
                        .fixedSize()
                }
            }
        }
        .foregroundStyle(Palette.body)
        .padding(.horizontal, 10)
        .padding(.vertical, 4)
        // As tall as `+` beside it.
        .frame(minHeight: 36)
        .background(Palette.surface2, in: Capsule())
    }

    private var faces: some View {
        HStack(spacing: -5) {
            ForEach(cats.prefix(3), id: \.id) { AvatarView(cat: $0, size: face) }
        }
    }

    private var spoken: String {
        switch words {
        case .to(let cats, _):
            app.todo.t("composerRoutingCopy.sendTo") + " " + (cats.count == 1 ? cats[0].nameWithModel : cats.map(\.name).listed)
        case .warning(let warning, let cats): cats.isEmpty ? warning : app.todo.t("composerRoutingCopy.sendTo") + " " + cats.map(\.name).listed
        case .checking: app.todo.t("composerRoutingCopy.confirming")
        case .unknown: app.todo.t("composerRoutingCopy.unavailable")
        }
    }

    private var hint: String {
        if case .to(_, let why?) = words { return why }
        return ""
    }

    private var levels: [MemberEffort] { cats.compactMap { efforts?[$0.id] }.filter { !$0.options.isEmpty } }

    /// Two cats at two levels are both said; more are not read at a glance.
    private var label: String {
        var said: [String] = []
        for row in levels where !said.contains(row.upcoming) { said.append(row.upcoming) }
        return said.count > 2 ? app.todo.mobileText("mobile.effort.mixed") : said.map(app.effortTitle).joined(separator: " · ")
    }
}

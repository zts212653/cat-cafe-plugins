import CatCafeKit
import SwiftUI

/// The one line above a conversation: what it is called, and which cat is at what. It opens the page about this
/// conversation, as the name at the top of a chat does on a phone.
struct ConversationTitleButton: View {
    @Environment(AppModel.self) private var app
    let title: String
    let cat: CatRef?
    let status: ConversationStatus?
    var action: () -> Void

    var body: some View {
        Button(action: action) {
            VStack(alignment: .leading, spacing: 1) {
                Text(title)
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(Palette.ink)
                    .lineLimit(1)
                if cat != nil || !(status?.text ?? "").isEmpty {
                    HStack(spacing: 5) {
                        if let status, !status.text.isEmpty { StatusDot(kind: status.kind) }
                        line.font(.footnote).lineLimit(1)
                    }
                }
            }
            .frame(maxWidth: 230, alignment: .leading)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .barTextSize()
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isButton)
        .accessibilityIdentifier("conversationHeader")
    }

    private var line: Text {
        let name = Text(cat?.name ?? "").foregroundColor(Palette.muted)
        guard let status, !status.text.isEmpty else { return name }
        let state = Text(status.displayText).foregroundColor(Palette.statusColor(status.kind))
            .fontWeight(status.kind.isActive ? .medium : .regular)
        return cat == nil ? state : name + Text(" · ").foregroundColor(Palette.muted) + state
    }
}

/// The planet beside the inbox: the conversations around this one. Its count takes the colour of what runs in them, and
/// turns into a mark with how many to look at when there are any. One that opened none shows the planet alone, for the
/// way back up.
struct FamilyButton: View {
    @Environment(AppModel.self) private var app
    let children: ChildrenSummary?
    let parent: ConversationParent?
    /// Outside a toolbar it draws its own round ground, as the buttons beside it do.
    var inToolbar = true
    var action: () -> Void

    private var total: Int { children?.total ?? 0 }
    private var toLook: Int { children?.runs?.needsLook ?? 0 }

    var body: some View {
        if total > 0 || parent != nil {
            Button(action: action) {
                HStack(spacing: 4) {
                    FamilyGlyph()
                    if toLook > 0 {
                        Text(verbatim: "\(toLook)")
                            .font(.footnote.weight(.bold))
                            .foregroundStyle(Palette.canvas)
                            .padding(.horizontal, 6)
                            .frame(minWidth: 20, minHeight: 20)
                            .background(Palette.warningText, in: Capsule())
                    } else if total > 0 {
                        Text(verbatim: "\(total)").font(.subheadline.weight(.semibold))
                    }
                }
                .monospacedDigit()
                .fixedSize()
                .foregroundStyle(tint)
                .padding(.horizontal, inToolbar ? 3 : 10)
                .frame(minHeight: inToolbar ? 34 : 38)
                .background(inToolbar ? .clear : Palette.canvas, in: Capsule())
                .overlay(Capsule().strokeBorder(inToolbar ? .clear : Palette.hairlineStrong))
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .barTextSize()
            .accessibilityLabel(label)
            .accessibilityIdentifier("familyButton")
        }
    }

    private var tint: Color {
        guard let runs = children?.runs else { return Palette.ink }
        return runs.working > 0 ? Palette.infoText : runs.jobs > 0 ? Palette.job : Palette.ink
    }

    private var label: String {
        if let children, children.total > 0 { return app.todo.childrenLabel(children) }
        return app.todo.t("headerCountsCopy.openedFrom", args: [.string(parent?.title ?? "")])
    }
}

/// A conversation with no family has room here for what was made in it.
struct WorksButton: View {
    @Environment(AppModel.self) private var app
    let count: Int
    var action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: 4) {
                Image(systemName: "square.stack").font(.subheadline)
                Text(verbatim: "\(count)").font(.subheadline.weight(.semibold)).monospacedDigit()
            }
            .fixedSize()
            .foregroundStyle(Palette.ink)
            .padding(.horizontal, 3)
            .frame(minHeight: 34)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .barTextSize()
        .accessibilityLabel("\(app.todo.t("headerCountsCopy.works")) \(count)")
        .accessibilityIdentifier("conversationWorks")
    }
}

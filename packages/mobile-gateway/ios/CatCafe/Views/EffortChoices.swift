import CatCafeKit
import SwiftUI

/// How hard each cat here thinks, in this conversation only (or in a new conversation's draft before it is created).
/// For an existing conversation, a pick shows at once and goes back, with a word about it, when the Mac refuses;
/// for a prospective new conversation, rows come from host cat metadata and picks stay in its local draft.
@MainActor @Observable
final class ConversationEfforts {
    private(set) var rows: [MemberEffort] = []
    /// The cats whose pick is on its way: the next one waits for the Mac's answer.
    private(set) var saving: Set<String> = []
    /// True while draft options are locked (for example, while `POST /v1/conversations` is in flight).
    private(set) var locked = false
    /// True for a prospective new conversation whose draft may hold levels for cats not getting the first message.
    private(set) var includesOtherChosen = false
    private var picks = 0

    subscript(catId: String) -> MemberEffort? { rows.first { $0.catId == catId } }

    func isDisabled(_ catId: String) -> Bool { locked || saving.contains(catId) }

    /// Rows offered inside the picker menu: current recipients first, plus any other cat with a draft override
    /// so the owner can still see and reset it (matching desktop `DraftEffort`).
    func menuRows(for recipients: [CatRef]) -> [MemberEffort] {
        let received = recipients.compactMap { self[$0.id] }.filter { !$0.options.isEmpty }
        guard includesOtherChosen else { return received }
        let seen = Set(received.map(\.catId))
        let others = rows.filter { !seen.contains($0.catId) && $0.override != nil && !$0.options.isEmpty }
        return received + others
    }

    /// Populates rows for a prospective new conversation from host cat metadata and persisted draft overrides.
    func applyDraft(cats: [HostCatMetadata], chosen: [String: String], locked: Bool = false) {
        self.includesOtherChosen = true
        self.locked = locked
        self.rows = MemberEffort.draftRows(from: cats, chosen: chosen)
    }

    /// Applies a local draft pick and returns the updated override map (omitting a cat once back on its own default).
    func pickDraft(_ level: String, for catId: String, current: [String: String]) -> [String: String] {
        guard !locked, let at = rows.firstIndex(where: { $0.catId == catId }) else { return current }
        let before = rows[at]
        let requested = before.request(for: level)
        guard before.effective != level || before.override != requested else { return current }
        rows[at] = before.choosing(level)
        var next = current
        if let requested {
            next[catId] = requested
        } else {
            next.removeValue(forKey: catId)
        }
        return next
    }

    func load(_ conversationId: String, app: AppModel) async {
        guard let client = app.client else { return }
        // Without it the cats still show; only their levels are missing.
        // A read asked for before a pick says what was there before it.
        let asked = picks
        guard let read = try? await client.memberEfforts(conversationId), app.isCurrent(client), saving.isEmpty, asked == picks else { return }
        rows = read
    }

    func choose(_ level: String, for catId: String, in store: ConversationStore, app: AppModel) async {
        guard !saving.contains(catId), let client = app.client, let at = rows.firstIndex(where: { $0.catId == catId }),
              rows[at].effective != level || rows[at].next != nil else { return }
        let before = rows[at]
        rows[at] = before.choosing(level)
        picks += 1
        saving.insert(catId)
        defer {
            saving.remove(catId)
            picks += 1 // A read asked for while this was on its way may still say what was there before it.
        }
        do {
            let now = try await client.setMemberEffort(store.id, catId: catId, level: before.request(for: level))
            guard app.isCurrent(client), let at = rows.firstIndex(where: { $0.catId == catId }) else { return }
            rows[at] = now
        } catch {
            guard app.isCurrent(client), let at = rows.firstIndex(where: { $0.catId == catId }) else { return }
            app.handle(error)
            rows[at] = before
            store.toast = String(format: app.todo.mobileText("mobile.effort.saveFailed"), AppModel.describe(error))
        }
    }
}

extension AppModel {
    /// A cat whose own level only its own tool knows has none to name.
    func effortTitle(_ level: String) -> String {
        level.isEmpty ? todo.mobileText("mobile.effort.default") : MemberEffort.title(level)
    }
}

/// The levels one cat's model takes, the one it runs at marked, and where the pick counts.
struct EffortChoices: View {
    @Environment(AppModel.self) private var app
    let effort: MemberEffort
    var saving = false
    var onPick: (String) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            FlowLayout(spacing: 8) {
                ForEach(effort.levels, id: \.self) { level in
                    let on = level == effort.effective
                    Button { onPick(level) } label: {
                        Text(app.effortTitle(level))
                            .font(.subheadline.weight(on ? .semibold : .regular))
                            .foregroundStyle(on ? Palette.primaryActive : Palette.body)
                            .padding(.horizontal, 13)
                            .frame(minHeight: 36)
                            .background(on ? Palette.primarySoft : Palette.surface2, in: Capsule())
                            .overlay(Capsule().strokeBorder(on ? Palette.primary.opacity(0.45) : Palette.hairline))
                            .contentShape(Capsule())
                    }
                    .buttonStyle(.plain)
                    .disabled(saving)
                    .accessibilityAddTraits(on ? .isSelected : [])
                    .accessibilityIdentifier("effort-\(effort.catId)-\(level)")
                }
            }
            if let next = effort.next {
                Text(String(format: app.todo.mobileText("mobile.effort.next"), MemberEffort.title(next)))
                    .font(.footnote)
                    .foregroundStyle(Palette.body)
                    .accessibilityIdentifier("effortNext-\(effort.catId)")
            }
            Text(app.todo.mobileText("mobile.effort.onlyHere"))
                .font(.footnote)
                .foregroundStyle(Palette.muted)
            if effort.effective == "persistent" {
                Text(app.todo.t("effortCopy.persistentHelp"))
                    .font(.footnote)
                    .foregroundStyle(Palette.warningText)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

import CatCafeKit
import SwiftUI

/// The page about one conversation, behind its name and ⋯: first where to go from it, then what to change in it.
/// What opens over the conversation (its family, works, tasks, the text and background) takes this page's place.
struct ConversationPage: View {
    @Environment(AppModel.self) private var app
    @Environment(\.dismiss) private var dismiss
    @Bindable var store: ConversationStore
    let efforts: ConversationEfforts
    let worksCount: Int
    /// Group chat or activity, for a lead conversation only.
    var groupChat: Binding<Bool>?
    var onFamily: () -> Void
    var onWorks: () -> Void
    var onTasks: () -> Void
    var onLook: () -> Void

    private enum Page { case settings }
    @State private var pages: [Page] = []
    @State private var taskCount: Int?
    @State private var openCat: String?
    @State private var naming: String?
    /// What it was called when he began: a cat may rename it meanwhile, and leaving the field alone keeps that name.
    @State private var namedFrom = ""
    /// The pin he set, until the Mac has answered.
    @State private var pinning: Bool?
    @FocusState private var nameFocused: Bool

    var body: some View {
        NavigationStack(path: $pages) {
            ScrollView {
                VStack(alignment: .leading, spacing: 20) {
                    VStack(alignment: .leading, spacing: 4) {
                        name
                        if store.conversation?.status.stoppableRun != nil { atWork }
                    }
                    places
                    if !cats.isEmpty { catsHere }
                    looks
                    onHome
                    section(app.todo.mobileText("mobile.conversation.more")) {
                        row("gearshape", app.todo.mobileText("mobile.conversation.allSettings"), id: "conversationAllSettings") { pages = [.settings] }
                    }
                }
                .padding(.horizontal, 16)
                .padding(.bottom, 30)
            }
            .scrollDismissesKeyboard(.interactively)
            .pageBackground()
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("完成") { dismiss() }.accessibilityIdentifier("conversationPageDone")
                }
            }
            .navigationDestination(for: Page.self) { _ in SettingsPage(onDone: { dismiss() }) }
        }
        .presentationDetents([.large])
        .presentationDragIndicator(.visible)
        .presentationBackground(Palette.surface1)
        .toast(Bindable(app).toast)
        .toast($store.toast)
        // However he leaves (Done, a pull down, one of the tiles), a name half typed is the one he meant.
        .onDisappear(perform: saveName)
        .task { await efforts.load(store.id, app: app) }
        .task { taskCount = try? await app.client?.conversationTasks(store.id).count }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("conversationPage")
    }

    // MARK: Its name

    private var title: String { store.conversation?.title ?? app.todo.t("conversationViewCopy.untitledConversation") }

    @ViewBuilder private var name: some View {
        if let naming {
            TextField(app.todo.t("threadActionsCopy.rename"), text: Binding(get: { naming }, set: { self.naming = $0 }))
                .font(.title3.weight(.semibold))
                .foregroundStyle(Palette.ink)
                .tint(Palette.primary)
                .submitLabel(.done)
                .focused($nameFocused)
                .onAppear { nameFocused = true }
                .onSubmit(saveName)
                .onChange(of: nameFocused) { _, focused in if !focused { saveName() } }
                .padding(.horizontal, 12)
                .frame(minHeight: 44)
                .background(Palette.canvas, in: RoundedRectangle(cornerRadius: 12))
                .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(Palette.primary.opacity(0.5)))
                .accessibilityIdentifier("conversationNameField")
        } else {
            Button {
                namedFrom = store.conversation?.title ?? ""
                naming = namedFrom
            } label: {
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Text(title)
                        .font(.title3.weight(.semibold))
                        .foregroundStyle(Palette.ink)
                        .multilineTextAlignment(.leading)
                        .lines(3)
                    Image(systemName: "pencil").font(.subheadline).foregroundStyle(Palette.muted)
                    Spacer(minLength: 0)
                }
                .padding(.horizontal, 4)
                .frame(minHeight: 44)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityHint(app.todo.t("threadActionsCopy.rename"))
            .accessibilityIdentifier("conversationName")
        }
    }

    private func saveName() {
        guard let next = naming?.trimmingCharacters(in: .whitespacesAndNewlines) else { return }
        naming = nil
        guard !next.isEmpty, next != namedFrom else { return }
        Task { _ = await app.renameConversation(store.id, title: next) }
    }

    /// What runs here and the way to stop it: the composer's stop gives way to send while there is a draft.
    private var atWork: some View {
        HStack(spacing: 7) {
            if let status = store.conversation?.status {
                StatusDot(kind: status.kind)
                (Text((status.cat ?? store.headerCat).map { $0.name + " · " } ?? "") + Text(status.displayText).foregroundColor(Palette.statusColor(status.kind)))
                    .font(.subheadline)
                    .foregroundStyle(Palette.muted)
                    .lineLimit(1)
            }
            Spacer(minLength: 8)
            Button { Task { await store.stop() } } label: {
                HStack(spacing: 6) {
                    if store.stopping {
                        ProgressView().controlSize(.small)
                    } else {
                        Image(systemName: "stop.fill").font(.footnote)
                    }
                    Text(app.todo.t("executionDetailCopy.stop")).font(.subheadline.weight(.medium))
                }
                .foregroundStyle(Palette.ink)
                .padding(.horizontal, 14)
                .frame(minHeight: 36)
                .background(Palette.canvas, in: Capsule())
                .overlay(Capsule().strokeBorder(Palette.hairlineStrong))
                .contentShape(Capsule())
            }
            .buttonStyle(.plain)
            .disabled(store.stopping)
            .accessibilityIdentifier("pageStop")
        }
        .padding(.horizontal, 4)
    }

    // MARK: Where to go from it

    private var places: some View {
        HStack(alignment: .top, spacing: 10) {
            if let children = store.children, children.total > 0 {
                tile(app.todo.t("headerCountsCopy.subThreads"), "\(children.total)", look: children.runs?.needsLook ?? 0,
                     id: "pageFamily", action: onFamily) { FamilyGlyph() }
            } else if let parent = store.parent {
                tile(app.todo.mobileText("mobile.conversation.from"), parent.title, id: "pageFamily", action: onFamily) { FamilyGlyph() }
            }
            if worksCount > 0 {
                tile(app.todo.t("headerCountsCopy.works"), "\(worksCount)", id: "pageWorks", action: onWorks) { Image(systemName: "square.stack") }
            }
            tile(app.todo.t("headerCountsCopy.tasks"), taskCount.map(String.init) ?? " ", id: "pageTasks", action: onTasks) { Image(systemName: "checklist") }
            // Alone it keeps a tile's width.
            if worksCount == 0, (store.children?.total ?? 0) == 0, store.parent == nil {
                Color.clear.frame(maxWidth: .infinity, maxHeight: 0)
            }
        }
        .fixedSize(horizontal: false, vertical: true) // as tall as the tallest
        .barTextSize()
    }

    private func tile<Icon: View>(_ label: String, _ value: String, look: Int = 0, id: String, action: @escaping () -> Void,
                                  @ViewBuilder icon: () -> Icon) -> some View {
        Button(action: action) {
            VStack(alignment: .leading, spacing: 6) {
                HStack(spacing: 6) {
                    icon().font(.body).foregroundStyle(Palette.muted)
                    Spacer(minLength: 0)
                    if look > 0 {
                        Text(verbatim: "\(look)")
                            .font(.footnote.weight(.bold)).monospacedDigit()
                            .foregroundStyle(Palette.canvas)
                            .padding(.horizontal, 6)
                            .frame(minWidth: 20, minHeight: 20)
                            .background(Palette.warningText, in: Capsule())
                    }
                }
                .frame(minHeight: 22, maxHeight: .infinity, alignment: .top)
                Text(label).font(.subheadline.weight(.medium)).foregroundStyle(Palette.ink).lineLimit(1).minimumScaleFactor(0.7)
                Text(value).font(.subheadline).monospacedDigit().foregroundStyle(Palette.muted).lineLimit(1)
            }
            .padding(12)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            .background(Palette.canvas, in: RoundedRectangle(cornerRadius: 12))
            .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(Palette.hairline))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier(id)
    }

    // MARK: The cats here

    /// Who wrote here, newest first, then the others the Mac says take part.
    private var cats: [CatRef] {
        let taking = efforts.rows.filter(\.isParticipant).map(\.catId)
        var seen = Set<String>()
        return (store.inThreadCatIds + taking).filter { seen.insert($0).inserted }.map { id in
            let known = HomeWords.cafeCat(id, app: app)
            return efforts[id]?.displayName.map { CatRef(id: id, name: known.name.isEmpty || known.name == id ? $0 : known.name,
                                                         model: known.model, avatarUrl: known.avatarUrl) } ?? known
        }
    }

    private var catsHere: some View {
        section(app.todo.mobileText("mobile.conversation.catsHere"),
                trailing: efforts.rows.contains { !$0.options.isEmpty } ? app.todo.mobileText("mobile.effort.title") : nil) {
            ForEach(Array(cats.enumerated()), id: \.element.id) { index, cat in
                if index > 0 { Divider().padding(.leading, 54) }
                catRow(cat)
            }
        }
    }

    @ViewBuilder private func catRow(_ cat: CatRef) -> some View {
        let effort = efforts[cat.id].flatMap { $0.options.isEmpty ? nil : $0 }
        let open = openCat == cat.id && effort != nil
        VStack(alignment: .leading, spacing: 8) {
            Button {
                withAnimation(.easeOut(duration: 0.18)) { openCat = open ? nil : cat.id }
            } label: {
                HStack(spacing: 10) {
                    AvatarView(cat: cat, size: 30)
                    VStack(alignment: .leading, spacing: 1) {
                        Text(cat.name).font(.body).foregroundStyle(Palette.ink).lineLimit(1)
                        if let model = cat.model, !model.isEmpty {
                            Text(model).font(.footnote).foregroundStyle(Palette.muted).lineLimit(1)
                        }
                    }
                    Spacer(minLength: 6)
                    if let effort {
                        Text(MemberEffort.title(effort.effective)).font(.subheadline).foregroundStyle(Palette.body)
                        Image(systemName: open ? "chevron.up" : "chevron.down").font(.footnote.weight(.semibold)).imageScale(.small)
                            .foregroundStyle(Palette.muted)
                    }
                }
                .padding(.vertical, 6)
                .frame(minHeight: 48)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            // Nothing to set is no reason to look switched off.
            .allowsHitTesting(effort != nil)
            .accessibilityIdentifier("pageCat-\(cat.id)")
            if open, let effort {
                EffortChoices(effort: effort, saving: efforts.saving.contains(cat.id)) { level in Task { await efforts.choose(level, for: cat.id, in: store, app: app) } }
                    .padding(.leading, 40)
                    .padding(.bottom, 12)
            }
        }
        .padding(.horizontal, 14)
    }

    // MARK: How it looks, and Home

    private var looks: some View {
        section(app.todo.mobileText("mobile.conversation.looks")) {
            row("textformat.size", app.todo.mobileText("mobile.look.title"), note: app.todo.mobileText("mobile.look.everywhere"),
                id: "pageLook", action: onLook)
            if let groupChat {
                Divider().padding(.leading, 48)
                toggle("bubble.left.and.bubble.right", app.todo.t("conversationViewCopy.group"), isOn: groupChat, id: "pageGroupChat")
            }
        }
    }

    private var onHome: some View {
        section(app.todo.mobileText("mobile.conversation.onHome")) {
            toggle("pin", app.todo.t("homeConstellationCopy.pin"), isOn: Binding(
                get: { pinning ?? store.conversation?.homePinned ?? false },
                set: { pinned in
                    pinning = pinned
                    Task {
                        _ = await app.setHomePinned(store.id, pinned)
                        if pinning == pinned { pinning = nil }
                    }
                }
            ), id: "pagePin")
            Divider().padding(.leading, 48)
            if store.conversation?.isGeneral ?? (app.home?.generalConversationId == store.id) {
                label("checkmark", String(ui: "当前已是「总」")).foregroundStyle(Palette.muted)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .accessibilityIdentifier("pageIsMain")
            } else {
                row("star", String(ui: "设为「总」"), chevron: false, id: "pageSetMain") {
                    guard let conversation = store.conversation else { return }
                    Task { await app.setGeneral(conversation) }
                }
            }
        }
    }

    // MARK: Parts

    private func section<Rows: View>(_ title: String, trailing: String? = nil, @ViewBuilder rows: () -> Rows) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Text(title)
                Spacer(minLength: 8)
                if let trailing { Text(trailing).padding(.trailing, 10) }
            }
            .font(Fonts.section)
            .foregroundStyle(Palette.muted)
            .padding(.horizontal, 4)
            VStack(spacing: 0) { rows() }
                .background(Palette.canvas, in: RoundedRectangle(cornerRadius: 12))
                .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(Palette.hairline))
        }
    }

    private func label(_ icon: String, _ title: String, note: String? = nil) -> some View {
        HStack(spacing: 12) {
            Image(systemName: icon).font(.body).foregroundStyle(Palette.muted).frame(width: 22).accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 1) {
                Text(title).font(.body)
                if let note { Text(note).font(.footnote).foregroundStyle(Palette.muted) }
            }
            .multilineTextAlignment(.leading)
            .padding(.vertical, 8)
        }
        .padding(.horizontal, 14)
        .frame(minHeight: 48)
    }

    private func row(_ icon: String, _ title: String, note: String? = nil, chevron: Bool = true, id: String,
                     action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 6) {
                label(icon, title, note: note).foregroundStyle(Palette.ink)
                Spacer(minLength: 0)
                if chevron {
                    Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(Palette.muted).padding(.trailing, 14)
                }
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier(id)
    }

    private func toggle(_ icon: String, _ title: String, isOn: Binding<Bool>, id: String) -> some View {
        Toggle(isOn: isOn) { label(icon, title).foregroundStyle(Palette.ink) }
            .tint(Palette.primary)
            .padding(.trailing, 14)
            .accessibilityIdentifier(id)
    }
}

import CatCafeKit
import SwiftUI

/// v6 Screen 2: slide-over drawer from the left edge (search, scheduled, usage, 置顶, 对话分组, 全部, bottom 新对话 + 设置).
struct DrawerOverlay: View {
    @Environment(AppModel.self) private var app
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    @State private var query = ""
    @State private var everything: [Conversation] = []
    @State private var nextCursor: String?
    @State private var listError: String?
    @State private var loadingList = false
    @State private var searchResults: [Conversation] = []
    @State private var searchNextCursor: String?
    @State private var searching = false
    @State private var searchError: String?
    @State private var searchCompletedQuery: String?
    @State private var dragOffset: CGFloat = 0

    var body: some View {
        GeometryReader { geo in
            let panelWidth = min(318, geo.size.width * 0.82)
            ZStack(alignment: .leading) {
                Color(red: 40 / 255, green: 28 / 255, blue: 18 / 255, opacity: 0.24)
                    .ignoresSafeArea()
                    .onTapGesture { closeDrawer() }
                    .accessibilityLabel("关闭抽屉")
                    .accessibilityAddTraits(.isButton)
                    .accessibilityIdentifier("drawerScrim")

                panel(width: panelWidth)
                    .offset(x: min(0, dragOffset))
                    .gesture(
                        DragGesture(minimumDistance: 16)
                            .onChanged { value in
                                if value.translation.width < 0 { dragOffset = value.translation.width }
                            }
                            .onEnded { value in
                                if value.translation.width < -70 || value.predictedEndTranslation.width < -160 {
                                    closeDrawer()
                                }
                                withAnimation(.easeOut(duration: 0.2)) { dragOffset = 0 }
                            }
                    )
                    .transition(reduceMotion ? .opacity : .move(edge: .leading))
            }
        }
        .task {
            if everything.isEmpty { await fetch(reset: true) }
        }
        .task(id: trimmedQuery) {
            await runSearch(for: trimmedQuery, reset: true)
        }
        .task { await app.accounts.load(app.client) }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("drawerOverlay")
    }

    private func panel(width: CGFloat) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            searchBar
                .padding(.horizontal, 14)
                .padding(.top, 10)
                .padding(.bottom, 6)

            ScrollView {
                LazyVStack(alignment: .leading, spacing: 0) {
                    if trimmedQuery.isEmpty {
                        scheduledRow
                        accountsRow
                    }
                    let pinned = filteredPinned
                    if !pinned.isEmpty {
                        sectionHeader(app.todo.t("homeConstellationCopy.pinned"))
                        ForEach(pinned) { conversation in
                            drawerRow(conversation, prefix: "drawerPinned")
                        }
                    }
                    if trimmedQuery.isEmpty, !groups.isEmpty {
                        sectionHeader(String(ui: "对话分组"))
                        ForEach(groups) { groupRow($0) }
                    }
                    sectionHeader(trimmedQuery.isEmpty ? String(ui: "全部") : String(ui: "搜索结果"))
                    if !trimmedQuery.isEmpty {
                        searchListSection
                    } else if everything.isEmpty, let listError {
                        RetryNote(text: listError) { Task { await fetch(reset: true) } }
                            .padding(.vertical, 8)
                    } else if everything.isEmpty && loadingList {
                        ProgressView().frame(maxWidth: .infinity).padding(.vertical, 16)
                    } else {
                        ForEach(filteredAll) { conversation in
                            drawerRow(conversation, prefix: "drawerRow")
                        }
                        if nextCursor != nil {
                            ProgressView()
                                .frame(maxWidth: .infinity)
                                .padding(.vertical, 12)
                                .onAppear { Task { await fetch(reset: false) } }
                        }
                    }
                }
                .padding(.bottom, 16)
            }

            bottomBar
        }
        .frame(width: width)
        .frame(maxHeight: .infinity)
        .background(Palette.surface2.ignoresSafeArea())
        .overlay(alignment: .trailing) {
            Rectangle().fill(Palette.hairlineStrong).frame(width: 1).ignoresSafeArea()
        }
    }

    @ViewBuilder
    private var searchListSection: some View {
        let searchDone = !searching && searchCompletedQuery == trimmedQuery
        let rows = filteredAll
        if !searchDone && rows.isEmpty {
            ProgressView()
                .frame(maxWidth: .infinity)
                .padding(.vertical, 16)
                .accessibilityIdentifier("drawerSearching")
        } else if let searchError, rows.isEmpty {
            RetryNote(text: searchError) { Task { await runSearch(for: trimmedQuery, reset: true) } }
                .padding(.vertical, 8)
        } else if searchDone && rows.isEmpty && filteredPinned.isEmpty {
            Text("没有匹配的对话")
                .font(.subheadline)
                .foregroundStyle(Palette.faint)
                .padding(.horizontal, 18)
                .padding(.vertical, 14)
        } else {
            ForEach(rows) { conversation in
                drawerRow(conversation, prefix: "drawerRow")
            }
            if !searchDone {
                ProgressView()
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 12)
                    .accessibilityIdentifier("drawerSearching")
            } else if searchNextCursor != nil {
                ProgressView()
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 12)
                    .onAppear { Task { await runSearch(for: trimmedQuery, reset: false) } }
            }
        }
    }

    private var searchBar: some View {
        HStack(spacing: 8) {
            Image(systemName: "magnifyingglass")
                .font(.subheadline.weight(.medium))
                .foregroundStyle(Palette.faint)
            TextField("搜索对话", text: $query)
                .font(.subheadline)
                .foregroundStyle(Palette.ink)
                .tint(Palette.primary)
                .autocorrectionDisabled()
                .accessibilityIdentifier("drawerSearch")
            if !query.isEmpty {
                Button { query = "" } label: {
                    Image(systemName: "xmark.circle.fill")
                        .font(.subheadline)
                        .foregroundStyle(Palette.faint)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("清空搜索")
            }
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 9)
        .background(Palette.canvas, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(Palette.hairline))
    }

    private var scheduledRow: some View {
        placeRow(app.todo.t("happeningCopy.groups.scheduled"), id: "drawerScheduled") { app.showScheduled = true } icon: {
            Image(systemName: "clock").font(.subheadline.weight(.medium)).foregroundStyle(Palette.body).frame(width: 20)
        }
    }

    private var accountsRow: some View {
        placeRow(app.todo.t("quotaPinCopy.title"), id: "drawerAccounts") { app.showAccounts = true } icon: {
            AccountBarsIcon(families: app.accounts.usage?.families ?? [])
        }
    }

    private func placeRow<Icon: View>(_ title: String, id: String, open: @escaping () -> Void, @ViewBuilder icon: () -> Icon) -> some View {
        Button {
            closeDrawer()
            open()
        } label: {
            HStack(spacing: 10) {
                icon()
                Text(title)
                    .font(.body)
                    .foregroundStyle(Palette.ink)
                Spacer(minLength: 6)
            }
            .padding(.horizontal, 18)
            .padding(.vertical, 10)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier(id)
    }

    /// The groups of conversations he made.
    private var groups: [GroupSlot] {
        (app.home?.talking ?? []).compactMap { if case .group(let group) = $0 { group } else { nil } }
    }

    private func groupRow(_ group: GroupSlot) -> some View {
        Button {
            closeDrawer()
            app.path.append(.group(id: group.id, name: group.name))
        } label: {
            HStack(spacing: 10) {
                Image(systemName: "square.stack").font(.subheadline).foregroundStyle(Palette.muted).frame(width: 22)
                Text(group.name)
                    .font(.body.weight(group.unread > 0 ? .semibold : .regular))
                    .foregroundStyle(Palette.ink)
                    .lines(1)
                Spacer(minLength: 4)
                if group.needsYou == 0, group.running == 0 {
                    Text("\(group.conversationCount) 条").font(.footnote).foregroundStyle(Palette.muted).fixedSize()
                }
                if group.needsYou > 0 { CountBadge(count: group.needsYou, style: .needsYou) }
                if group.running > 0 { CountBadge(count: group.running, style: .running) }
                if group.unread > 0 { Circle().fill(Palette.primary).frame(width: 7, height: 7) }
            }
            .padding(.horizontal, 18)
            .padding(.vertical, 8.5)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("drawerGroup-\(group.id)")
    }

    private func sectionHeader(_ title: String) -> some View {
        Text(title)
            .font(.footnote)
            .foregroundStyle(Palette.faint)
            .padding(.horizontal, 18)
            .padding(.top, 10)
            .padding(.bottom, 3)
    }

    private func drawerRow(_ conversation: Conversation, prefix: String) -> some View {
        Button {
            openConversation(conversation)
        } label: {
            HStack(spacing: 10) {
                CatAvatarOrBlank(cat: conversation.cat, size: 22)
                Text(displayName(for: conversation))
                    .font(.body.weight(conversation.unread > 0 ? .semibold : .regular))
                    .foregroundStyle(Palette.ink)
                    .lines(1)
                Spacer(minLength: 4)
                if conversation.isGeneral {
                    Text("总")
                        .font(.footnote.weight(.semibold))
                        .foregroundStyle(Palette.primaryActive)
                        .padding(.horizontal, 6)
                        .padding(.vertical, 2)
                        .background(Palette.primarySoft, in: Capsule())
                }
                if conversation.unread > 0 {
                    Circle().fill(Palette.primary).frame(width: 7, height: 7)
                }
            }
            .padding(.horizontal, 18)
            .padding(.vertical, 8.5)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .contextMenu {
            let pinned = conversation.homePinned
            Button(pinned ? "取消置顶" : "置顶", systemImage: pinned ? "pin.slash" : "pin") {
                Task {
                    guard await app.setHomePinned(conversation.id, !pinned) else { return }
                    if let idx = everything.firstIndex(where: { $0.id == conversation.id }) {
                        everything[idx].homePinned = !pinned
                    }
                }
            }
            if !conversation.isGeneral {
                Button("设为「总」", systemImage: "star") {
                    Task {
                        guard await app.setGeneral(conversation) else { return }
                        for idx in everything.indices {
                            everything[idx].isGeneral = (everything[idx].id == conversation.id)
                        }
                    }
                }
            }
        }
        .accessibilityIdentifier("\(prefix)-\(conversation.id)")
        // A row that moves to the other section is a new one; kept, it stays as it was drawn there.
        .id("\(prefix)-\(conversation.id)")
    }

    private var bottomBar: some View {
        HStack(spacing: 10) {
            Button {
                closeDrawer()
                app.openNewConversation()
            } label: {
                HStack(spacing: 7) {
                    Image(systemName: "square.and.pencil")
                        .font(.subheadline.weight(.semibold))
                    Text("新对话")
                        .font(.subheadline.weight(.semibold))
                }
                .foregroundStyle(.white)
                .frame(maxWidth: .infinity)
                .frame(minHeight: 44)
                .background(Palette.primary, in: Capsule())
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("drawerNewConversation")

            HeaderCircleButton(systemName: "gearshape", accessibilityLabel: String(ui: "设置"), identifier: "drawerSettings") {
                closeDrawer()
                app.showSettings = true
            }
        }
        .padding(.horizontal, 14)
        .padding(.top, 12)
        .padding(.bottom, 12)
        .overlay(alignment: .top) { Rectangle().fill(Palette.hairline).frame(height: 1) }
    }

    private var trimmedQuery: String { query.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() }

    private var pinnedConversations: [Conversation] {
        var out: [Conversation] = []
        var seen = Set<String>()
        for star in app.home?.pinned ?? [] {
            if seen.insert(star.id).inserted { out.append(star.conversation) }
        }
        for conv in everything where conv.homePinned {
            if seen.insert(conv.id).inserted { out.append(conv) }
        }
        for conv in searchResults where conv.homePinned {
            if seen.insert(conv.id).inserted { out.append(conv) }
        }
        return out
    }

    private var filteredPinned: [Conversation] {
        guard !trimmedQuery.isEmpty else { return pinnedConversations }
        return pinnedConversations.filter { matches($0) }
    }

    private var filteredAll: [Conversation] {
        let pinnedIds = Set(pinnedConversations.map(\.id))
        if trimmedQuery.isEmpty {
            return everything.filter { !pinnedIds.contains($0.id) }
        }
        let source = searchCompletedQuery == trimmedQuery && searchError == nil ? searchResults : everything.filter { matches($0) }
        return source.filter { !pinnedIds.contains($0.id) }
    }

    private func displayName(for conversation: Conversation) -> String {
        if let star = app.home?.stars.first(where: { $0.id == conversation.id }), !star.name.isEmpty {
            return star.name
        }
        return conversation.title
    }

    private func matches(_ conversation: Conversation) -> Bool {
        let name = displayName(for: conversation).lowercased()
        let title = conversation.title.lowercased()
        let catName = conversation.cat?.name.lowercased() ?? ""
        return name.contains(trimmedQuery) || title.contains(trimmedQuery) || catName.contains(trimmedQuery)
    }

    private func openConversation(_ conversation: Conversation) {
        closeDrawer()
        app.open(conversation)
    }

    private func closeDrawer() {
        withAnimation(reduceMotion ? nil : .easeOut(duration: 0.22)) {
            app.drawerOpen = false
        }
    }

    private func fetch(reset: Bool) async {
        guard let client = app.client, !loadingList else { return }
        loadingList = true
        defer { loadingList = false }
        do {
            let page = try await client.allConversations(cursor: reset ? nil : nextCursor)
            if reset {
                everything = page.conversations
            } else {
                let known = Set(everything.map(\.id))
                everything += page.conversations.filter { !known.contains($0.id) }
            }
            nextCursor = page.nextCursor
            listError = nil
        } catch {
            app.handle(error)
            listError = AppModel.describe(error)
            nextCursor = nil
        }
    }

    private func runSearch(for term: String, reset: Bool) async {
        guard !term.isEmpty else {
            searching = false
            searchResults = []
            searchNextCursor = nil
            searchError = nil
            searchCompletedQuery = nil
            return
        }
        guard let client = app.client else { return }
        if reset {
            searching = true
            searchError = nil
            searchResults = []
            searchNextCursor = nil
            searchCompletedQuery = nil
            try? await Task.sleep(for: .milliseconds(160))
            guard !Task.isCancelled, trimmedQuery == term else { return }
        } else {
            guard !searching, searchNextCursor != nil else { return }
            searching = true
        }
        defer {
            if trimmedQuery == term { searching = false }
        }
        do {
            let page = try await client.allConversations(cursor: reset ? nil : searchNextCursor, query: term)
            guard !Task.isCancelled, trimmedQuery == term else { return }
            if reset {
                searchResults = page.conversations
            } else {
                let known = Set(searchResults.map(\.id))
                searchResults += page.conversations.filter { !known.contains($0.id) }
            }
            searchNextCursor = page.nextCursor
            searchError = nil
            searchCompletedQuery = term
        } catch is CancellationError {
            return
        } catch {
            guard trimmedQuery == term else { return }
            app.handle(error)
            searchError = AppModel.describe(error)
            searchNextCursor = nil
            searchCompletedQuery = term
        }
    }
}

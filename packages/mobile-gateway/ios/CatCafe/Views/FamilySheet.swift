import CatCafeKit
import SwiftUI

/// The family of a conversation as a map (F124): the one that opened it on the left, itself in the middle, what it opened
/// on the right. The same picture as the desktop's; the full list is one page further.
struct FamilySheet: View {
    @Environment(AppModel.self) private var app
    @Environment(\.dismiss) private var dismiss
    let conversation: Conversation
    let parent: ConversationParent?
    let summary: ChildrenSummary?
    var worksCount = 0
    var onWorks: () -> Void = {}
    var onPick: (Conversation) -> Void
    var onParent: (ConversationParent) -> Void

    private enum Page { case list }
    @State private var load: ListLoad<ConversationList> = .loading
    @State private var pages: [Page] = []
    @State private var detent: PresentationDetent = .medium
    @State private var width: CGFloat = 390

    var body: some View {
        NavigationStack(path: $pages) {
            VStack(spacing: 0) {
                if total > 0 { heading }
                map
                    .frame(maxWidth: .infinity)
                    .frame(height: layout.size.height)
                if hasFoot { foot }
            }
            .padding(.top, Self.grabber)
            .frame(maxHeight: .infinity, alignment: .top)
            .pageBackground()
            .toolbar(.hidden, for: .navigationBar)
            .navigationDestination(for: Page.self) { _ in list }
        }
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
        .presentationDetents([mapDetent, .large], selection: $detent)
        .presentationDragIndicator(.visible)
        .presentationBackground(Palette.surface1)
        .onAppear { detent = mapDetent }
        .onChange(of: mapDetent) { _, height in if pages.isEmpty { detent = height } }
        .onChange(of: pages.isEmpty) { _, onMap in detent = onMap ? mapDetent : .large }
        .task { await fetch() }
    }

    // MARK: The map

    private static let grabber: CGFloat = 18
    private static let headingHeight: CGFloat = 52
    private static let footHeight: CGFloat = 52

    private var family: Family? {
        if case .loaded(let list) = load { Family(of: conversation.id, in: list) } else { nil }
    }

    /// Before the family is read, the header's count says how much room it will take.
    private var layout: FamilyMapLayout {
        FamilyMapLayout(maxWidth: width, hasParent: parent != nil, children: family?.children.count ?? total)
    }

    private var mapDetent: PresentationDetent {
        .height(Self.grabber + layout.size.height + (total > 0 ? Self.headingHeight : 0) + (hasFoot ? Self.footHeight : 0))
    }

    private var total: Int {
        if case .loaded(let list) = load, let total = list.total { return total }
        return summary?.total ?? 0
    }

    @ViewBuilder private var map: some View {
        switch load {
        case .loading:
            ProgressView().frame(maxHeight: .infinity)
        case .failed(let reason):
            RetryNote(text: reason) { Task { await fetch() } }.frame(maxHeight: .infinity)
        case .loaded:
            if let family {
                FamilyMapView(family: family, this: conversation, parent: parent, layout: layout, onPick: onPick, onParent: onParent)
            }
        }
    }

    /// How many, and what runs in them: the count beside the planet has room for one number only.
    private var heading: some View {
        VStack(spacing: 2) {
            Text(app.todo.childrenTitle(total)).font(.headline).foregroundStyle(Palette.ink)
            if let runs = app.todo.happening.coloured(summary?.runs) { runs.font(.footnote) }
        }
        .monospacedDigit()
        .lineLimit(1)
        .minimumScaleFactor(0.8)
        .frame(maxWidth: .infinity)
        .frame(height: Self.headingHeight)
        .padding(.horizontal, 16)
        .barTextSize()
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("familyHeading")
    }

    private var hasMore: Bool { total > layout.children.count }
    private var hasFoot: Bool { hasMore || worksCount > 0 }

    private var foot: some View {
        HStack(spacing: 0) {
            if hasMore {
                footButton(app.todo.t("headerCountsCopy.allSubThreads", args: [.number(Double(total))]), id: "childrenAll") { pages = [.list] }
            }
            if hasMore && worksCount > 0 { Rectangle().fill(Palette.hairline).frame(width: 1, height: 22) }
            if worksCount > 0 {
                footButton("\(app.todo.t("headerCountsCopy.works")) \(worksCount)", id: "familyWorks", action: onWorks)
            }
        }
        .barTextSize()
        .overlay(alignment: .top) { Rectangle().fill(Palette.hairline).frame(height: 1) }
    }

    private func footButton(_ words: String, id: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(words)
                .font(.subheadline)
                .monospacedDigit()
                .foregroundStyle(Palette.body)
                .frame(maxWidth: .infinity)
                .frame(height: Self.footHeight)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier(id)
    }

    // MARK: The list

    @ViewBuilder private var list: some View {
        ScrollView {
            if case .loaded(let list) = load {
                // Under the title rather than in it: a phone's title bar cuts the line short.
                if let runs = app.todo.happening.coloured(list.runs) {
                    runs.font(Fonts.rowSub).monospacedDigit()
                        .accessibilityIdentifier("childrenRuns")
                }
                ConversationListBody(conversations: list.conversations, onPick: onPick).padding(.top, 4)
            }
        }
        .pageBackground()
        .navigationTitle(app.todo.childrenTitle(total))
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Button("完成") { dismiss() }
                    .accessibilityIdentifier("childrenDone")
            }
        }
    }

    private func fetch() async {
        guard let client = app.client else { return }
        do {
            load = .loaded(try await client.children(conversation.id))
        } catch {
            app.handle(error)
            load = .failed(AppModel.describe(error))
        }
    }
}

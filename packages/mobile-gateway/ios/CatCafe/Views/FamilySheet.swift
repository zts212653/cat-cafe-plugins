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
                map
                    .frame(maxWidth: .infinity)
                    .frame(height: layout.size.height)
                if total > layout.children.count { allButton }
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
    private static let allHeight: CGFloat = 52

    private var family: Family? {
        if case .loaded(let list) = load { Family(of: conversation.id, in: list) } else { nil }
    }

    /// Before the family is read, the header's count says how much room it will take.
    private var layout: FamilyMapLayout {
        FamilyMapLayout(maxWidth: width, hasParent: parent != nil, children: family?.children.count ?? total)
    }

    private var mapDetent: PresentationDetent {
        .height(Self.grabber + layout.size.height + (total > layout.children.count ? Self.allHeight : 0))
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

    private var allButton: some View {
        Button { pages = [.list] } label: {
            Text(app.todo.t("headerCountsCopy.allSubThreads", args: [.number(Double(total))]))
                .font(.subheadline)
                .foregroundStyle(Palette.body)
                .frame(maxWidth: .infinity)
                .frame(height: Self.allHeight)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .barTextSize()
        .overlay(alignment: .top) { Rectangle().fill(Palette.hairline).frame(height: 1) }
        .accessibilityIdentifier("childrenAll")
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

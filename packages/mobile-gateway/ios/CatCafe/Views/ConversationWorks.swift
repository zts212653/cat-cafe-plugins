import CatCafeKit
import SwiftUI

/// The works of one conversation, in the desktop catalogue's order and count: read once for everything here that counts
/// or lists them.
@MainActor @Observable
final class ConversationWorks {
    private var page: WorksPage?
    private var scope = ""

    func count(in conversationId: String) -> Int {
        scope == conversationId ? (page?.total ?? page?.works.count ?? 0) : 0
    }

    func works(in conversationId: String) -> [WorkSummary] { scope == conversationId ? page?.works ?? [] : [] }

    func load(_ id: String, app: AppModel) async {
        // Collapse navigation followed by initial history delivery into one read.
        try? await Task.sleep(for: .milliseconds(350))
        guard !Task.isCancelled, let client = app.client else { return }
        do {
            let result = try await client.works(threadId: id)
            guard !Task.isCancelled, app.isCurrent(client), result.works.allSatisfy({ $0.threadId == id }) else { return }
            scope = id
            page = result
        } catch {
            if !Task.isCancelled && app.isCurrent(client) { app.handle(error) }
        }
    }
}

/// The list of them. A picked one opens only after the list has gone, so the conversation and composer stay mounted.
struct ConversationWorksSheet: View {
    @Environment(AppModel.self) private var app
    @Environment(\.dismiss) private var dismiss
    let works: [WorkSummary]
    var onPick: (WorkSummary) -> Void

    var body: some View {
        NavigationStack {
            ScrollView {
                LazyVStack(spacing: 0) {
                    ForEach(works) { item in
                        WorkListRow(work: item, nowMs: app.nowMs) { onPick(item) }
                        Divider()
                    }
                }
            }
            .pageBackground()
            .navigationTitle(app.todo.t("worksPanelCopy.title"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("完成") { dismiss() }.accessibilityIdentifier("worksDone")
                }
            }
        }
        .presentationDetents([.medium, .large])
        .presentationDragIndicator(.visible)
        .presentationBackground(Palette.surface1)
    }
}

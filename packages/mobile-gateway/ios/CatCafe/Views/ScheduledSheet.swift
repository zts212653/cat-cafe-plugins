import CatCafeKit
import SwiftUI

/// What is set to happen later, from the drawer: the same list as Home's 「Scheduled」, read when it opens and again
/// after a wait is cancelled.
struct ScheduledSheet: View {
    @Environment(AppModel.self) private var app
    @Environment(\.dismiss) private var dismiss
    @State private var load: ListLoad<HomeHappeningNow> = .loading

    var body: some View {
        Group {
            if case .loaded(let now) = load {
                HomeUpcomingSchedule(
                    overdue: now.model.needsLook.compactMap { if case .scheduled(let entry) = $0.entry { entry } else { nil } },
                    today: now.model.scheduledToday,
                    later: now.model.scheduledLater,
                    controlsEnabled: true,
                    incomplete: now.sources.schedule.status != .ready,
                    onCancel: cancel
                )
            } else {
                NavigationStack {
                    Group {
                        if case .failed(let reason) = load {
                            RetryNote(text: reason) { Task { await read() } }
                        } else {
                            ProgressView()
                        }
                    }
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .pageBackground()
                    .navigationTitle(app.todo.t("happeningCopy.groups.scheduled"))
                    .navigationBarTitleDisplayMode(.inline)
                    .toolbar {
                        ToolbarItem(placement: .cancellationAction) { Button(app.todo.t("identityCopy.close")) { dismiss() } }
                    }
                }
            }
        }
        .presentationDetents([.medium, .large])
        .presentationDragIndicator(.visible)
        .presentationBackground(Palette.surface1)
        .toast(Bindable(app).toast)
        .task { await read() }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("scheduledSheet")
    }

    private func read() async {
        guard let client = app.client else { return }
        do {
            let now = try await client.readHomeHappeningNow()
            if app.isCurrent(client) { load = .loaded(now) }
        } catch {
            guard !Task.isCancelled, app.isCurrent(client) else { return }
            app.handle(error)
            if case .loaded = load { return }
            load = .failed(AppModel.describe(error))
        }
    }

    private func cancel(_ wait: HomeHoldWait) async {
        guard let client = app.client else { return }
        do {
            try await client.cancelHomeHold(wait.waitId)
        } catch {
            if app.isCurrent(client) { app.toast = app.todo.t("executionDetailCopy.stopFailed") }
        }
        await read()
    }
}

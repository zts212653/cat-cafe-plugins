import CatCafeKit
import SwiftUI

/// Opens something from the conversation behind the low panel, once the panel has made room. Anywhere else, at once.
struct LeavePanel {
    var run: (@escaping () -> Void) -> Void = { open in open() }
    func callAsFunction(then open: @escaping () -> Void) { run(open) }
}

extension EnvironmentValues {
    @Entry var leavePanel = LeavePanel()
}

/// How big he reads and what is behind the pages, set while the conversation shows above the panel: it is not dimmed
/// and still scrolls. The same settings as in Settings, for every conversation on this phone.
struct LookPanel: View {
    @Environment(AppModel.self) private var app
    @Environment(\.dismiss) private var dismiss
    var onBack: () -> Void
    @State private var height: CGFloat = 300

    var body: some View {
        let background = app.background
        VStack(alignment: .leading, spacing: 14) {
            HStack(spacing: 0) {
                Button(action: onBack) {
                    Image(systemName: "chevron.left").font(.body.weight(.semibold)).foregroundStyle(Palette.ink)
                        .frame(width: 44, height: 44).contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel(app.todo.t("backgroundCopy.back"))
                .accessibilityIdentifier("lookBack")
                VStack(spacing: 1) {
                    Text(app.todo.mobileText("mobile.look.title")).font(.headline).foregroundStyle(Palette.ink)
                    Text(app.todo.mobileText("mobile.look.everywhere")).font(.footnote).foregroundStyle(Palette.muted)
                }
                .lineLimit(1)
                .minimumScaleFactor(0.85)
                .frame(maxWidth: .infinity)
                Button("完成") { dismiss() }
                    .frame(minWidth: 44, minHeight: 44)
                    .accessibilityIdentifier("lookDone")
            }
            .barTextSize()
            TextSizeSlider()
            if background.macHasBackgrounds != false {
                ScrollView(.horizontal) {
                    HStack(alignment: .top, spacing: 10) {
                        ForEach(BackgroundTile.all(background, app: app)) { $0.frame(width: 68) }
                    }
                    .padding(.horizontal, 16)
                }
                .scrollIndicators(.hidden)
                .padding(.horizontal, -16)
                .barTextSize()
                if background.image != nil { BackgroundOpacity().barTextSize() }
            }
        }
        .padding(.horizontal, 16)
        .padding(.top, 14)
        .padding(.bottom, 10)
        .fixedSize(horizontal: false, vertical: true)
        .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { height = $0 }
        .frame(maxHeight: .infinity, alignment: .top)
        .presentationDetents([.height(height)])
        .presentationBackgroundInteraction(.enabled)
        .presentationDragIndicator(.visible)
        .presentationBackground(Palette.surface1)
        .task { await background.refresh(app.client) }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("lookPanel")
    }
}

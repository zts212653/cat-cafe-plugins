import CatCafeKit
import SwiftUI
import UIKit

/// What a tap on a file link in a reply shows: the file, its path, that it opens on the desktop, and the desktop's
/// 「Copy path」, so he can hand it on. The desktop opens the file in its workspace; the phone has none.
struct WorkspacePathSheet: View {
    @Environment(AppModel.self) private var app
    let path: WorkspacePath
    @State private var copied = false
    @State private var height: CGFloat = 220

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 12) {
                Label {
                    Text(verbatim: path.name).font(.headline).foregroundStyle(Palette.ink)
                } icon: {
                    Image(systemName: path.isDirectory ? "folder" : "doc.text").foregroundStyle(Palette.muted)
                }
                .padding(.top, 24)
                Text(verbatim: path.reference)
                    .font(.footnote.monospaced())
                    .foregroundStyle(Palette.body)
                    .textSelection(.enabled)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("workspacePathReference")
                Text(app.todo.mobileText("mobile.workspacePath.note"))
                    .font(.subheadline)
                    .foregroundStyle(Palette.muted)
                    .fixedSize(horizontal: false, vertical: true)
                Button {
                    UIPasteboard.general.string = path.reference
                    copied = true
                } label: {
                    Label(
                        app.todo.t(copied ? "clipboardCopy.copied" : "composerContextCopy.copyPath"),
                        systemImage: copied ? "checkmark" : "doc.on.doc"
                    )
                    .font(.body.weight(.medium))
                    .frame(maxWidth: .infinity, minHeight: 44)
                }
                .buttonStyle(.bordered)
                .tint(Palette.primaryActive)
                .accessibilityIdentifier("workspacePathCopy")
            }
            .padding(.horizontal, 20)
            .padding(.bottom, 12)
            .onGeometryChange(for: CGFloat.self, of: \.size.height) { height = $0 }
        }
        .scrollBounceBehavior(.basedOnSize)
        .presentationDetents([.height(height)])
        .presentationDragIndicator(.visible)
        .presentationBackground(Palette.surface1)
    }
}

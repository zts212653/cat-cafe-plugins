import CatCafeKit
import SwiftUI

/// Settings on their own, from the gear at the bottom of the drawer.
struct SettingsSheet: View {
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack { SettingsPage { dismiss() } }
            .presentationDetents([.large])
            .presentationDragIndicator(.visible)
            .presentationBackground(Palette.surface1)
    }
}

/// How he reads, the Mac and Watch pairings, the lines to the Mac, and read-only unsent drafts from earlier pairings.
/// The page about a conversation opens it too, one step in, and back leads there.
struct SettingsPage: View {
    @Environment(AppModel.self) private var app
    var onDone: () -> Void
    @State private var confirmUnpair = false

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                TextSizeSection()
                BackgroundSection()
                macSection
                if app.linesShown { LinesSection() }
                EarlierPairingSection()
            }
            .padding(.horizontal, 16)
            .padding(.top, 12)
            .padding(.bottom, 30)
        }
        .pageBackground()
        .onAppear { app.refreshEarlier() }
        .navigationTitle("设置")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Button("完成", action: onDone).accessibilityIdentifier("settingsDone")
            }
        }
        .toast(Bindable(app).toast)
        .confirmationDialog("和这台 Mac 断开？", isPresented: $confirmUnpair, titleVisibility: .visible) {
            Button("断开并重新配对", role: .destructive) {
                if app.disconnect() { onDone() }
            }
        } message: {
            Text("断开后要重新扫 Mac 上的配对码。还没发到 Mac 的草稿、消息和图片留在手机上：重新连上同一台 Mac 后原样还在，换了 Mac 也能在「设置」里看到。")
        }
    }

    private var macSection: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("连接与设备")
                .font(Fonts.section)
                .foregroundStyle(Palette.muted)
                .padding(.horizontal, 4)

            HStack {
                VStack(alignment: .leading, spacing: 2) {
                    Text(app.paired?.endpoint.displayName ?? "Mac")
                        .font(.subheadline.weight(.medium))
                        .foregroundStyle(Palette.ink)
                        .lines(1)
                    if let host = app.paired?.endpoint.tunnelHost ?? app.paired?.endpoint.host {
                        Text(host)
                            .font(.footnote)
                            .foregroundStyle(Palette.faint)
                            .lines(1)
                    }
                }
                Spacer()
                Button("重新配对") { confirmUnpair = true }
                    .font(.subheadline.weight(.medium))
                    .foregroundStyle(Palette.primaryActive)
                    .accessibilityIdentifier("macRepair")
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 12)
            .background(Palette.canvas, in: RoundedRectangle(cornerRadius: 12))
            .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(Palette.hairline))

            if app.watchInstalled || app.watchAsked {
                HStack {
                    Text(app.watchAsked ? "Apple Watch 连不上" : "Apple Watch")
                        .font(.subheadline)
                        .foregroundStyle(Palette.ink)
                        .lines(1)
                    Spacer()
                    Button("重新配对") { Task { await app.connectWatch() } }
                        .font(.subheadline.weight(.medium))
                        .foregroundStyle(Palette.primaryActive)
                        .accessibilityIdentifier("watchRepair")
                }
                .padding(.horizontal, 14)
                .padding(.vertical, 12)
                .background(Palette.canvas, in: RoundedRectangle(cornerRadius: 12))
                .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(Palette.hairline))
            }
        }
    }
}

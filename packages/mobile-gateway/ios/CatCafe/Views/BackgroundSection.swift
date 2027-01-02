import CatCafeKit
import SwiftUI

/// Settings: the picture behind the pages and how strongly it shows, in the desktop's words. The settings page itself
/// stands on it, so the slider shows what it does as it moves.
struct BackgroundSection: View {
    @Environment(AppModel.self) private var app

    private let columns = [GridItem(.adaptive(minimum: 92), spacing: 10, alignment: .top)]

    var body: some View {
        let background = app.background
        if background.macHasBackgrounds != false {
            VStack(alignment: .leading, spacing: 8) {
                Text(app.todo.t("backgroundCopy.title"))
                    .font(Fonts.section)
                    .foregroundStyle(Palette.muted)
                    .padding(.horizontal, 4)
                VStack(alignment: .leading, spacing: 12) {
                    LazyVGrid(columns: columns, alignment: .leading, spacing: 12) {
                        ForEach(BackgroundTile.all(background, app: app)) { $0 }
                    }
                    if background.failed {
                        HStack(spacing: 8) {
                            Text(app.todo.t("backgroundCopy.loadFailed")).font(.subheadline).foregroundStyle(Palette.criticalText)
                            Button(app.todo.t("backgroundCopy.retry")) { Task { await background.refresh(app.client) } }
                                .font(.subheadline)
                        }
                        .accessibilityElement(children: .contain)
                        .accessibilityIdentifier("backgroundLoadFailed")
                    }
                    if background.image != nil {
                        Divider()
                        BackgroundOpacity()
                    }
                }
                .padding(14)
                .background(Palette.canvas, in: RoundedRectangle(cornerRadius: 12))
                .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(Palette.hairline))
            }
            .task { await background.refresh(app.client) }
        }
    }
}

/// One thing the pages can stand on: a small picture of it and its name.
struct BackgroundTile: View, Identifiable {
    @Environment(AppModel.self) private var app
    let label: String
    let url: String?
    let choice: BackgroundChoice
    let id: String

    /// The desktop's own, none, then each picture the Mac offers.
    @MainActor static func all(_ background: BackgroundSetting, app: AppModel) -> [BackgroundTile] {
        [BackgroundTile(label: app.todo.mobileText("mobile.background.desktop"), url: background.offer?.desktop?.url,
                        choice: .desktop, id: "backgroundChoiceDesktop"),
         BackgroundTile(label: app.todo.t("backgroundCopy.none"), url: nil, choice: .none, id: "backgroundChoiceNone")]
            + (background.offer?.choices ?? []).map { offered in
                BackgroundTile(label: app.todo.t("backgroundCopy.\(offered.key)"), url: offered.url,
                               choice: .picture(offered.url), id: "backgroundChoice-\(offered.key)")
            }
    }

    var body: some View {
        let background = app.background
        let selected = background.choice == choice
        return Button {
            background.choose(choice, client: app.client)
        } label: {
            VStack(spacing: 6) {
                RoundedRectangle(cornerRadius: 10, style: .continuous)
                    .fill(Palette.surface1)
                    .overlay {
                        if let url, let thumbnail = background.thumbnails[url] {
                            Image(uiImage: thumbnail).resizable().scaledToFill()
                        }
                    }
                    .aspectRatio(3 / 4, contentMode: .fit)
                    .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                    .overlay(
                        RoundedRectangle(cornerRadius: 10, style: .continuous)
                            .strokeBorder(selected ? Palette.primary : Palette.hairline, lineWidth: selected ? 2 : 1)
                    )
                Text(label)
                    .font(.footnote.weight(selected ? .semibold : .regular))
                    .foregroundStyle(selected ? Palette.ink : Palette.muted)
                    .lines(2)
                    .multilineTextAlignment(.center)
            }
            .frame(maxWidth: .infinity)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
        .accessibilityAddTraits(selected ? .isSelected : [])
        .accessibilityIdentifier(id)
        .task(id: url) {
            if let url { await background.thumbnail(url, client: app.client) }
        }
    }
}

/// How strongly the picture shows, and a word when that makes the quietest text hard to read.
struct BackgroundOpacity: View {
    @Environment(AppModel.self) private var app

    var body: some View {
        let background = app.background
        VStack(alignment: .leading, spacing: 6) {
            RowOrColumn(spacing: 12) {
                Text(app.todo.t("backgroundCopy.opacity")).font(.body).foregroundStyle(Palette.ink)
                HStack(spacing: 10) {
                    Slider(value: Binding(get: { background.opacity }, set: { background.setOpacity($0) }),
                           in: 0...BackgroundReadability.most, step: 0.01)
                        .tint(Palette.primary)
                        .accessibilityLabel(app.todo.t("backgroundCopy.opacity"))
                        .accessibilityValue("\(Int((background.opacity * 100).rounded()))%")
                        .accessibilityIdentifier("backgroundOpacity")
                    Text(verbatim: "\(Int((background.opacity * 100).rounded()))%")
                        .font(.subheadline.monospacedDigit())
                        .foregroundStyle(Palette.muted)
                        .frame(minWidth: 40, alignment: .trailing)
                }
            }
            // Only when it matters: past this, the quietest text on the pages is hard to read.
            if background.opacity > background.readable {
                Text(app.todo.t("backgroundCopy.warning"))
                    .font(.footnote)
                    .foregroundStyle(Palette.warningText)
                    .accessibilityIdentifier("backgroundWarning")
            }
        }
    }
}

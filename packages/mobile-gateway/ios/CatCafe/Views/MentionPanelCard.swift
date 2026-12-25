import CatCafeKit
import SwiftUI
import UIKit

/// The `@` panel: the desktop's picker in the phone's layout. 「本对话」 on top and sliding sideways, the families in two
/// columns with their color bars and stars, 「快捷」 below them; typing after `@` turns it into the desktop's ranked
/// list. A tap inserts; a long press shows the cat's introduction, which the desktop shows in its bottom bar.
struct MentionPanelCard: View {
    @Environment(\.dynamicTypeSize) private var typeSize
    let content: MentionPanelContent
    /// The most height the card may take; the composer works it out from what the screen has left. Never above 320.
    var maxHeight: CGFloat = 320
    var onOpen: () -> Void = {}
    var onSelect: (MentionPanelItem) -> Void
    /// The search header: one line of footnote and its padding, growing with the text size. A set height rather than a
    /// measured one, so the card fits its budget from the first frame.
    @ScaledMetric(relativeTo: .footnote) private var searchHeaderHeight: CGFloat = 32

    var body: some View {
        let height = min(320, maxHeight)
        // The header stays above the results while it leaves them a tap target's height; below that the results take it
        // all. Either way the card is never taller than `height`.
        let showsHeader = content.mode == .search && height - searchHeaderHeight >= 44
        VStack(alignment: .leading, spacing: 0) {
            if showsHeader { searchHeader }
            ScrollView {
                if content.flatItems.isEmpty {
                    emptyState
                } else if content.mode == .browse && content.layout == .matrix {
                    matrix
                } else {
                    list
                }
            }
            .frame(maxHeight: max(0, height - (showsHeader ? searchHeaderHeight : 0)))
            .fixedSize(horizontal: false, vertical: true)
        }
        .background(Palette.canvas, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
        .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(Palette.hairlineStrong))
        .shadow(color: Color(red: 60 / 255, green: 40 / 255, blue: 20 / 255, opacity: 0.14), radius: 14, y: 4)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("mentionPopup")
        .onAppear(perform: onOpen)
    }

    // MARK: - Browse

    private var matrix: some View {
        VStack(alignment: .leading, spacing: 0) {
            if !content.inThreadBar.isEmpty {
                HStack(spacing: 8) {
                    Text("本对话").font(.footnote.weight(.medium)).foregroundStyle(Palette.muted)
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 6) {
                            ForEach(content.inThreadBar) { item in option(item) { chip(item) } }
                        }
                    }
                }
                .padding(.horizontal, 12)
                .padding(.vertical, 8)
                .background(Palette.surface2.opacity(0.5))
                Divider().overlay(Palette.hairline)
            }
            VStack(alignment: .leading, spacing: 10) {
                ForEach(content.groups) { family($0) }
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 10)
            if !content.pluginItems.isEmpty || !content.groupItems.isEmpty {
                Divider().overlay(Palette.hairline)
                FlowLayout(spacing: 6) {
                    Text("快捷").font(.footnote).foregroundStyle(Palette.muted).padding(.vertical, 4)
                    ForEach(content.pluginItems + content.groupItems) { item in option(item) { quick(item) } }
                }
                .padding(.horizontal, 12)
                .padding(.vertical, 8)
            }
        }
    }

    private func family(_ group: MentionFamilyGroup) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 6) {
                Capsule().fill(Self.color(group.accentColor)).frame(width: 2.5, height: 14)
                Text(group.shortLabel).font(.footnote.weight(.medium)).foregroundStyle(Palette.muted)
            }
            .accessibilityElement(children: .combine)
            .accessibilityIdentifier("mentionFamily-\(group.familyKey)")
            // Half the screen holds no name once the text is large.
            LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 6), count: typeSize.isAccessibilitySize ? 1 : 2), spacing: 6) {
                ForEach(group.members) { item in option(item) { card(item) } }
            }
        }
    }

    private func chip(_ item: MentionPanelItem) -> some View {
        HStack(spacing: 5) {
            avatar(item, size: 20)
            Text(item.shortName).font(.footnote.weight(.semibold)).foregroundStyle(Palette.ink).lineLimit(1)
            if !item.subtitle.isEmpty {
                Text(item.subtitle).font(.footnote).foregroundStyle(Palette.muted).lineLimit(1).frame(maxWidth: 84)
            }
        }
        .padding(.leading, 3)
        .padding(.trailing, 8)
        .padding(.vertical, 3)
        .background(Palette.canvas, in: Capsule())
        .overlay(Capsule().strokeBorder(Palette.hairline))
    }

    private func card(_ item: MentionPanelItem) -> some View {
        HStack(spacing: 8) {
            avatar(item, size: 26)
            VStack(alignment: .leading, spacing: 2) {
                HStack(spacing: 3) {
                    Text(item.shortName).font(.subheadline.weight(.semibold)).foregroundStyle(Palette.ink).lineLimit(1)
                    if item.isStarred { Text("★").font(.footnote).foregroundStyle(Palette.primary) }
                    if item.isCloud {
                        Image(systemName: "cloud.fill").font(.footnote).imageScale(.small).foregroundStyle(Palette.info)
                            .accessibilityLabel(item.providerLabel ?? String(ui: "云端"))
                    }
                }
                if !item.subtitle.isEmpty {
                    Text(item.subtitle).font(.footnote).foregroundStyle(Palette.muted).lineLimit(1)
                }
            }
            Spacer(minLength: 0)
        }
        .padding(.horizontal, 8)
        .padding(.vertical, 6)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Palette.surface2.opacity(0.55), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(Palette.hairline))
    }

    private func quick(_ item: MentionPanelItem) -> some View {
        HStack(spacing: 4) {
            if item.isPlugin { MentionPluginIconView(icon: item.pluginIcon, size: 14) }
            Text(item.shortName)
            if item.isGroup && !item.subtitle.isEmpty { Text("· \(item.subtitle)").foregroundStyle(Palette.faint) }
        }
        .font(.footnote)
        .foregroundStyle(Palette.body)
        .padding(.horizontal, 8)
        .padding(.vertical, 4)
        .background(Palette.surface2.opacity(0.5), in: RoundedRectangle(cornerRadius: 8, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 8, style: .continuous).strokeBorder(Palette.hairline))
    }

    // MARK: - Search and the short list

    private var searchHeader: some View {
        HStack(spacing: 8) {
            Text("匹配 @\(content.query)").fontWeight(.medium).foregroundStyle(Palette.body).lineLimit(1)
            Spacer(minLength: 4)
            Text("小名 · 拼音首字母 · 型号").foregroundStyle(Palette.faint).lineLimit(1)
        }
        .font(.footnote)
        .padding(.horizontal, 12)
        .frame(height: searchHeaderHeight)
        .overlay(alignment: .bottom) { Divider().overlay(Palette.hairline) }
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("mentionSearchHeader")
    }

    private var emptyState: some View {
        VStack(alignment: .leading, spacing: 3) {
            Text("没有匹配的成员或插件").font(.subheadline).foregroundStyle(Palette.muted)
            Text("试试小名、拼音首字母（如 ng / xty）或型号数字").font(.footnote).foregroundStyle(Palette.faint)
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityIdentifier("mentionEmpty")
    }

    private var list: some View {
        VStack(spacing: 2) {
            ForEach(content.flatItems) { item in option(item) { row(item) } }
        }
        .padding(6)
    }

    private func row(_ item: MentionPanelItem) -> some View {
        HStack(spacing: 10) {
            avatar(item, size: 28)
            VStack(alignment: .leading, spacing: 2) {
                HStack(spacing: 6) {
                    Text(item.kind == .member ? item.fullName : item.label)
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(item.kind == .member ? Self.color(item.color) : Palette.body)
                        .lineLimit(1)
                        .layoutPriority(1)
                    if item.kind == .member && !item.subtitle.isEmpty {
                        Text(item.subtitle).font(.footnote).foregroundStyle(Palette.muted).lineLimit(1)
                    }
                    if let badge = item.matchBadge { tag(badge) }
                    if item.inThreadRank != nil { tag(String(ui: "本对话"), accent: true) }
                }
                if !item.desc.isEmpty {
                    Text(item.desc).font(.footnote).foregroundStyle(Palette.muted).lineLimit(1)
                }
            }
            Spacer(minLength: 0)
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 7)
        .contentShape(Rectangle())
    }

    private func tag(_ text: String, accent: Bool = false) -> some View {
        Text(text)
            .font(.footnote.weight(.medium))
            .foregroundStyle(accent ? Palette.primaryActive : Palette.body)
            .padding(.horizontal, 5)
            .padding(.vertical, 1.5)
            .background(accent ? Palette.primarySoft : Palette.surface2, in: RoundedRectangle(cornerRadius: 5, style: .continuous))
            .fixedSize()
    }

    // MARK: - Every choice

    /// A tap inserts; a long press shows the introduction card, with 「插入」 under it.
    private func option<Face: View>(_ item: MentionPanelItem, @ViewBuilder label: () -> Face) -> some View {
        let handle = item.insert.trimmingCharacters(in: .whitespaces)
        return Button { onSelect(item) } label: { label() }
            .buttonStyle(.plain)
            .accessibilityIdentifier("mentionOption-\(handle)")
            .contextMenu {
                Button { onSelect(item) } label: { Label("插入 \(handle)", systemImage: "at") }
            } preview: {
                MentionIntroCard(item: item)
            }
    }

    @ViewBuilder private func avatar(_ item: MentionPanelItem, size: CGFloat) -> some View {
        if item.isGroup {
            Image(systemName: "person.2.fill")
                .resizable().scaledToFit()
                .padding(size * 0.24)
                .foregroundStyle(Palette.muted)
                .frame(width: size, height: size)
                .background(Palette.surface2, in: Circle())
        } else if item.isPlugin {
            MentionPluginIconView(icon: item.pluginIcon, size: size)
        } else {
            AvatarView(cat: CatRef(id: item.targetId, name: item.shortName, model: item.subtitle,
                                   avatarUrl: "/v1/avatars/\(item.targetId)"), size: size, ring: false)
        }
    }

    /// Catalog colors are `#RRGGBB`; anything else (the desktop's CSS variables for groups) reads as body text.
    static func color(_ css: String) -> Color {
        let hex = css.hasPrefix("#") ? String(css.dropFirst()) : ""
        guard hex.count == 6, let value = UInt32(hex, radix: 16) else { return Palette.body }
        return Color(hex: value)
    }
}

/// A plugin's icon as the desktop's `PluginTargetIcon` draws it. An image on the host's uploads (an address avatar) comes
/// through the gateway's picture route like a message picture; an inline `data:` image is shown as it is. A package icon
/// (`/api/plugin-manager/plugins/<id>/icon`, usually SVG) is not served to the phone, so it and the named glyphs show the
/// closest SF Symbol.
private struct MentionPluginIconView: View {
    @Environment(AppModel.self) private var app
    let icon: MentionPluginIcon?
    let size: CGFloat

    var body: some View {
        let picture = Self.picturePath(icon)
        Group {
            if let image = Self.inlineImage(icon) {
                Image(uiImage: image).resizable().scaledToFill()
            } else if let picture, case .loaded(let image)? = app.pictures.state(for: picture) {
                Image(uiImage: image).resizable().scaledToFill()
            } else {
                Self.glyph(icon).resizable().scaledToFit().padding(size * 0.2).foregroundStyle(Palette.body)
            }
        }
        .frame(width: size, height: size)
        .background(Palette.surface2)
        .clipShape(RoundedRectangle(cornerRadius: size > 20 ? 6 : 4, style: .continuous))
        .task(id: picture) { if let picture { await app.pictures.load(picture) } }
    }

    /// `/v1/media?u=/uploads/…` for an image on the host's uploads, the one kind of host file the gateway serves.
    static func picturePath(_ icon: MentionPluginIcon?) -> String? {
        guard case .image(_, let src)? = icon, src.hasPrefix("/uploads/") else { return nil }
        var parts = URLComponents()
        parts.path = "/v1/media"
        parts.queryItems = [URLQueryItem(name: "u", value: src)]
        return parts.string
    }

    static func inlineImage(_ icon: MentionPluginIcon?) -> UIImage? {
        guard case .image(_, let src)? = icon, src.hasPrefix("data:image/"), let comma = src.firstIndex(of: ","),
              src[..<comma].hasSuffix(";base64"),
              let data = Data(base64Encoded: String(src[src.index(after: comma)...])) else { return nil }
        return UIImage(data: data)
    }

    static func glyph(_ icon: MentionPluginIcon?) -> Image {
        let symbols = ["blocks": "square.grid.2x2", "puzzle": "puzzlepiece.extension", "bot": "cpu", "globe": "globe",
                       "mail": "envelope", "calendar": "calendar", "music": "music.note", "image": "photo", "book": "book"]
        if case .named(let name)? = icon, let symbol = symbols[name] { return Image(systemName: symbol) }
        return Image(systemName: "puzzlepiece.extension")
    }
}

/// What the desktop's bottom bar says about a cat, shown on a long press: name, model and introduction.
private struct MentionIntroCard: View {
    let item: MentionPanelItem

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 10) {
                Circle().fill(MentionPanelCard.color(item.color)).frame(width: 8, height: 8)
                VStack(alignment: .leading, spacing: 2) {
                    Text(item.fullName).font(.headline).foregroundStyle(Palette.ink)
                    if !item.subtitle.isEmpty {
                        Text(item.subtitle).font(.subheadline).foregroundStyle(Palette.muted)
                    }
                }
                Spacer(minLength: 0)
            }
            if item.isCloud, let provider = item.providerLabel {
                Label(provider, systemImage: "cloud.fill").font(.footnote).foregroundStyle(Palette.infoText)
            }
            Text(item.desc.isEmpty ? item.label : item.desc)
                .font(.subheadline)
                .foregroundStyle(Palette.body)
                .fixedSize(horizontal: false, vertical: true)
        }
        .padding(16)
        .frame(width: 300, alignment: .leading)
        .background(Palette.canvas)
    }
}

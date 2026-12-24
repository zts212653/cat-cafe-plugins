import Foundation

/// A routable cat with its card, family and search fields (`PreparedCat`).
struct MentionPreparedCat {
    var item: MentionPanelItem
    var family: MentionFamily
    var fields: MentionFields
    var catalogOrder: Int
}

/// `buildPreparedCats`, `buildPluginItems` and `buildStaticAndBreedGroups` of the desktop picker.
enum MentionPrepared {
    static func cats(_ cats: [MentionCatSource], rankById: [String: Int], preferred: Set<String>) -> [MentionPreparedCat] {
        cats.enumerated().compactMap { (order, cat) -> MentionPreparedCat? in
            guard cat.available, let first = cat.mentionPatterns.first else { return nil }
            let names = MentionNames.card(cat)
            let family = MentionFamily(cat)
            let handle = first.hasPrefix("@") ? String(first.dropFirst()) : first
            let item = MentionPanelItem(
                selectionKey: "family:\(cat.id)", targetId: cat.id, kind: .member, section: .family,
                label: "@\(MentionNames.displayName(cat))", shortName: names.shortName, fullName: names.fullName,
                subtitle: names.subtitle, desc: cat.roleDescription, insert: "@\(handle) ", color: cat.color, avatar: cat.avatar,
                isCloud: cat.isCloud, providerLabel: cat.providerLabel, inThreadRank: rankById[cat.id],
                routePreferred: preferred.contains(cat.id), isLead: cat.isLead, familyKey: family.familyKey,
                breedShortLabel: family.shortLabel)
            return MentionPreparedCat(item: item, family: family, fields: fields(cat, shortName: names.shortName), catalogOrder: order)
        }
    }

    private static func fields(_ cat: MentionCatSource, shortName: String) -> MentionFields {
        let handles = [cat.id.lowercased()] + cat.mentionPatterns.flatMap { pattern -> [String] in
            let lower = pattern.lowercased()
            return lower.hasPrefix("@") ? [lower, String(lower.dropFirst())] : ["@\(lower)", lower]
        }
        let nickname = MentionText.trim(cat.nickname ?? "")
        let nicknameSegments = MentionText.segments(nickname).map { MentionText.trim($0).lowercased() }.filter { !$0.isEmpty }
        let displaySegments = MentionText.segments(cat.displayName).map { MentionText.trim($0).lowercased() }.filter { !$0.isEmpty }
        let pyName = MentionPinyin.tokens("\(cat.nickname ?? "") \(cat.displayName)")
        let pyBreed = MentionPinyin.tokens(cat.breedDisplayName ?? "")
        return MentionFields(
            nicknames: nickname.isEmpty ? [] : MentionText.unique([nickname.lowercased(), shortName.lowercased()] + nicknameSegments),
            displayNames: MentionText.unique([cat.displayName.lowercased()] + displaySegments),
            handles: MentionText.unique(handles),
            aliases: (cat.searchAliases ?? []).map { MentionText.trim($0).lowercased() }.filter { !$0.isEmpty },
            pinyinInitials: MentionText.unique(pyName.initials + pyBreed.initials),
            pinyinFulls: MentionText.unique(pyName.fulls + pyBreed.fulls),
            model: MentionText.trim([cat.variantLabel ?? "", cat.defaultModel].joined(separator: " ")).lowercased(),
            variant: MentionText.trim(cat.variantLabel ?? "").lowercased(),
            breed: MentionText.trim(cat.breedDisplayName ?? "").lowercased())
    }

    static func pluginItem(_ plugin: MentionPluginSource) -> MentionPanelItem {
        MentionPanelItem(
            selectionKey: "plugin:\(plugin.id)", targetId: plugin.id, kind: .plugin, section: .plugin,
            label: "@\(plugin.alias)", shortName: plugin.displayName, fullName: "@\(plugin.alias)", subtitle: "插件",
            desc: "插件 · \(plugin.displayName)", insert: "@\(plugin.alias) ", color: MentionPanel.groupMentionColor, avatar: "",
            isPlugin: true, pluginIcon: plugin.icon, familyKey: "plugin", breedShortLabel: "插件")
    }

    /// @thread, @all, then 「@全体<品种>」 for every breed with two or more available cats.
    static func groupItems(_ cats: [MentionCatSource]) -> [MentionPanelItem] {
        func group(_ id: String, label: String, shortName: String, subtitle: String, desc: String, color: String) -> MentionPanelItem {
            MentionPanelItem(
                selectionKey: "group:\(id)", targetId: id, kind: .group, section: .group, label: label, shortName: shortName,
                fullName: label, subtitle: subtitle, desc: desc, insert: "\(label) ", color: color, avatar: "", isGroup: true,
                familyKey: "group", breedShortLabel: "群组")
        }
        var items = [
            group("thread", label: "@thread", shortName: "@thread", subtitle: "本帖全体", desc: "本帖全体参与猫猫", color: MentionPanel.groupMentionColor),
            group("all", label: "@all", shortName: "@all", subtitle: "全体猫猫", desc: "全体猫猫", color: MentionPanel.groupMentionColor),
        ]
        var order: [String] = []
        var breeds: [String: (breedId: String, color: String, count: Int)] = [:]
        for cat in cats {
            guard let breedId = MentionText.nonEmpty(cat.breedId), cat.available else { continue }
            // The mention text is the display name, so breed records sharing it are one group.
            let name = cat.breedDisplayName ?? cat.displayName
            if breeds[name] == nil {
                order.append(name)
                breeds[name] = (breedId, cat.color, 0)
            }
            breeds[name]!.count += 1
        }
        for name in order {
            let info = breeds[name]!
            guard info.count >= 2 else { continue }
            items.append(group("breed:\(info.breedId)", label: "@全体\(name)",
                               shortName: "@全体\(MentionFamily.shortBreedLabel(name))", subtitle: "\(info.count)只",
                               desc: "\(name)全体 (\(info.count)只)", color: info.color))
        }
        return items
    }
}

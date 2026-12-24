import Foundation

/// A plugin's icon as the host sends it (`PluginIconSpec`): a named glyph, or an image file.
public enum MentionPluginIcon: Hashable, Sendable {
    case named(String)
    case image(type: String, src: String)
}

/// One cat as the desktop picker reads it (`MentionCatSource`), built from the host catalog by `MentionPanelCatalog`.
public struct MentionCatSource: Hashable, Sendable {
    public var id: String
    public var displayName: String
    public var nickname: String?
    public var variantLabel: String?
    public var breedId: String?
    public var breedDisplayName: String?
    public var mentionPatterns: [String]
    public var searchAliases: [String]?
    public var defaultModel: String
    public var avatar: String
    /// The catalog's primary color (the desktop's CSS variable resolves to it).
    public var color: String
    public var roleDescription: String
    public var isLead: Bool
    public var isCloud: Bool
    public var providerLabel: String?
    public var available: Bool

    public init(id: String, displayName: String, nickname: String? = nil, variantLabel: String? = nil,
                breedId: String? = nil, breedDisplayName: String? = nil, mentionPatterns: [String],
                searchAliases: [String]? = nil, defaultModel: String = "", avatar: String = "",
                color: String = MentionPanelCatalog.unknownColor, roleDescription: String = "", isLead: Bool = false,
                isCloud: Bool = false, providerLabel: String? = nil, available: Bool = true) {
        self.id = id
        self.displayName = displayName
        self.nickname = nickname
        self.variantLabel = variantLabel
        self.breedId = breedId
        self.breedDisplayName = breedDisplayName
        self.mentionPatterns = mentionPatterns
        self.searchAliases = searchAliases
        self.defaultModel = defaultModel
        self.avatar = avatar
        self.color = color
        self.roleDescription = roleDescription
        self.isLead = isLead
        self.isCloud = isCloud
        self.providerLabel = providerLabel
        self.available = available
    }
}

public struct MentionPluginSource: Hashable, Sendable {
    public var id: String
    public var alias: String
    public var displayName: String
    public var icon: MentionPluginIcon

    public init(id: String, alias: String, displayName: String, icon: MentionPluginIcon = .named("blocks")) {
        self.id = id
        self.alias = alias
        self.displayName = displayName
        self.icon = icon
    }
}

/// One choice in the panel (`MentionPickerItem`). `targetId` is the desktop item's `id`; `id` is its selection key,
/// unique across the panel (a cat can show both in 「本对话」 and in its family).
public struct MentionPanelItem: Hashable, Sendable, Identifiable {
    public enum Kind: String, Sendable { case member, plugin, group }
    public enum Section: String, Sendable { case inThread = "in-thread", family, plugin, group }

    public var selectionKey: String
    public var targetId: String
    public var kind: Kind
    public var section: Section
    public var flatIndex = 0
    public var label: String
    public var shortName: String
    public var fullName: String
    public var subtitle: String
    public var desc: String
    /// Text put in the composer, trailing space included (`@opus55 `).
    public var insert: String
    public var color: String
    public var avatar: String
    public var isGroup = false
    public var isPlugin = false
    public var pluginIcon: MentionPluginIcon?
    public var isCloud = false
    public var providerLabel: String?
    public var inThreadRank: Int?
    public var routePreferred = false
    public var isLead = false
    public var familyKey: String
    public var breedShortLabel: String
    public var matchReason: String?
    public var matchBadge: String?

    public var id: String { selectionKey }
    /// The desktop draws a star on the cards of the lead and of the cats this conversation is set to (`isLead || routePreferred`).
    public var isStarred: Bool { isLead || routePreferred }
}

public struct MentionFamilyGroup: Hashable, Sendable, Identifiable {
    public var familyKey: String
    public var label: String
    public var shortLabel: String
    public var accentColor: String
    public var members: [MentionPanelItem]

    public var id: String { familyKey }
}

public struct MentionPanelContent: Hashable, Sendable {
    public enum Mode: String, Sendable { case browse, search }
    public enum Layout: String, Sendable { case matrix, compact }

    public var mode: Mode
    public var layout: Layout
    public var query: String
    public var inThreadBar: [MentionPanelItem]
    public var groups: [MentionFamilyGroup]
    public var pluginItems: [MentionPanelItem]
    public var groupItems: [MentionPanelItem]
    public var flatItems: [MentionPanelItem]
}

public struct MentionPanelInput: Sendable {
    public var cats: [MentionCatSource]
    public var plugins: [MentionPluginSource]
    public var query: String
    /// Newest speaker first (`MentionPanelCatalog.inThreadCatIds`).
    public var inThreadCatIds: [String]
    /// The cats this conversation is set to (the host thread's `preferredCats`).
    public var preferredCatIds: [String]
    public var includePlugins: Bool

    public init(cats: [MentionCatSource], plugins: [MentionPluginSource] = [], query: String,
                inThreadCatIds: [String] = [], preferredCatIds: [String] = [], includePlugins: Bool = true) {
        self.cats = cats
        self.plugins = plugins
        self.query = query
        self.inThreadCatIds = inThreadCatIds
        self.preferredCatIds = preferredCatIds
        self.includePlugins = includePlugins
    }
}

/// The desktop's `@` picker (`buildMentionPickerView` in `mention-picker-model.ts`), ported so the phone shows the
/// same families, order, stars and quick items from the same host data. `MentionPanelParityTests` replays the
/// desktop's own output on a shared fixture.
public enum MentionPanel {
    public static let groupMentionColor = "var(--cafe-text-secondary)"
    static let maxInThreadBar = 6
    static let matrixMinCats = 5

    public static func build(_ input: MentionPanelInput) -> MentionPanelContent {
        let query = MentionText.trim(input.query).lowercased()
        var rankById: [String: Int] = [:]
        for (index, id) in input.inThreadCatIds.enumerated() where !id.isEmpty && rankById[id] == nil {
            rankById[id] = index
        }
        let prepared = MentionPrepared.cats(input.cats, rankById: rankById, preferred: Set(input.preferredCatIds))
        let plugins = input.includePlugins ? input.plugins.map(MentionPrepared.pluginItem) : []
        let groups = MentionPrepared.groupItems(input.cats)
        return query.isEmpty
            ? browse(prepared, plugins: plugins, groups: groups, rawQuery: input.query)
            : MentionSearch.view(prepared, plugins: plugins, groups: groups, rawQuery: input.query, query: query)
    }

    private static func browse(_ prepared: [MentionPreparedCat], plugins: [MentionPanelItem], groups: [MentionPanelItem],
                               rawQuery: String) -> MentionPanelContent {
        var familyOrder: [String] = []
        var families: [String: [MentionPreparedCat]] = [:]
        for cat in prepared {
            if families[cat.family.familyKey] == nil { familyOrder.append(cat.family.familyKey) }
            families[cat.family.familyKey, default: []].append(cat)
        }
        let hasMultiCatFamily = families.values.contains { $0.count >= 2 }
        let layout: MentionPanelContent.Layout = prepared.count >= matrixMinCats && hasMultiCatFamily ? .matrix : .compact

        var flat: [MentionPanelItem] = []
        func push(_ item: MentionPanelItem) -> MentionPanelItem {
            var indexed = item
            indexed.flatIndex = flat.count
            flat.append(indexed)
            return indexed
        }

        var bar: [MentionPanelItem] = []
        var familyGroups: [MentionFamilyGroup] = []
        if layout == .matrix {
            let speakers = prepared.filter { $0.item.inThreadRank != nil }
                .enumerated().sorted { ($0.element.item.inThreadRank!, $0.offset) < ($1.element.item.inThreadRank!, $1.offset) }
                .prefix(maxInThreadBar)
            bar = speakers.map { entry in
                var item = entry.element.item
                item.selectionKey = "in-thread:\(item.targetId)"
                item.section = .inThread
                return push(item)
            }
            var singles: [MentionPreparedCat] = []
            for key in familyOrder {
                let members = families[key]!
                guard members.count >= 2 else { singles += members; continue }
                familyGroups.append(MentionFamilyGroup(familyKey: key, label: members[0].family.label,
                                                       shortLabel: members[0].family.shortLabel,
                                                       accentColor: members[0].item.color, members: members.map { push($0.item) }))
            }
            if let first = singles.first {
                familyGroups.append(MentionFamilyGroup(familyKey: "other", label: "其他猫猫", shortLabel: "其他", accentColor: first.item.color,
                                                       members: singles.map { cat in
                                                           var item = cat.item
                                                           item.familyKey = "other"
                                                           return push(item)
                                                       }))
            }
        } else if !prepared.isEmpty {
            let ordered = prepared.sorted {
                ($0.item.inThreadRank ?? Int.max, $0.catalogOrder) < ($1.item.inThreadRank ?? Int.max, $1.catalogOrder)
            }
            familyGroups = [MentionFamilyGroup(familyKey: "all", label: "成员", shortLabel: "成员", accentColor: ordered[0].item.color,
                                               members: ordered.map { push($0.item) })]
        }
        let pluginItems = plugins.map(push)
        let groupItems = groups.map(push)
        return MentionPanelContent(mode: .browse, layout: layout, query: rawQuery, inThreadBar: bar, groups: familyGroups,
                                pluginItems: pluginItems, groupItems: groupItems, flatItems: flat)
    }
}

enum MentionSearch {
    private struct Entry {
        var item: MentionPanelItem
        var tier: Int
        var inThreadRank = Int.max
        var preferredRank = 1
        var leadRank = 1
        var order: Int
    }

    static func view(_ prepared: [MentionPreparedCat], plugins: [MentionPanelItem], groups: [MentionPanelItem],
                     rawQuery: String, query: String) -> MentionPanelContent {
        let bare = query.hasPrefix("@") ? String(query.dropFirst()) : query
        var entries: [Entry] = []
        for cat in prepared {
            guard let match = MentionScoring.score(query, cat.fields) else { continue }
            var item = cat.item
            item.selectionKey = "search:\(item.targetId)"
            item.matchReason = match.reason
            item.matchBadge = match.badge
            entries.append(Entry(item: item, tier: match.tier, inThreadRank: item.inThreadRank ?? Int.max,
                                 preferredRank: item.routePreferred ? 0 : 1, leadRank: item.isLead ? 0 : 1, order: cat.catalogOrder))
        }
        for (offset, plugin) in plugins.enumerated() {
            let py = MentionPinyin.tokens(plugin.shortName)
            let handle = plugin.label.lowercased()
            let fields = MentionFields(displayNames: [plugin.shortName.lowercased(), plugin.desc.lowercased()],
                                       handles: [handle, handle.hasPrefix("@") ? String(handle.dropFirst()) : handle],
                                       pinyinInitials: py.initials, pinyinFulls: py.fulls)
            guard let match = MentionScoring.score(query, fields) else { continue }
            var item = plugin
            item.selectionKey = "search:plugin:\(plugin.targetId)"
            item.matchReason = match.reason
            item.matchBadge = "插件"
            entries.append(Entry(item: item, tier: match.tier, order: prepared.count + offset))
        }
        for (offset, group) in groups.enumerated() {
            let py = MentionPinyin.tokens(group.fullName)
            let searchable = ([group.targetId, group.label, group.desc] + py.initials + py.fulls).joined(separator: " ").lowercased()
            guard MentionText.includes(searchable, bare) else { continue }
            let isExact = group.targetId.lowercased() == bare || group.label.lowercased() == query
            var item = group
            item.selectionKey = "search:group:\(group.targetId)"
            item.matchReason = isExact ? "exact" : "breed"
            item.matchBadge = "群组"
            entries.append(Entry(item: item, tier: isExact ? 0 : 3, order: prepared.count + plugins.count + offset))
        }
        let ranked = entries.enumerated().sorted { a, b in
            let l = a.element, r = b.element
            return (l.tier, l.inThreadRank, l.preferredRank, l.leadRank, l.order, a.offset)
                < (r.tier, r.inThreadRank, r.preferredRank, r.leadRank, r.order, b.offset)
        }
        let flat = ranked.enumerated().map { index, entry in
            var item = entry.element.item
            item.flatIndex = index
            return item
        }
        return MentionPanelContent(mode: .search, layout: .compact, query: rawQuery, inThreadBar: [], groups: [],
                                pluginItems: flat.filter { $0.kind == .plugin }, groupItems: flat.filter { $0.kind == .group },
                                flatItems: flat)
    }
}

public extension MentionPanelContent {
    /// Without `@thread`, for a conversation that does not exist yet.
    func withoutThreadGroup() -> MentionPanelContent {
        let keep: (MentionPanelItem) -> Bool = { !($0.kind == .group && $0.targetId == "thread") }
        var copy = self
        copy.groupItems = groupItems.filter(keep)
        copy.flatItems = flatItems.filter(keep)
        return copy
    }
}

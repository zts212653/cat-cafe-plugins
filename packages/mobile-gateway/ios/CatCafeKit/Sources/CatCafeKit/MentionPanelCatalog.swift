import Foundation

/// One address the host's plugins answer to (`GET /v1/plugins/mention-targets` → `/api/plugin-manager/addressed-targets`).
public struct MentionPluginTarget: Decodable, Hashable, Sendable {
    public var id: String
    public var alias: String
    public var displayName: String
    public var icon: JSONValue?
}

public struct MentionPluginTargetsResponse: Decodable, Sendable {
    public var targets: [MentionPluginTarget]
}

public struct CatOrderResponse: Decodable, Sendable {
    public var catOrder: [String]

    enum CodingKeys: String, CodingKey { case catOrder }

    public init(from decoder: Decoder) throws {
        let raw = try decoder.container(keyedBy: CodingKeys.self).decodeIfPresent([JSONValue].self, forKey: .catOrder) ?? []
        catOrder = raw.compactMap(\.stringValue)
    }
}

/// Turns what the desktop reads into the panel's input, the way the desktop does: `normalizeCats` and
/// `sortCatsByOrder` in `useCatData.ts`, `toMentionCatSources` and the plugin mapping in `chat-input-options.ts`,
/// `extractInThreadCatIds` in `mention-picker-model.ts`.
public enum MentionPanelCatalog {
    /// `UNKNOWN_CAT_COLOR.primary`.
    public static let unknownColor = "#9B7EBD"
    private static let cloudProviders = [("openai-chatgpt-pro", "via ChatGPT Pro")]

    /// The host catalog (`GET /v1/cats/metadata`) in the desktop's order (`GET /v1/config/cat-order`).
    public static func cats(_ catalog: [HostCatMetadata], catOrder: [String]) -> [MentionCatSource] {
        sortedByOrder(catalog, catOrder: catOrder).map(source)
    }

    /// `sortCatsByOrder`: the ids in `catOrder` first, in that order, then the rest as the catalog lists them.
    static func sortedByOrder(_ cats: [HostCatMetadata], catOrder: [String]) -> [HostCatMetadata] {
        if catOrder.isEmpty { return cats }
        var byId: [String: HostCatMetadata] = [:]
        for cat in cats { byId[cat.id] = cat }
        var pinned: [HostCatMetadata] = [], pinnedIds = Set<String>()
        for id in catOrder where !pinnedIds.contains(id) {
            guard let cat = byId[id] else { continue }
            pinned.append(cat)
            pinnedIds.insert(id)
        }
        return pinned + cats.filter { !pinnedIds.contains($0.id) }
    }

    static func source(_ cat: HostCatMetadata) -> MentionCatSource {
        let provider = cat.provider.flatMap { p in cloudProviders.first { p.hasPrefix($0.0) }?.1 }
        return MentionCatSource(
            id: cat.id,
            displayName: cat.displayName ?? cat.id,
            nickname: cat.nickname,
            variantLabel: cat.variantLabel,
            breedId: cat.breedId,
            breedDisplayName: cat.breedDisplayName,
            mentionPatterns: cat.mentionPatterns ?? [],
            searchAliases: MentionText.nonEmpty(cat.name).map { [$0] },
            defaultModel: cat.defaultModel ?? "",
            avatar: cat.avatar ?? "",
            color: cat.color.map { $0["primary"]?.stringValue ?? "" } ?? unknownColor,
            roleDescription: cat.roleDescription ?? "",
            isLead: cat.roster?["lead"]?.boolValue == true,
            isCloud: provider != nil,
            providerLabel: provider,
            available: cat.roster?["available"]?.boolValue != false)
    }

    public static func plugins(_ targets: [MentionPluginTarget]) -> [MentionPluginSource] {
        targets.map { target in
            let icon: MentionPluginIcon
            if let name = target.icon?.stringValue {
                icon = .named(name)
            } else if let type = target.icon?["type"]?.stringValue, let src = target.icon?["src"]?.stringValue {
                icon = .image(type: type, src: src)
            } else {
                icon = .named("blocks")
            }
            return MentionPluginSource(id: target.id, alias: target.alias, displayName: target.displayName, icon: icon)
        }
    }

    /// Cats who wrote in the loaded messages, newest first, each once.
    public static func inThreadCatIds(_ messages: [Message]) -> [String] {
        var seen = Set<String>(), ordered: [String] = []
        for message in messages.reversed() {
            guard let id = MentionText.nonEmpty(MentionText.trim(message.author.catId ?? "")), seen.insert(id).inserted else { continue }
            ordered.append(id)
        }
        return ordered
    }
}

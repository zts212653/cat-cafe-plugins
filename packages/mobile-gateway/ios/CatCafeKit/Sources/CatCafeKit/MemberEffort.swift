import Foundation

/// How hard one cat thinks in one conversation, as the host's list has it (`GET /v1/conversations/:id/efforts`).
public struct MemberEffort: Decodable, Hashable, Sendable, Identifiable {
    public let catId: String
    public let displayName: String?
    /// The levels the cat's model takes, lowest first.
    public let options: [String]
    /// The level set here; nil while the cat runs at its own.
    public let override: String?
    public let inherited: String
    /// What its next run uses.
    public let effective: String
    public let isParticipant: Bool
    /// What the cat set for its own next run only; a pick here takes its place.
    public let next: String?

    public var id: String { catId }

    private enum Keys: CodingKey { case catId, displayName, options, override, inherited, effective, isParticipant, nextEffort }
    private struct Next: Decodable { let effort: String }

    public init(catId: String, displayName: String? = nil, options: [String], override: String? = nil, inherited: String,
                effective: String? = nil, isParticipant: Bool = true, next: String? = nil) {
        self.catId = catId
        self.displayName = displayName
        self.options = options
        self.override = override
        self.inherited = inherited
        self.effective = effective ?? override ?? inherited
        self.isParticipant = isParticipant
        self.next = next
    }

    public init(from decoder: Decoder) throws {
        let row = try decoder.container(keyedBy: Keys.self)
        let inherited = try row.decodeIfPresent(String.self, forKey: .inherited) ?? ""
        let chosen = try row.decodeIfPresent(String.self, forKey: .override)
        self.init(catId: try row.decode(String.self, forKey: .catId),
                  displayName: try row.decodeIfPresent(String.self, forKey: .displayName),
                  options: try row.decodeIfPresent([String].self, forKey: .options) ?? [],
                  override: chosen,
                  inherited: inherited,
                  effective: try row.decodeIfPresent(String.self, forKey: .effective),
                  isParticipant: try row.decodeIfPresent(Bool.self, forKey: .isParticipant) ?? false,
                  next: try row.decodeIfPresent(Next.self, forKey: .nextEffort)?.effort)
    }

    /// What it runs at next, the cat's own pick for that run included: a level he set here stands over it.
    public var upcoming: String { override == nil ? next ?? effective : effective }

    /// What he can pick from. A level of its own that is not among its model's still has a place to go back to.
    public var levels: [String] { (options.contains(inherited) ? [] : [inherited]) + options }

    /// What picking `level` sends: its own level is no setting at all, so the cat follows its own again.
    public func request(for level: String) -> String? { level == inherited ? nil : level }

    /// The row as it will be once the host has `level`.
    public func choosing(_ level: String) -> MemberEffort {
        MemberEffort(catId: catId, displayName: displayName, options: options, override: request(for: level),
                     inherited: inherited, effective: level, isParticipant: isParticipant)
    }

    /// `xhigh` is written `XHigh`, as the cats' own apps do; any other level with a capital.
    public static func title(_ level: String) -> String {
        level == "xhigh" ? "XHigh" : level.prefix(1).uppercased() + level.dropFirst()
    }

    /// Builds effort rows for a prospective new conversation from host cat metadata (`GET /v1/cats/metadata`)
    /// and any locally chosen draft overrides (`memberEfforts`), mirroring desktop `DraftEffort`.
    public static func draftRows(from cats: [HostCatMetadata], chosen: [String: String]) -> [MemberEffort] {
        cats.compactMap { cat in
            guard let settings = cat.efforts, !settings.options.isEmpty else { return nil }
            let raw = chosen[cat.id]
            let validOverride: String? = if let raw, raw != settings.inherited, settings.options.contains(raw) {
                raw
            } else {
                nil
            }
            return MemberEffort(
                catId: cat.id,
                displayName: cat.label,
                options: settings.options,
                override: validOverride,
                inherited: settings.inherited,
                effective: validOverride ?? settings.inherited,
                isParticipant: false
            )
        }
    }

    /// Cleans a draft `memberEfforts` map before sending `POST /v1/conversations`: drops blank entries, entries
    /// matching a cat's current inherited default, and levels no longer listed by that cat's current model.
    /// Entries for cats not present in `cats` (for example before metadata finishes loading) are preserved as-is.
    public static func normalizedDraftEfforts(_ chosen: [String: String], cats: [HostCatMetadata]) -> [String: String] {
        let byId = Dictionary(uniqueKeysWithValues: cats.map { ($0.id, $0) })
        var out: [String: String] = [:]
        for (catId, level) in chosen {
            let cleanId = catId.trimmingCharacters(in: .whitespacesAndNewlines)
            let cleanLevel = level.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !cleanId.isEmpty, !cleanLevel.isEmpty else { continue }
            if let cat = byId[cleanId] {
                guard let settings = cat.efforts,
                      cleanLevel != settings.inherited,
                      settings.options.contains(cleanLevel)
                else { continue }
            }
            out[cleanId] = cleanLevel
        }
        return out
    }
}

extension GatewayClient {
    public func memberEfforts(_ conversationId: String) async throws -> [MemberEffort] {
        struct Answer: Decodable { let members: [MemberEffort] }
        let (data, _) = try await perform("GET", path: ["v1", "conversations", conversationId, "efforts"])
        return try decode(Answer.self, data).members
    }

    /// `level` nil: back to the cat's own. Answers the cat's row as the host now has it.
    public func setMemberEffort(_ conversationId: String, catId: String, level: String?) async throws -> MemberEffort {
        struct Body: Encodable {
            let effort: String?
            enum Keys: CodingKey { case effort }
            func encode(to encoder: Encoder) throws {
                var c = encoder.container(keyedBy: Keys.self)
                try c.encode(effort, forKey: .effort) // null is said, not left out
            }
        }
        let (data, _) = try await perform("PATCH", path: ["v1", "conversations", conversationId, "efforts", catId],
                                          body: try JSONEncoder().encode(Body(effort: level)))
        return try decode(MemberEffort.self, data)
    }
}

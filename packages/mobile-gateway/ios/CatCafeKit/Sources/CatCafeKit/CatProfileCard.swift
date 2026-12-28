import Foundation

/// Pure data and rules for the phone's Cat Profile Card (`CatProfileCard.tsx` on the desktop):
/// resolving the cat's identity, model, personality, unique `@` mention handle, appending mentions
/// to the composer draft, formatting live reply elapsed time, and local single-cat conversation filtering.
public struct CatProfileCardInfo: Equatable, Sendable {
    public let id: String
    public let name: String
    public let avatar: CatRef
    public let secondaryColorHex: String?
    public let identityLine: String?
    public let modelText: String?
    public let personality: String?
    /// Unique handle (without leading `@`) matching the `@` mention picker, or nil when unavailable/ambiguous.
    public let mentionHandle: String?

    public init(
        id: String,
        name: String,
        avatar: CatRef,
        secondaryColorHex: String?,
        identityLine: String?,
        modelText: String?,
        personality: String?,
        mentionHandle: String?
    ) {
        self.id = id
        self.name = name
        self.avatar = avatar
        self.secondaryColorHex = secondaryColorHex
        self.identityLine = identityLine
        self.modelText = modelText
        self.personality = personality
        self.mentionHandle = mentionHandle
    }
}

public enum CatProfileCardModel {
    /// Resolves a cat's profile card from the host catalog (`HostCatMetadata`), `@` picker catalog (`MentionCatSource`),
    /// and gateway mention list (`MentionCat`), falling back gracefully to `cat` when metadata is absent.
    public static func resolve(
        cat: CatRef,
        metadata: [HostCatMetadata],
        panelCats: [MentionCatSource],
        mentionCats: [MentionCat]
    ) -> CatProfileCardInfo {
        let meta = metadata.first { $0.id == cat.id }
        let panel = panelCats.first { $0.id == cat.id }
        let listed = mentionCats.first { $0.id == cat.id }

        let name = shortName(cat: cat, meta: meta, panel: panel, listed: listed)
        let avatar = CatRef(
            id: cat.id,
            name: name,
            model: cat.model ?? listed?.model,
            avatarUrl: cat.avatarUrl ?? listed?.avatarUrl ?? "/v1/avatars/\(cat.id)"
        )

        let patterns = nonEmptyPatterns(meta?.mentionPatterns ?? panel?.mentionPatterns ?? listed?.handles ?? [])
        let displayHandle = preferredDisplayHandle(catId: cat.id, patterns: patterns, fallbackHandle: listed?.handle)

        let breedOrDisplay = firstNonEmpty([
            meta?.breedDisplayName,
            panel?.breedDisplayName,
            listed?.breedName,
            meta?.displayName,
            panel?.displayName,
            listed?.displayName,
        ])
        let identityParts = [breedOrDisplay, displayHandle.map { "@\($0)" }].compactMap { $0 }
        let identityLine = identityParts.isEmpty ? nil : identityParts.joined(separator: " · ")

        let modelText = firstNonEmpty([
            meta?.variantLabel,
            panel?.variantLabel,
            meta?.defaultModel,
            panel?.defaultModel,
            listed?.model,
            cat.model,
        ])
        let personality = firstNonEmpty([meta?.personality])
        let mentionHandle = uniqueMentionHandle(catId: cat.id, panelCats: panelCats, mentionCats: mentionCats)

        return CatProfileCardInfo(
            id: cat.id,
            name: name,
            avatar: avatar,
            secondaryColorHex: meta?.secondaryColorHex,
            identityLine: identityLine,
            modelText: modelText,
            personality: personality,
            mentionHandle: mentionHandle
        )
    }

    /// The unique handle (without `@`) inserted by「@ 它」, matching `MentionPrepared.cats` (`mentionPatterns.first`).
    /// Returns nil when the cat is unavailable, has no handle, or shares that handle with another available cat.
    public static func uniqueMentionHandle(
        catId: String,
        panelCats: [MentionCatSource],
        mentionCats: [MentionCat]
    ) -> String? {
        if !panelCats.isEmpty {
            let available = panelCats.filter(\.available)
            guard let target = available.first(where: { $0.id == catId }),
                  let first = nonEmptyPatterns(target.mentionPatterns).first
            else { return nil }
            let normalized = first.lowercased()
            let matchingCats = available.filter { cat in
                nonEmptyPatterns(cat.mentionPatterns).contains { $0.lowercased() == normalized }
            }
            return matchingCats.count == 1 ? first : nil
        }
        guard let target = mentionCats.first(where: { $0.id == catId }),
              let first = nonEmptyPatterns(target.handles.isEmpty ? [target.handle] : target.handles).first
        else { return nil }
        let normalized = first.lowercased()
        let matchingCats = mentionCats.filter { cat in
            let pats = cat.handles.isEmpty ? [cat.handle] : cat.handles
            return nonEmptyPatterns(pats).contains { $0.lowercased() == normalized }
        }
        return matchingCats.count == 1 ? first : nil
    }

    /// Appends `@<handle> ` to the end of `draft`, adding a leading space when `draft` ends with non-whitespace.
    public static func appendingMention(_ handle: String, to draft: String) -> String {
        let clean = stripAt(handle)
        guard !clean.isEmpty else { return draft }
        let token = "@\(clean) "
        guard let last = draft.last else { return token }
        return last.isWhitespace ? (draft + token) : (draft + " " + token)
    }

    /// Formats an active reply's elapsed duration as `m:ss` (or `h:mm:ss` past one hour), matching desktop `formatDuration`.
    public static func formatElapsed(ms: EpochMs) -> String {
        let total = max(0, Int(ms / 1000))
        let hours = total / 3600
        let minutes = (total % 3600) / 60
        let seconds = total % 60
        if hours > 0 {
            return String(format: "%d:%02d:%02d", hours, minutes, seconds)
        }
        return String(format: "%d:%02d", minutes, seconds)
    }

    /// Removes the trailing ` ·` from `catProfileCardCopy.working` when no activity button follows it.
    public static func stripTrailingBullet(_ text: String) -> String {
        var out = text.trimmingCharacters(in: .whitespacesAndNewlines)
        if out.hasSuffix("·") {
            out = String(out.dropLast()).trimmingCharacters(in: .whitespacesAndNewlines)
        }
        return out
    }

    /// Local single-cat view filter matching desktop `mode: 'cat'` ("发给它的和它说的"):
    /// keeps messages written by `catId`, whispers addressed to `catId`, and owner prompts directed to `catId`
    /// (by explicit `@` handle, `@all`/`@thread`, or an unmentioned prompt followed by `catId`'s reply / lead cat).
    public static func filterMessages(
        _ messages: [Message],
        forCatId catId: String,
        leadCatId: String?,
        handlesByCatId: [String: [String]] = [:]
    ) -> [Message] {
        var handleToCats: [String: Set<String>] = [:]
        for (cid, handles) in handlesByCatId {
            handleToCats[cid.lowercased(), default: []].insert(cid)
            for h in nonEmptyPatterns(handles) {
                handleToCats[h.lowercased(), default: []].insert(cid)
            }
        }
        handleToCats[catId.lowercased(), default: []].insert(catId)

        var kept: [Message] = []
        for (index, message) in messages.enumerated() {
            switch message.author.kind {
            case .cat:
                if message.author.catId == catId || message.whisperTo?.contains(catId) == true {
                    kept.append(message)
                }
            case .user:
                if let whisperTo = message.whisperTo {
                    if whisperTo.contains(catId) { kept.append(message) }
                    continue
                }
                let tokens = mentionedTokens(in: message.text)
                if tokens.contains("all") || tokens.contains("thread") {
                    kept.append(message)
                    continue
                }
                var targets = Set<String>()
                for token in tokens {
                    if let matched = handleToCats[token] {
                        targets.formUnion(matched)
                    }
                }
                if !targets.isEmpty {
                    if targets.contains(catId) { kept.append(message) }
                    continue
                }
                // Unmentioned user message: keep if this cat leads the thread or answers right after it.
                if catId == leadCatId || nextCatReply(after: index, in: messages) == catId {
                    kept.append(message)
                }
            case .guest, .other, .unknown:
                break
            }
        }
        return kept
    }

    /// Collects all known mention handles by cat id from panel cats and gateway mention cats.
    public static func handlesByCatId(
        panelCats: [MentionCatSource],
        mentionCats: [MentionCat]
    ) -> [String: [String]] {
        var out: [String: [String]] = [:]
        for cat in panelCats {
            out[cat.id, default: []].append(contentsOf: cat.mentionPatterns)
        }
        for cat in mentionCats {
            out[cat.id, default: []].append(cat.handle)
            out[cat.id, default: []].append(contentsOf: cat.handles)
        }
        return out
    }

    // MARK: Helpers

    private static func nextCatReply(after index: Int, in messages: [Message]) -> String? {
        guard index + 1 < messages.count else { return nil }
        for next in messages[(index + 1)...] {
            if next.author.kind == .user { return nil }
            if next.author.kind == .cat, let cid = next.author.catId { return cid }
        }
        return nil
    }

    private static func mentionedTokens(in text: String) -> Set<String> {
        var found = Set<String>()
        for line in text.split(separator: "\n", omittingEmptySubsequences: false) {
            let trimmed = line.drop(while: { $0 == " " || $0 == "\t" })
            if trimmed.hasPrefix(">") { continue }
            var i = trimmed.startIndex
            while i < trimmed.endIndex {
                if trimmed[i] == "@" {
                    let atWordBoundary: Bool = {
                        guard i > trimmed.startIndex else { return true }
                        let prev = trimmed[trimmed.index(before: i)]
                        return !prev.isLetter && !prev.isNumber
                    }()
                    guard atWordBoundary else {
                        i = trimmed.index(after: i)
                        continue
                    }
                    let start = trimmed.index(after: i)
                    var end = start
                    while end < trimmed.endIndex, !trimmed[end].isWhitespace,
                          !CharacterSet.punctuationCharacters.subtracting(CharacterSet(charactersIn: "-_.")).contains(trimmed[end].unicodeScalars.first!) {
                        end = trimmed.index(after: end)
                    }
                    if end > start {
                        found.insert(String(trimmed[start..<end]).lowercased())
                    }
                    i = end
                } else {
                    i = trimmed.index(after: i)
                }
            }
        }
        return found
    }

    private static func shortName(
        cat: CatRef,
        meta: HostCatMetadata?,
        panel: MentionCatSource?,
        listed: MentionCat?
    ) -> String {
        if let panel {
            let short = MentionNames.shortName(panel)
            if !short.isEmpty { return short }
        }
        if let nick = firstNonEmpty([meta?.nickname, listed?.nickname]) {
            let seg = nick.split(whereSeparator: { "·•・(（".contains($0) }).first.map(String.init)?.trimmingCharacters(in: .whitespacesAndNewlines)
            if let seg, !seg.isEmpty { return seg }
            return nick
        }
        return firstNonEmpty([listed?.name, cat.name, meta?.displayName]) ?? cat.id
    }

    private static func preferredDisplayHandle(
        catId: String,
        patterns: [String],
        fallbackHandle: String?
    ) -> String? {
        if let exact = patterns.first(where: { $0.lowercased() == catId.lowercased() }) {
            return exact
        }
        if let first = patterns.first { return first }
        if let fallbackHandle {
            let clean = stripAt(fallbackHandle)
            if !clean.isEmpty { return clean }
        }
        return nil
    }

    private static func nonEmptyPatterns(_ raw: [String]) -> [String] {
        raw.map(stripAt).filter { !$0.isEmpty }
    }

    private static func stripAt(_ raw: String) -> String {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.hasPrefix("@") ? String(trimmed.dropFirst()).trimmingCharacters(in: .whitespacesAndNewlines) : trimmed
    }

    private static func firstNonEmpty(_ candidates: [String?]) -> String? {
        for candidate in candidates {
            if let trimmed = candidate?.trimmingCharacters(in: .whitespacesAndNewlines), !trimmed.isEmpty {
                return trimmed
            }
        }
        return nil
    }
}

import Foundation

/// Names, families, pinyin and match scoring of the desktop `@` picker (`mention-picker-model.ts` and the shared
/// `cat-display-name.ts`), ported line for line. String tests run on UTF-16 units, as JavaScript's do.
enum MentionText {
    static func trim(_ s: String) -> String { s.trimmingCharacters(in: .whitespacesAndNewlines) }

    static func nonEmpty(_ s: String?) -> String? {
        guard let s, !s.isEmpty else { return nil }
        return s
    }

    static func includes(_ haystack: String, _ needle: String) -> Bool {
        let h = Array(haystack.utf16), n = Array(needle.utf16)
        if n.isEmpty { return true }
        if n.count > h.count { return false }
        for start in 0...(h.count - n.count) where h[start..<(start + n.count)].elementsEqual(n) { return true }
        return false
    }

    static func startsWith(_ haystack: String, _ needle: String) -> Bool {
        haystack.utf16.starts(with: needle.utf16)
    }

    static func isWhitespace(_ u: Unicode.Scalar) -> Bool { u.properties.isWhitespace || u == "\u{FEFF}" }

    /// `split(/[\s·•・/_\-()（）]+/).filter(Boolean)`.
    static func segments(_ s: String) -> [String] {
        let separators: Set<Unicode.Scalar> = ["·", "•", "・", "/", "_", "-", "(", ")", "（", "）"]
        var out: [String] = [], current = String.UnicodeScalarView()
        for u in s.unicodeScalars {
            if isWhitespace(u) || separators.contains(u) {
                if !current.isEmpty { out.append(String(current)); current = String.UnicodeScalarView() }
            } else {
                current.append(u)
            }
        }
        if !current.isEmpty { out.append(String(current)) }
        return out
    }

    static func unique(_ list: [String]) -> [String] {
        var seen = Set<String>()
        return list.filter { seen.insert($0).inserted }
    }
}

/// `cat-display-name.ts` (shared) and the picker's card names.
enum MentionNames {
    private static func compact(_ s: String) -> String {
        String(String.UnicodeScalarView(s.unicodeScalars.filter { !MentionText.isWhitespace($0) && $0 != "·" && $0 != "・" })).lowercased()
    }

    static func shortName(_ cat: MentionCatSource) -> String {
        MentionText.nonEmpty(MentionText.trim(cat.nickname ?? "")) ?? MentionText.trim(cat.displayName)
    }

    static func callName(_ cat: MentionCatSource) -> String {
        let name = shortName(cat)
        let stops: Set<Unicode.Scalar> = ["·", "•", "・", "(", "（"]
        let head = String(String.UnicodeScalarView(name.unicodeScalars.prefix { !stops.contains($0) }))
        return MentionText.nonEmpty(MentionText.trim(head)) ?? name
    }

    private static func joinModelPair(_ model: String) -> String {
        guard model.hasPrefix("["), let data = model.data(using: .utf8),
              let pair = try? JSONSerialization.jsonObject(with: data) as? [Any], pair.count == 2,
              let a = pair[0] as? String, let b = pair[1] as? String, !a.isEmpty, !b.isEmpty else { return model }
        return "\(a)/\(b)"
    }

    private static func modelLabel(_ cat: MentionCatSource) -> String {
        if let label = MentionText.nonEmpty(MentionText.trim(cat.variantLabel ?? "")) { return label }
        let model = joinModelPair(MentionText.trim(cat.defaultModel))
        guard let slash = model.lastIndex(of: "/") else { return model }
        return String(model[model.index(after: slash)...])
    }

    /// 「宪宪 · Opus 5.5」: the familiar name, then the model unless the name already says it.
    static func displayName(_ cat: MentionCatSource) -> String {
        let name = shortName(cat), model = modelLabel(cat)
        return model.isEmpty || MentionText.includes(compact(name), compact(model)) ? name : "\(name) · \(model)"
    }

    /// `formatMentionCardNames`.
    static func card(_ cat: MentionCatSource) -> (shortName: String, fullName: String, subtitle: String) {
        let display = MentionText.trim(cat.displayName)
        let full = shortName(cat)
        var short = full
        if MentionText.nonEmpty(MentionText.trim(cat.nickname ?? "")) != nil {
            short = callName(cat)
        } else if let breed = MentionText.nonEmpty(cat.breedDisplayName), MentionText.startsWith(display, breed) {
            let rest = MentionText.trim(String(display.utf16.dropFirst(breed.utf16.count)) ?? "")
            if !rest.isEmpty { short = rest }
        }
        let subtitle = MentionText.nonEmpty(MentionText.trim(cat.variantLabel ?? ""))
            ?? MentionText.nonEmpty(MentionText.trim(cat.defaultModel)) ?? ""
        return (short, full, subtitle)
    }
}

struct MentionFamily: Hashable {
    var familyKey: String
    var label: String
    var shortLabel: String

    /// `resolveMentionFamily`: the leading 「…猫」 of the breed or display name, else the breed itself.
    init(_ cat: MentionCatSource) {
        for candidate in [cat.breedDisplayName, cat.displayName] {
            if let stem = Self.leadingBreedStem(MentionText.trim(candidate ?? "")) {
                self.init(familyKey: stem, label: stem, shortLabel: Self.shortBreedLabel(stem))
                return
            }
        }
        let label = MentionText.nonEmpty(MentionText.trim(cat.breedDisplayName ?? ""))
            ?? MentionText.nonEmpty(MentionText.trim(cat.displayName)) ?? "其他"
        let key = MentionText.nonEmpty(MentionText.trim(cat.breedId ?? "")) ?? MentionText.nonEmpty(label.lowercased()) ?? "other"
        self.init(familyKey: key, label: label, shortLabel: Self.shortBreedLabel(cat.breedDisplayName ?? ""))
    }

    init(familyKey: String, label: String, shortLabel: String) {
        self.familyKey = familyKey
        self.label = label
        self.shortLabel = shortLabel
    }

    /// `/^([^\s猫A-Za-z·•・(（]+猫)/`.
    static func leadingBreedStem(_ s: String) -> String? {
        let excluded: Set<Unicode.Scalar> = ["猫", "·", "•", "・", "(", "（"]
        var run = String.UnicodeScalarView()
        var rest = s.unicodeScalars[...]
        while let u = rest.first, !MentionText.isWhitespace(u), !excluded.contains(u),
              !((65...90).contains(u.value) || (97...122).contains(u.value)) {
            run.append(u)
            rest = rest.dropFirst()
        }
        guard !run.isEmpty, rest.first == "猫" else { return nil }
        return String(run) + "猫"
    }

    /// `formatShortBreedLabel`.
    static func shortBreedLabel(_ breed: String) -> String {
        let trimmed = MentionText.trim(breed)
        if trimmed.isEmpty { return "其他" }
        if trimmed == "俄罗斯蓝猫" { return "俄蓝" }
        if trimmed.hasSuffix("猫") && trimmed.utf16.count >= 3 { return String(trimmed.dropLast()) }
        return trimmed
    }
}

/// Searchable fields of one candidate (`CandidateFields`).
struct MentionFields {
    var nicknames: [String] = []
    var displayNames: [String] = []
    var handles: [String] = []
    var aliases: [String] = []
    var pinyinInitials: [String] = []
    var pinyinFulls: [String] = []
    var model = ""
    var variant = ""
    var breed = ""
}

struct MentionMatch {
    var tier: Int
    var reason: String
    var badge: String
}

enum MentionScoring {
    /// `scoreCandidate`: tier 0 exact … tier 5 scattered subsequence; nil when nothing matches.
    static func score(_ rawQuery: String, _ f: MentionFields) -> MentionMatch? {
        let q = rawQuery.lowercased()
        let bare = q.hasPrefix("@") ? String(q.dropFirst()) : q
        if bare.isEmpty { return nil }
        func exact(_ list: [String], _ t: String) -> Bool { list.contains { $0 == t } }
        func prefix(_ list: [String], _ t: String) -> Bool { list.contains { MentionText.startsWith($0, t) } }
        func inside(_ list: [String], _ t: String) -> Bool { list.contains { MentionText.includes($0, t) } }

        if exact(f.nicknames, bare) || exact(f.aliases, bare) { return MentionMatch(tier: 0, reason: "exact", badge: "小名") }
        if exact(f.displayNames, bare) { return MentionMatch(tier: 0, reason: "exact", badge: "名称") }
        if exact(f.handles, q) || exact(f.handles, bare) { return MentionMatch(tier: 0, reason: "handle", badge: "@\(bare)") }
        if exact(f.pinyinInitials, bare) || exact(f.pinyinFulls, bare) { return MentionMatch(tier: 0, reason: "pinyin", badge: "拼音 \(bare)") }

        if prefix(f.nicknames, bare) || prefix(f.aliases, bare) { return MentionMatch(tier: 1, reason: "prefix", badge: "小名") }
        if prefix(f.displayNames, bare) { return MentionMatch(tier: 1, reason: "prefix", badge: "名称") }
        if prefix(f.handles, q) || prefix(f.handles, bare) { return MentionMatch(tier: 1, reason: "handle", badge: "句柄") }
        if prefix(f.pinyinInitials, bare) || prefix(f.pinyinFulls, bare) { return MentionMatch(tier: 1, reason: "pinyin", badge: "拼音 \(bare)") }

        if MentionText.includes(f.model, bare) { return MentionMatch(tier: 2, reason: "model", badge: "型号") }
        if inside(f.nicknames, bare) || inside(f.aliases, bare) || inside(f.displayNames, bare) {
            return MentionMatch(tier: 2, reason: "prefix", badge: "名称")
        }
        if inside(f.handles, q) || inside(f.handles, bare) { return MentionMatch(tier: 2, reason: "handle", badge: "句柄") }
        if inside(f.pinyinInitials, bare) { return MentionMatch(tier: 2, reason: "pinyin", badge: "拼音 \(bare)") }

        if MentionText.includes(f.breed, bare) { return MentionMatch(tier: 3, reason: "breed", badge: "家族") }

        let length = bare.utf16.count
        if length >= 2, f.handles.contains(where: { acronym(bare, $0) }) || (!f.model.isEmpty && acronym(bare, f.model)) {
            return MentionMatch(tier: 4, reason: "fuzzy", badge: "简写")
        }
        if length >= 3, f.handles.contains(where: { subsequence(bare, $0) }) || (!f.variant.isEmpty && subsequence(bare, f.variant)) {
            return MentionMatch(tier: 5, reason: "fuzzy", badge: "简写")
        }
        return nil
    }

    static func subsequence(_ needle: String, _ haystack: String) -> Bool {
        let n = Array(needle.utf16), h = Array(haystack.utf16)
        if n.isEmpty || n.count > h.count { return false }
        var ni = 0
        for unit in h where ni < n.count && unit == n[ni] { ni += 1 }
        return ni == n.count
    }

    /// `isBoundaryAcronymMatch`: `g4n` → `gemini-4-neon`.
    static func acronym(_ needle: String, _ haystack: String) -> Bool {
        if needle.utf16.count < 2 { return false }
        let separators: Set<Unicode.Scalar> = [".", "_", "-", "/", "@"]
        var tokens: [String] = [], current = String.UnicodeScalarView()
        for u in haystack.unicodeScalars {
            if MentionText.isWhitespace(u) || separators.contains(u) {
                if !current.isEmpty { tokens.append(String(current)); current = String.UnicodeScalarView() }
            } else {
                current.append(u)
            }
        }
        if !current.isEmpty { tokens.append(String(current)) }
        if tokens.count < 2 { return false }
        let initials = tokens.compactMap { $0.unicodeScalars.first.map { String(Character($0)) } }.joined()
        return MentionText.startsWith(initials, needle) || subsequence(needle, initials)
    }
}

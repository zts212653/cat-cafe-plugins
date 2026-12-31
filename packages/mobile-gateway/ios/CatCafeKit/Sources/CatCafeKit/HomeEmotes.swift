import Foundation

/// One of the household cat emotes: `[捂脸]` in a message is drawn as that small cat, as on the desktop.
public struct HomeEmote: Codable, Hashable, Sendable {
    /// The picture's name on the Mac (`GET /v1/emotes/<id>`).
    public let id: String
    /// The words between the brackets, `捂脸`.
    public let name: String
    /// Said for it by VoiceOver.
    public let enName: String
    /// Left out of the picker; a message that writes it still shows it (`[冰美式]`).
    public let secret: Bool?

    public var code: String { "[\(name)]" }
}

/// The table is the host's (`packages/shared/src/types/home-emotes.ts`), copied into `home-emotes.json` by
/// `scripts/sync-home-emotes.mjs`. Offsets are UTF-16 units, as in `UITextView` and `QuoteSelection`.
public enum HomeEmotes {
    public struct Match: Equatable, Sendable {
        public let range: NSRange
        public let emote: HomeEmote
    }

    public static let all: [HomeEmote] = {
        struct Table: Decodable { let emotes: [HomeEmote] }
        guard let url = Bundle.module.url(forResource: "home-emotes", withExtension: "json"),
              let data = try? Data(contentsOf: url),
              let table = try? JSONDecoder().decode(Table.self, from: data)
        else { return [] }
        return table.emotes
    }()

    /// The ones the picker offers.
    public static var visible: [HomeEmote] { all.filter { $0.secret != true } }

    private static let byCode: [String: HomeEmote] = Dictionary(all.map { ($0.code, $0) }, uniquingKeysWith: { first, _ in first })

    public static func emote(code: String) -> HomeEmote? { byCode[code] }

    /// The desktop's `HOME_EMOTE_TOKEN_RE`: a bracketed run of 1 to 8 characters, no brackets or spaces inside.
    private static let token = try! NSRegularExpression(pattern: #"\[[^\[\]\s]{1,8}\]"#)
    /// The desktop's `PLAIN_TEXT_CODE_RE`: fenced code and inline code, where a code stays words.
    private static let codeSpan = try! NSRegularExpression(pattern: "```[\\s\\S]*?```|`[^`\\n]+`")

    /// The known codes in `text`. A bracketed word that is not one of them stays words.
    public static func matches(in text: String) -> [Match] {
        guard text.contains("[") else { return [] }
        let ns = text as NSString
        return token.matches(in: text, range: NSRange(location: 0, length: ns.length)).compactMap { found in
            emote(code: ns.substring(with: found.range)).map { Match(range: found.range, emote: $0) }
        }
    }

    /// The known codes in text that is not Markdown (his own messages), outside backtick code as the desktop does.
    public static func plainMatches(in text: String) -> [Match] {
        let found = matches(in: text)
        guard !found.isEmpty, text.contains("`") else { return found }
        let spans = codeSpan.matches(in: text, range: NSRange(location: 0, length: (text as NSString).length)).map(\.range)
        return found.filter { match in !spans.contains { NSIntersectionRange($0, match.range).length > 0 } }
    }

    /// `text` with `emote`'s code written over `selected` (UTF-16 units, as the composer counts its selection), and
    /// where the caret goes: after the code. The desktop's picker writes at the caret, over what is selected; a
    /// selection outside `text` writes at its end.
    public static func inserting(_ emote: HomeEmote, into text: String, over selected: NSRange) -> (text: String, caret: Int) {
        let ns = text as NSString
        let range = selected.location != NSNotFound && selected.upperBound <= ns.length
            ? selected : NSRange(location: ns.length, length: 0)
        return (ns.replacingCharacters(in: range, with: emote.code), range.location + (emote.code as NSString).length)
    }

    /// Set on the one character a drawn emote takes, holding its code (`[捂脸]`).
    public static let codeKey = NSAttributedString.Key("CatCafeHomeEmoteCode")

    /// The words of `shown` as written, each drawn emote back to its code.
    public static func written(_ shown: NSAttributedString) -> String {
        expand(shown, range: NSRange(location: 0, length: 0)).text
    }

    /// The words as written: each drawn emote back to its code, and `range` (of the drawn text) moved to match. A
    /// drawn emote is one character where its code is several, so a selection is quoted and copied from this, and
    /// a quote's place in the message is found from it.
    public static func expand(_ shown: NSAttributedString, range: NSRange) -> (text: String, range: NSRange) {
        let whole = NSRange(location: 0, length: shown.length)
        var drawn: [(at: Int, code: String)] = []
        shown.enumerateAttribute(codeKey, in: whole) { value, at, _ in
            guard let code = value as? String else { return }
            for offset in 0..<at.length { drawn.append((at.location + offset, code)) }
        }
        guard !drawn.isEmpty else { return (shown.string, range) }
        let ns = shown.string as NSString
        var text = ""
        var cursor = 0
        var start = range.location
        var end = range.upperBound
        for (at, code) in drawn {
            text += ns.substring(with: NSRange(location: cursor, length: at - cursor)) + code
            cursor = at + 1
            let grows = (code as NSString).length - 1
            if at < range.location { start += grows }
            if at < range.upperBound { end += grows }
        }
        text += ns.substring(from: cursor)
        return (text, NSRange(location: start, length: end - start))
    }
}

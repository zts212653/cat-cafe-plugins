import Foundation

/// Pinyin of the desktop `@` picker (`extractPinyinTokens` in `mention-picker-model.ts`): the same small character
/// table, and for any other Han character only its initial, read off zh-Hans collation boundaries as the desktop's
/// `Intl.Collator` fallback does.
enum MentionPinyin {
    static let table: [Unicode.Scalar: String] = [
        "奶": "nai", "盖": "gai", "糕": "gao", "烁": "shuo", "小": "xiao", "太": "tai", "阳": "yang", "砚": "yan",
        "宪": "xian", "碳": "tan", "闪": "shan", "泡": "pao", "印": "yin", "星": "xing", "团": "tuan", "墨": "mo",
        "鲸": "jing", "狐": "hu", "狸": "li", "导": "dao", "演": "yan", "霓": "ni", "布": "bu", "偶": "ou", "缅": "mian",
        "因": "yin", "暹": "xian", "罗": "luo", "梵": "fan", "花": "hua", "俄": "e", "斯": "si", "蓝": "lan", "猫": "mao",
        "美": "mei", "短": "duan", "三": "san", "橘": "ju", "孟": "meng", "加": "jia", "拉": "la", "金": "jin", "银": "yin",
        "渐": "jian", "层": "ceng", "斑": "ban", "宝": "bao", "咪": "mi", "喵": "miao", "豆": "dou", "球": "qiu", "糖": "tang",
        "饼": "bing", "云": "yun", "雾": "wu", "影": "ying", "风": "feng", "光": "guang", "月": "yue", "日": "ri",
        "水": "shui", "火": "huo", "木": "mu", "土": "tu", "白": "bai", "黑": "hei", "灰": "hui", "红": "hong", "绿": "lv",
        "紫": "zi", "粉": "fen", "橙": "cheng", "雪": "xue", "霜": "shuang", "晴": "qing", "雨": "yu", "茶": "cha", "咖": "ka",
        "啡": "fei", "卷": "juan", "酥": "su", "甜": "tian", "脆": "cui", "萌": "meng", "呆": "dai", "酷": "ku", "灵": "ling",
        "巧": "qiao", "智": "zhi", "慧": "hui", "老": "lao", "大": "da", "二": "er", "哥": "ge", "姐": "jie", "弟": "di",
        "妹": "mei", "仔": "zai", "全": "quan", "体": "ti", "醋": "cu", "亮": "liang", "端": "duan",
    ]

    private static let boundaries: [(Character, String)] = [
        ("a", "阿"), ("b", "芭"), ("c", "擦"), ("d", "搭"), ("e", "妸"), ("f", "发"), ("g", "噶"), ("h", "哈"), ("j", "击"), ("k", "喀"), ("l", "垃"), ("m", "妈"), ("n", "拿"), ("o", "哦"), ("p", "啪"), ("q", "期"), ("r", "然"), ("s", "撒"), ("t", "塌"), ("w", "挖"), ("x", "昔"), ("y", "压"), ("z", "匝"),
    ]
    private static let collation = Locale(identifier: "zh-Hans-CN")

    static func isHan(_ u: Unicode.Scalar) -> Bool { (0x4E00...0x9FFF).contains(u.value) }

    static func initial(_ u: Unicode.Scalar) -> Character? {
        if let mapped = table[u] { return mapped.first }
        guard isHan(u) else { return nil }
        let ch = String(Character(u))
        var found: Character?
        for (letter, boundary) in boundaries {
            guard ch.compare(boundary, options: [.caseInsensitive, .diacriticInsensitive], range: nil, locale: collation)
                != .orderedAscending else { break }
            found = letter
        }
        return found
    }

    /// Initials (「小星星」→ `xxx`) and full spellings of each segment and of the segments joined.
    static func tokens(_ text: String) -> (initials: [String], fulls: [String]) {
        let cleaned = MentionText.trim(text)
        if cleaned.isEmpty { return ([], []) }
        let segments = MentionText.segments(cleaned)
        var initials: [String] = [], fulls: [String] = []
        func collect(_ chunk: String) {
            var initial = "", full = ""
            var hasHan = false, initialComplete = true, fullComplete = true
            for u in chunk.unicodeScalars {
                if isHan(u) {
                    hasHan = true
                    if let mapped = table[u] {
                        initial.append(mapped.first!)
                        full += mapped
                    } else {
                        if let letter = Self.initial(u) { initial.append(letter) } else { initialComplete = false }
                        fullComplete = false
                    }
                } else if u.isASCII, CharacterSet.alphanumerics.contains(u) {
                    let lower = String(Character(u)).lowercased()
                    initial += lower
                    full += lower
                }
            }
            if hasHan && initialComplete && !initial.isEmpty && !initials.contains(initial) { initials.append(initial) }
            if hasHan && fullComplete && !full.isEmpty && !fulls.contains(full) { fulls.append(full) }
        }
        for segment in segments { collect(segment) }
        if segments.count > 1 { collect(segments.joined()) }
        return (initials, fulls)
    }
}

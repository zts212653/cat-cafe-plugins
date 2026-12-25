import CatCafeKit
import Foundation
import Observation

/// The one language of the app: the one he picked in the inbox, else the phone's own.
/// Views take it from `\.locale`; words put together in code take it through `String(ui:)`.
@Observable
final class AppLanguage: @unchecked Sendable {
    static let shared = AppLanguage()
    private static let defaultsKey = "catcafe.shell.language"

    var current: ShellLanguage {
        didSet { UserDefaults.standard.set(current.rawValue, forKey: Self.defaultsKey) }
    }

    private init() {
        let picked = ProcessInfo.processInfo.environment["CATCAFE_UI_LANGUAGE"]?.lowercased()
            ?? UserDefaults.standard.string(forKey: Self.defaultsKey)
        current = picked.flatMap(ShellLanguage.init(rawValue:))
            ?? ((Locale.preferredLanguages.first ?? "").lowercased().hasPrefix("en") ? .en : .zh)
    }

    var identifier: String { current == .en ? "en" : "zh-Hans" }

    var locale: Locale { Locale(identifier: identifier) }
}

extension String {
    /// The app's own words, in the app's language. `String(localized:)` would take the phone's, and half a page with it.
    init(ui words: LocalizedStringResource) {
        var words = words
        words.locale = AppLanguage.shared.locale
        self.init(localized: words)
    }
}

extension Sequence<String> {
    /// "宪宪、砚砚" ("宪宪, 砚砚" in English).
    var listed: String { joined(separator: AppLanguage.shared.current == .en ? ", " : "、") }
}

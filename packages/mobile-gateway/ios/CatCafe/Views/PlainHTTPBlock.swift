import CatCafeKit
import WebKit

/// Puts `WebContentRules.plainHTTPBlocked` on a web view before it loads anything. The app has ATS off (see
/// Info.plist) so the relay line's pinned certificate can be used at all; this keeps cats' HTML where ATS kept it:
/// no plain http for the page or anything on it.
///
/// The rule is compiled once, the first time a page asks for it (a few milliseconds). Until it is on the web view
/// nothing is loaded; if WebKit refuses to compile it the page stays empty, and the next page tries again.
@MainActor
enum PlainHTTPBlock {
    private static var compiled: WKContentRuleList?
    private static var waiting: [@MainActor (WKContentRuleList) -> Void] = []
    private static var compiling = false

    /// Adds the rule to `controller`, then calls `load`: at once when the rule is ready, otherwise once it is.
    static func apply(to controller: WKUserContentController, then load: @escaping @MainActor () -> Void) {
        whenReady { list in
            controller.add(list)
            load()
        }
    }

    private static func whenReady(_ body: @escaping @MainActor (WKContentRuleList) -> Void) {
        if let compiled {
            body(compiled)
            return
        }
        waiting.append(body)
        guard !compiling else { return }
        compiling = true
        WKContentRuleListStore.default().compileContentRuleList(
            forIdentifier: WebContentRules.plainHTTPIdentifier,
            encodedContentRuleList: WebContentRules.plainHTTPBlocked
        ) { list, _ in
            Task { @MainActor in
                compiling = false
                guard let list else { return }
                compiled = list
                let ready = waiting
                waiting = []
                for body in ready { body(list) }
            }
        }
    }
}

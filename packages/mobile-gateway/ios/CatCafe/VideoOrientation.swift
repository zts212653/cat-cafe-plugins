import UIKit
import WebKit

/// The app stands upright and does not turn with the phone, except for a video playing full screen: that one turns,
/// so a film can be watched sideways. Leaving full screen stands the app back up.
///
/// The project lists portrait and both landscapes, the most iOS will ever ask about; `AppDelegate` answers each
/// time with `allowed`, which stays portrait unless some player has said it is full screen. A player that goes away
/// without saying it left full screen is dropped with it (the set holds players weakly).
@MainActor
final class VideoOrientation {
    static let shared = VideoOrientation()

    private let fullScreen = NSHashTable<AnyObject>.weakObjects()

    var allowed: UIInterfaceOrientationMask { isAnyFullScreen ? .allButUpsideDown : .portrait }

    /// Some player is full screen now. A native player's full screen covers the page under it, and the page sees that
    /// as going away; it must not stop the video for it.
    var isAnyFullScreen: Bool { !fullScreen.allObjects.isEmpty }

    /// `player` is whatever stands for one player: a native player's coordinator, or one web view's watcher.
    func player(_ player: AnyObject, isFullScreen: Bool) {
        let before = allowed
        if isFullScreen { fullScreen.add(player) } else { fullScreen.remove(player) }
        guard allowed != before else { return }
        for case let scene as UIWindowScene in UIApplication.shared.connectedScenes {
            for window in scene.windows {
                var controller = window.rootViewController
                while let current = controller {
                    current.setNeedsUpdateOfSupportedInterfaceOrientations()
                    controller = current.presentedViewController
                }
            }
            if allowed == .portrait {
                scene.requestGeometryUpdate(UIWindowScene.GeometryPreferences.iOS(interfaceOrientations: .portrait))
            }
        }
    }
}

final class AppDelegate: NSObject, UIApplicationDelegate {
    func application(_ application: UIApplication, supportedInterfaceOrientationsFor window: UIWindow?) -> UIInterfaceOrientationMask {
        MainActor.assumeIsolated { VideoOrientation.shared.allowed }
    }
}

/// Tells `VideoOrientation` when a video on a cat's page goes full screen and when it comes back. One per web view.
///
/// The script and its handler live in their own content world, so the page can neither post to the handler nor take
/// the listeners off; an event the page makes up itself is not trusted and is ignored.
@MainActor
final class WebVideoFullScreen: NSObject, WKScriptMessageHandler {
    private static let name = "catcafeVideoFullScreen"
    private static let script = WKUserScript(source: """
        (function () {
          function tell(on) {
            return function (event) {
              if (event.isTrusted) window.webkit.messageHandlers.\(name).postMessage(on);
            };
          }
          document.addEventListener('webkitbeginfullscreen', tell(true), true);
          document.addEventListener('webkitendfullscreen', tell(false), true);
        })();
        """, injectionTime: .atDocumentStart, forMainFrameOnly: false, in: .defaultClient)

    static func watch(_ controller: WKUserContentController) -> WebVideoFullScreen {
        let watcher = WebVideoFullScreen()
        controller.addUserScript(script)
        controller.add(watcher, contentWorld: .defaultClient, name: name)
        return watcher
    }

    func stop(_ controller: WKUserContentController) {
        controller.removeScriptMessageHandler(forName: Self.name, contentWorld: .defaultClient)
        VideoOrientation.shared.player(self, isFullScreen: false)
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let on = message.body as? Bool else { return }
        VideoOrientation.shared.player(self, isFullScreen: on)
    }
}

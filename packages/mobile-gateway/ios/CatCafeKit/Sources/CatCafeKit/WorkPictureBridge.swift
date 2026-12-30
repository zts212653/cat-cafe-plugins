import Foundation

/// Loads the bundled web-parity HTML work picture bridge scripts (`work-picture-bridge.js`)
/// and the document-start interactive-listener recorder.
public enum WorkPictureBridge {
    /// Installed at `.atDocumentStart` before any page script runs so `addEventListener('click' | ...)`
    /// calls on elements (excluding `html`/`body`/`document`/`window`) are recorded for tap arbitration.
    public static let listenerRecorderScript: String = """
    (function() {
      if (window.__catcafeInteractiveTargets) return;
      var targets = new WeakSet();
      var types = { click: 1, pointerdown: 1, mousedown: 1, touchstart: 1 };
      var orig = EventTarget.prototype.addEventListener;
      try {
        Object.defineProperty(window, '__catcafeOrigAddEventListener', {
          value: orig,
          configurable: false,
          writable: false,
          enumerable: false,
        });
      } catch (_) {
        window.__catcafeOrigAddEventListener = orig;
      }
      EventTarget.prototype.addEventListener = function(type, listener, options) {
        try {
          if (listener && types[type] && this && this.nodeType === 1) {
            var tag = this.tagName;
            if (tag !== 'HTML' && tag !== 'BODY') targets.add(this);
          }
        } catch (_) {}
        return orig.call(this, type, listener, options);
      };
      window.__catcafeInteractiveTargets = targets;
    })();
    """

    /// Bundled standalone picture bridge JS ported from cat-cafe `95844d4717627c1f2b075c9d2aac6c64668633f9`.
    public static let bridgeScript: String = {
        guard let url = Bundle.module.url(forResource: "work-picture-bridge", withExtension: "js"),
              let source = try? String(contentsOf: url, encoding: .utf8) else {
            assertionFailure("Missing bundled work-picture-bridge.js resource in CatCafeKit")
            return ""
        }
        return source
    }()
}

import CatCafeKit
import Observation
import SwiftUI
import UIKit
import WebKit

/// How big he reads: the phone's own Text Size, or one he picks in Settings. Every font in the app is one of iOS's text
/// styles, so a size set on the window scene reaches every page, and the sheets, menus and dialogs over it.
@MainActor @Observable
final class TextSizeSetting {
    /// iOS's standard size and up, to the second of its accessibility sizes: 17, 19, 21, 23, 28 and 33 point body text.
    static let steps: [DynamicTypeSize] = [.large, .xLarge, .xxLarge, .xxxLarge, .accessibility1, .accessibility2]
    private static let key = "textSize.step"

    /// Nil follows the phone.
    private(set) var step: Int?

    init() {
        step = (UserDefaults.standard.object(forKey: Self.key) as? Int).map { min(max($0, 0), Self.steps.count - 1) }
    }

    var chosen: DynamicTypeSize? { step.map { Self.steps[$0] } }

    func choose(_ next: Int?) {
        step = next
        UserDefaults.standard.set(next, forKey: Self.key)
    }

    /// Where the slider starts when he stops following the phone: at what he has been reading.
    static var phoneStep: Int {
        let now = DynamicTypeSize(UIApplication.shared.preferredContentSizeCategory) ?? .large
        return steps.lastIndex { $0 <= now } ?? 0
    }
}

/// What a text is to him: what he came to read, what stands beside it, or a label. `.body`, `.subheadline` and `.footnote`.
enum ReadingText {
    case main, beside, label

    /// One step down; a label is the smallest there is.
    var smaller: ReadingText { self == .main ? .beside : .label }

    /// In points at `size`, for text laid out by UIKit or drawn by hand, and for what is measured from it.
    func points(_ size: DynamicTypeSize) -> CGFloat { font(size).pointSize }

    /// The font itself, for what is drawn to sit in its words (an emote in a SwiftUI `Text`).
    func uiFont(_ size: DynamicTypeSize) -> UIFont { font(size) }

    /// How high one line of it stands.
    func line(_ size: DynamicTypeSize) -> CGFloat { font(size).lineHeight }

    private func font(_ size: DynamicTypeSize) -> UIFont {
        let style: UIFont.TextStyle = switch self {
        case .main: .body
        case .beside: .subheadline
        case .label: .footnote
        }
        return UIFont.preferredFont(forTextStyle: style, compatibleWith: UITraitCollection(preferredContentSizeCategory: UIContentSizeCategory(size)))
    }
}

extension DynamicTypeSize {
    /// How much a page a cat made is enlarged: the web's 16 pixels stand where the app's body text does. The whole page
    /// grows, not only its words, which run out of the boxes and columns they were given; and to 1.75 at most, as a page
    /// laid out any narrower no longer fits its own pictures and buttons. Six real pages were compared at each size.
    var pageZoom: CGFloat { min(1.75, max(1, ReadingText.main.points(self) / 16)) }
}

/// Shows a page a cat made larger by laying it out that much narrower, through its viewport. `WKWebView.pageZoom` keeps
/// the width the page was laid out at, so its right side ran off the screen.
@MainActor
enum PageZoom {
    /// Before a page has any content, for one that says nothing of its width: the box's own (`fitting`).
    static func fitting(_ zoom: CGFloat) -> WKUserScript {
        WKUserScript(source: script + "\n__catcafeZoom(\(zoom), 'width=device-width');", injectionTime: .atDocumentStart, forMainFrameOnly: true)
    }

    /// Once the page is read, over the viewport it gives itself.
    static func over(_ zoom: CGFloat) -> WKUserScript {
        WKUserScript(source: script + "\n__catcafeZoom(\(zoom));", injectionTime: .atDocumentEnd, forMainFrameOnly: true)
    }

    static func set(_ zoom: CGFloat, on view: WKWebView) {
        view.evaluateJavaScript("window.__catcafeZoom && window.__catcafeZoom(\(zoom))", completionHandler: nil)
    }

    /// A scale with no width lays the page out at the view's width over that scale, whichever way the phone is held. A
    /// width in pixels, or none (WebKit's 980), is divided instead. What the page asked for is kept on its own tag, so
    /// another size starts from there.
    private static let script = """
    window.__catcafeZoom = function (zoom, unsaid) {
      var tags = document.querySelectorAll('meta[name="viewport" i]'), tag = tags[tags.length - 1];
      if (!tag) {
        tag = document.createElement('meta');
        tag.name = 'viewport';
        tag.content = unsaid || '';
        (document.head || document.documentElement).appendChild(tag);
      }
      if (tag.catcafeOwn === undefined) tag.catcafeOwn = tag.getAttribute('content') || '';
      var own = tag.catcafeOwn;
      var width = /(?:^|[,;\\s])width\\s*=\\s*([\\w.-]+)/i.exec(own), scale = /initial-scale\\s*=\\s*([\\d.]+)/i.exec(own);
      var pixels = width ? parseFloat(width[1]) : scale ? NaN : 980;
      tag.content = (pixels > 0 ? 'width=' + Math.round(pixels / zoom)
        : 'initial-scale=' + zoom * Math.max(1, scale ? parseFloat(scale[1]) || 1 : 1))
        + (/viewport-fit\\s*=\\s*cover/i.test(own) ? ', viewport-fit=cover' : '');
    };
    """
}

/// An icon drawn here grows with the text beside it, as an SF Symbol does, and in a bar stops where the bar stops: the
/// size is read where the icon is, not by the view that holds the bar.
struct DrawnIcon<Icon: View>: View {
    @ScaledMetric private var side: CGFloat
    private let icon: (CGFloat) -> Icon

    init(side: CGFloat, relativeTo style: Font.TextStyle, @ViewBuilder icon: @escaping (CGFloat) -> Icon) {
        _side = ScaledMetric(wrappedValue: side, relativeTo: style)
        self.icon = icon
    }

    var body: some View { icon(side) }
}

extension View {
    /// A bar, or a button of a set shape: it grows with the text for as long as that shape holds it, as the system's bars do.
    func barTextSize() -> some View { dynamicTypeSize(...DynamicTypeSize.xxLarge) }

    /// `lineLimit`, with twice the lines once a line holds half the words.
    func lines(_ limit: Int) -> some View { modifier(Lines(limit: limit)) }

    /// Sets the size he chose on the whole window scene.
    func textSize(_ size: DynamicTypeSize?) -> some View {
        background(TextSizeReach(size: size).frame(width: 0, height: 0).accessibilityHidden(true))
    }
}

private struct Lines: ViewModifier {
    @Environment(\.dynamicTypeSize) private var size
    let limit: Int

    func body(content: Content) -> some View { content.lineLimit(size.isAccessibilitySize ? limit * 2 : limit) }
}

/// Side by side; one under the other once the text is too large for both on a line.
struct RowOrColumn<Content: View>: View {
    @Environment(\.dynamicTypeSize) private var size
    var alignment: VerticalAlignment = .center
    var spacing: CGFloat = 8
    @ViewBuilder var content: () -> Content

    var body: some View {
        let layout = size.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading, spacing: min(spacing, 6)))
            : AnyLayout(HStackLayout(alignment: alignment, spacing: spacing))
        layout { content() }
            .frame(maxWidth: .infinity, alignment: .leading)
    }
}

private struct TextSizeReach: UIViewRepresentable {
    let size: DynamicTypeSize?

    func makeUIView(context _: Context) -> Probe { Probe() }

    func updateUIView(_ view: Probe, context _: Context) {
        view.size = size
        view.apply()
    }

    final class Probe: UIView {
        var size: DynamicTypeSize?

        override func didMoveToWindow() {
            super.didMoveToWindow()
            apply()
        }

        func apply() {
            guard let scene = window?.windowScene else { return }
            if let size {
                let category = UIContentSizeCategory(size)
                if scene.traitOverrides.contains(UITraitPreferredContentSizeCategory.self),
                   scene.traitOverrides.preferredContentSizeCategory == category { return }
                scene.traitOverrides.preferredContentSizeCategory = category
            } else if scene.traitOverrides.contains(UITraitPreferredContentSizeCategory.self) {
                scene.traitOverrides.remove(UITraitPreferredContentSizeCategory.self)
            }
        }
    }
}

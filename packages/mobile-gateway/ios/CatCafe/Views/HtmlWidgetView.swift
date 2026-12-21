import CatCafeKit
import SwiftUI
import WebKit

/// Widget pages read in this conversation, and the height each page measured, so a row that scrolls away and back
/// neither reads the page again nor jumps in height.
@MainActor
final class WidgetPageCache {
    var pages: [String: String] = [:]
    var heights: [String: CGFloat] = [:]

    static func key(_ messageId: String, _ blockId: String) -> String { "\(messageId)\u{1F}\(blockId)" }
}

/// A cat's HTML widget, as the web chat shows it (`HtmlWidgetBlock`): the page runs in its own web view, first at the
/// height the cat asked for (300 when it asked none, at most 720), then at the page's own height; a page taller than
/// 720 folds, with 「展开完整内容」. The page gets nothing of the app (no script message handler). A link to a web page
/// opens in the browser.
struct HtmlWidgetView: View {
    @Environment(AppModel.self) private var app
    @Environment(\.openURL) private var openURL
    let widget: MessageBlock.Widget
    let conversationId: String
    let messageId: String
    @State private var page: Load = .loading
    @State private var measured: CGFloat?
    @State private var expanded = false
    @State private var attempt = 0

    enum Load: Equatable { case loading, ready(String), unavailable, failed }

    /// Web `resolveWidgetPresentation`: at most 720 before the page is opened in full.
    static let cap: CGFloat = 720

    private var cache: WidgetPageCache { app.store(for: conversationId).widgetPages }
    private var key: String { WidgetPageCache.key(messageId, widget.id) }
    private var asked: CGFloat { min(Self.cap, CGFloat(widget.height ?? 300)) }
    private var full: CGFloat { measured ?? asked }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            if let title = widget.title, !title.isEmpty {
                Text(title).font(.system(size: 14.5, weight: .semibold)).foregroundStyle(Palette.body)
            }
            switch page {
            case .loading:
                ProgressView()
                    .frame(maxWidth: .infinity)
                    .frame(height: asked)
            case .ready(let html):
                WidgetWebView(html: html, onHeight: measuredHeight, onOpen: open)
                    .frame(height: expanded ? full : min(full, Self.cap))
                    .clipShape(RoundedRectangle(cornerRadius: 12))
                    .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(Palette.hairline, lineWidth: 1))
                    .accessibilityIdentifier("widgetPage-\(widget.id)")
                if full > Self.cap {
                    Button(expanded ? String(localized: "收起完整内容") : String(localized: "展开完整内容")) { expanded.toggle() }
                        .font(.system(size: 13.5, weight: .medium))
                        .foregroundStyle(Palette.warningText)
                        .accessibilityIdentifier("widgetExpand-\(widget.id)")
                }
            case .unavailable:
                Text(String(localized: "这个小工具已经看不到了")).font(.system(size: 13)).foregroundStyle(Palette.muted)
            case .failed:
                HStack(spacing: 12) {
                    Text(String(localized: "小工具没读出来")).font(.system(size: 13)).foregroundStyle(Palette.muted)
                    Button(String(localized: "重新读取")) { attempt += 1 }
                        .font(.system(size: 13, weight: .medium))
                        .foregroundStyle(Palette.warningText)
                        .accessibilityIdentifier("widgetRetry-\(widget.id)")
                }
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("widget-\(widget.id)")
        .task(id: "\(key)\u{1F}\(attempt)") { await load() }
    }

    private func measuredHeight(_ height: CGFloat) {
        guard height > 0, height != measured else { return }
        measured = height
        cache.heights[key] = height
    }

    private func open(_ url: URL) {
        guard url.scheme == "http" || url.scheme == "https" else { return }
        openURL(url)
    }

    private func load() async {
        if let html = cache.pages[key] {
            measured = cache.heights[key]
            page = .ready(html)
            return
        }
        guard let client = app.client else {
            page = .failed
            return
        }
        page = .loading
        do {
            let read = try await client.widgetPage(conversationId: conversationId, messageId: messageId, blockId: widget.id)
            cache.pages[key] = read.html
            page = .ready(read.html)
        } catch GatewayError.http(let status, _, _) where status == 404 || status == 403 {
            page = .unavailable
        } catch {
            // A row that scrolled away is read again when it comes back; only a real failure shows as one.
            if !Task.isCancelled { page = .failed }
        }
    }
}

/// The widget's web view: scrolling off (the row grows instead), no pop-up windows (as in the web's sandbox), the page's
/// height read from the page after it loads and whenever its content size changes.
private struct WidgetWebView: UIViewRepresentable {
    let html: String
    var onHeight: (CGFloat) -> Void
    var onOpen: (URL) -> Void

    func makeCoordinator() -> Coordinator { Coordinator(self) }

    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.allowsInlineMediaPlayback = true
        let view = WKWebView(frame: .zero, configuration: config)
        view.isOpaque = false
        view.backgroundColor = .clear
        view.scrollView.isScrollEnabled = false
        view.scrollView.bounces = false
        view.navigationDelegate = context.coordinator
        view.uiDelegate = context.coordinator
        context.coordinator.watch(view)
        context.coordinator.loaded = html
        view.loadHTMLString(html, baseURL: nil)
        return view
    }

    func updateUIView(_ view: WKWebView, context: Context) {
        context.coordinator.parent = self
        guard context.coordinator.loaded != html else { return }
        context.coordinator.loaded = html
        view.loadHTMLString(html, baseURL: nil)
    }

    static func dismantleUIView(_ view: WKWebView, coordinator: Coordinator) {
        coordinator.sizeWatch = nil
    }

    final class Coordinator: NSObject, WKNavigationDelegate, WKUIDelegate {
        var parent: WidgetWebView
        var loaded: String?
        var sizeWatch: NSKeyValueObservation?

        init(_ parent: WidgetWebView) { self.parent = parent }

        func watch(_ view: WKWebView) {
            sizeWatch = view.scrollView.observe(\.contentSize, options: [.new]) { [weak self, weak view] _, _ in
                Task { @MainActor in
                    guard let self, let view else { return }
                    self.measure(view)
                }
            }
        }

        @MainActor func measure(_ view: WKWebView) {
            view.evaluateJavaScript("Math.ceil(document.documentElement.getBoundingClientRect().height)") { [weak self] value, _ in
                guard let self, let height = (value as? NSNumber)?.doubleValue, height > 0 else { return }
                self.parent.onHeight(CGFloat(height))
            }
        }

        func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
            measure(webView)
        }

        func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
                     decisionHandler: @escaping @MainActor (WKNavigationActionPolicy) -> Void) {
            if navigationAction.navigationType == .linkActivated, let url = navigationAction.request.url {
                decisionHandler(.cancel)
                parent.onOpen(url)
                return
            }
            decisionHandler(.allow)
        }

        /// `target="_blank"` and `window.open`: no new window; a tapped link opens like any other.
        func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                     for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
            if navigationAction.navigationType == .linkActivated, let url = navigationAction.request.url { parent.onOpen(url) }
            return nil
        }
    }
}

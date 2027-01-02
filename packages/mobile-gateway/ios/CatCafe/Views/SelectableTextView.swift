import CatCafeKit
import SwiftUI
import UIKit

/// Read-only `UITextView` that supports native character-level text selection with a custom 「引用回复」
/// action inserted right beside 「拷贝」 in the iOS edit menu (`UITextViewDelegate.editMenuForTextIn`),
/// while matching `MarkdownView` / `OwnerBubble` typography and routing tapped links through `openURL`.
struct SelectableTextView: UIViewRepresentable {
    @Environment(AppModel.self) private var app
    let attributedText: NSAttributedString
    let cacheKey: String
    /// True fills the available width (plain messages); false hugs its text width (chat bubbles).
    var fill: Bool = true
    var onQuote: ((QuoteSelection) -> Void)?
    var markdown: String? = nil
    /// Maps a selected range to the quote, when the text is more than one block (`SelectableRun`).
    var resolve: ((NSRange) -> QuoteSelection?)? = nil
    /// False keeps each line whole (code): the view is as wide as its longest line and scrolls inside its parent.
    var wraps: Bool = true

    func makeCoordinator() -> Coordinator {
        Coordinator(quoteTitle: app.todo.t("messageActionsCopy.reply"), onQuote: onQuote)
    }

    func makeUIView(context: Context) -> QuoteTextView {
        let view = QuoteTextView()
        view.isEditable = false
        view.isSelectable = true
        view.isScrollEnabled = false
        view.backgroundColor = .clear
        view.textContainerInset = .zero
        view.textContainer.lineFragmentPadding = 0
        view.textContainer.lineBreakMode = wraps ? .byWordWrapping : .byClipping
        if !wraps { view.textContainer.widthTracksTextView = false; view.textContainer.size.width = .greatestFiniteMagnitude }
        view.dataDetectorTypes = []
        view.linkTextAttributes = [
            .foregroundColor: UIColor(Palette.primaryActive),
            .underlineStyle: NSUnderlineStyle.single.rawValue,
        ]
        view.delegate = context.coordinator
        context.coordinator.openURL = context.environment.openURL
        context.coordinator.markdown = markdown
        context.coordinator.resolve = resolve
        view.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        view.setContentHuggingPriority(fill ? .defaultLow : .required, for: .horizontal)
        view.setContentHuggingPriority(.required, for: .vertical)
        view.apply(attributedText, key: cacheKey)
        return view
    }

    func updateUIView(_ uiView: QuoteTextView, context: Context) {
        context.coordinator.quoteTitle = app.todo.t("messageActionsCopy.reply")
        context.coordinator.onQuote = onQuote
        context.coordinator.markdown = markdown
        context.coordinator.resolve = resolve
        context.coordinator.openURL = context.environment.openURL
        let priority: UILayoutPriority = fill ? .defaultLow : .required
        if uiView.contentHuggingPriority(for: .horizontal) != priority {
            uiView.setContentHuggingPriority(priority, for: .horizontal)
        }
        uiView.apply(attributedText, key: cacheKey)
    }

    func sizeThatFits(_ proposal: ProposedViewSize, uiView: QuoteTextView, context: Context) -> CGSize? {
        // Measuring the live UITextView runs TextKit layout, which can invalidate
        // the same lazy row while the scroll view is placing it. Its insets and
        // line padding are zero, so we can measure the attributed content alone.
        let proposed = proposal.width ?? UIScreen.main.bounds.width
        let width = wraps ? (proposed.isFinite ? max(1, proposed) : UIScreen.main.bounds.width) : .greatestFiniteMagnitude
        let bounds = attributedText.boundingRect(
            with: CGSize(width: width, height: .greatestFiniteMagnitude),
            options: [.usesLineFragmentOrigin, .usesFontLeading],
            context: nil
        )
        // The measured width starts at the leftmost line, not at the edge: a list, where every line is set in, would come
        // out that much too narrow, and its last word would wrap to a line the height has no room for.
        let fitted = fill && wraps ? width : min(width, max(1, ceil(bounds.width + setIn)))
        return CGSize(width: fitted, height: max(1, ceil(bounds.height)))
    }

    /// How far in the leftmost paragraph starts.
    private var setIn: CGFloat {
        var least = CGFloat.greatestFiniteMagnitude
        attributedText.enumerateAttribute(.paragraphStyle, in: NSRange(location: 0, length: attributedText.length)) { value, _, _ in
            let style = value as? NSParagraphStyle
            least = min(least, style?.firstLineHeadIndent ?? 0, style?.headIndent ?? 0)
        }
        return least == .greatestFiniteMagnitude ? 0 : least
    }

    final class QuoteTextView: UITextView {
        private var renderedKey: String?
        /// Whether the words have a drawn emote: only then do they answer `text(in:)` themselves.
        private var drawsEmotes = false

        func apply(_ attributed: NSAttributedString, key: String) {
            guard renderedKey != key else { return }
            renderedKey = key
            drawsEmotes = false
            attributed.enumerateAttribute(HomeEmotes.codeKey, in: NSRange(location: 0, length: attributed.length)) { value, _, stop in
                if value != nil { drawsEmotes = true; stop.pointee = true }
            }
            let previousSelection = selectedRange
            attributedText = attributed
            if previousSelection.location + previousSelection.length <= attributed.length {
                selectedRange = previousSelection
            }
        }

        /// A selection with drawn emotes copies their codes (`[捂脸]`), as the desktop does.
        override func copy(_ sender: Any?) {
            let range = selectedRange
            let (text, written) = HomeEmotes.expand(attributedText ?? NSAttributedString(), range: range)
            guard written.length != range.length else { return super.copy(sender) }
            UIPasteboard.general.string = (text as NSString).substring(with: written)
        }

        /// The selected words the system's Look Up and Translate take: a drawn emote gives its code, as a copy does.
        /// Accessibility asks for words here often, so words without an emote go straight to the text view's own, and
        /// with one only the selected part is read.
        override func text(in range: UITextRange) -> String? {
            guard drawsEmotes else { return super.text(in: range) }
            let start = offset(from: beginningOfDocument, to: range.start)
            let length = offset(from: range.start, to: range.end)
            guard start >= 0, length > 0, start + length <= textStorage.length else { return super.text(in: range) }
            return HomeEmotes.written(textStorage.attributedSubstring(from: NSRange(location: start, length: length)))
        }
    }

    final class Coordinator: NSObject, UITextViewDelegate {
        var onQuote: ((QuoteSelection) -> Void)?
        /// The environment's: the conversation screen routes in-app links there, which UIKit's default action skips.
        var openURL: OpenURLAction?

        var markdown: String?
        var resolve: ((NSRange) -> QuoteSelection?)?
        var quoteTitle: String

        init(quoteTitle: String, onQuote: ((QuoteSelection) -> Void)?) {
            self.quoteTitle = quoteTitle
            self.onQuote = onQuote
        }

        func textView(
            _ textView: UITextView,
            editMenuForTextIn range: NSRange,
            suggestedActions: [UIMenuElement]
        ) -> UIMenu? {
            guard let onQuote, range.length > 0, let shown = textView.attributedText, range.upperBound <= shown.length else {
                return UIMenu(children: suggestedActions)
            }
            // A drawn emote is one character where its code is several: the quote is taken from the words as written.
            let (full, written) = HomeEmotes.expand(shown, range: range)
            let selected: QuoteSelection? = if let resolve {
                resolve(written)
            } else {
                QuoteSelection.select(written, rendered: full, markdown: markdown ?? full)
            }
            guard let selected, !selected.text.isEmpty else { return UIMenu(children: suggestedActions) }
            let quoteAction = UIAction(title: quoteTitle, image: UIImage(systemName: "quote.opening")) { _ in
                textView.selectedRange = NSRange(location: 0, length: 0)
                onQuote(selected)
            }
            return UIMenu(children: [quoteAction] + suggestedActions)
        }

        func textView(
            _ textView: UITextView,
            primaryActionFor textItem: UITextItem,
            defaultAction: UIAction
        ) -> UIAction? {
            if case .link(let url) = textItem.content, let openURL {
                return UIAction { _ in openURL(url) }
            }
            // A drawn emote is one of the words: a tap on it does nothing of its own. A file chip opens its file.
            if case .textAttachment = textItem.content {
                guard let openURL, let shown = textView.attributedText, textItem.range.location < shown.length,
                      let url = shown.attribute(FileChip.urlKey, at: textItem.range.location, effectiveRange: nil) as? URL
                else { return nil }
                return UIAction { _ in openURL(url) }
            }
            return defaultAction
        }

        /// A drawn emote is one of the words, not a picture to save: without the picture's menu (Copy Image, Save to
        /// Photos) a press on it selects it as the words around it are selected, and a copy gives its code. Links keep
        /// the system's menu and preview.
        func textView(
            _ textView: UITextView,
            menuConfigurationFor textItem: UITextItem,
            defaultMenu: UIMenu
        ) -> UITextItem.MenuConfiguration? {
            if case .textAttachment = textItem.content { return nil }
            return UITextItem.MenuConfiguration(menu: defaultMenu)
        }
    }
}

/// Cached `NSAttributedString` builders matching `MessageText.inline` / `OwnerBubble` typography.
@MainActor
enum SelectableAttributed {
    private static var cache: [String: NSAttributedString] = [:]

    /// A quote's words, slanted as the desktop's italic quote is. A slant rather than an italic face: the system
    /// fonts have no italic Chinese, and a browser slants Chinese in an italic quote the same way. The characters,
    /// and so every selection offset, stay as they were.
    static func slanted(_ text: NSAttributedString, key: String) -> (NSAttributedString, String) {
        let out = NSMutableAttributedString(attributedString: text)
        out.addAttribute(.obliqueness, value: 0.2, range: NSRange(location: 0, length: out.length))
        return (out, key + "|slanted")
    }

    static func inlineMarkdown(
        _ text: String,
        fontSize: CGFloat,
        lineSpacing: CGFloat,
        weight: UIFont.Weight = .regular,
        color: UIColor = UIColor(Palette.ink),
        cacheable: Bool = true,
        chips: FileChipContext? = nil
    ) -> (NSAttributedString, String) {
        let key = "md|\(fontSize)|\(lineSpacing)|\(weight.rawValue)|\(color.description)|\(text)"
            + EmoteText.key(HomeEmotes.matches(in: text)) + FileChip.key(chips, text)
        if cacheable, let hit = cache[key] { return (hit, key) }

        let options = AttributedString.MarkdownParsingOptions(interpretedSyntax: .inlineOnlyPreservingWhitespace)
        let parsed = (try? AttributedString(markdown: text, options: options)) ?? AttributedString(text)
        let baseFont = UIFont.systemFont(ofSize: fontSize, weight: weight)
        let paragraph = NSMutableParagraphStyle()
        paragraph.lineSpacing = lineSpacing
        paragraph.lineBreakMode = .byWordWrapping

        let mutable = NSMutableAttributedString(parsed)
        let fullRange = NSRange(location: 0, length: mutable.length)
        mutable.addAttribute(.paragraphStyle, value: paragraph, range: fullRange)
        mutable.addAttribute(.foregroundColor, value: color, range: fullRange)

        // Inline code keeps its codes as words.
        var code: [NSRange] = []
        // Apply base/styled fonts per run so bold, italic, inline code and links match SwiftUI MarkdownView.
        mutable.enumerateAttributes(in: fullRange, options: []) { attrs, range, _ in
            var runFont = baseFont
            if let intent = attrs[NSAttributedString.Key("NSInlinePresentationIntent")] as? NSNumber {
                let bits = InlinePresentationIntent(rawValue: intent.uintValue)
                if bits.contains(.code) {
                    code.append(range)
                    runFont = UIFont.monospacedSystemFont(ofSize: max(13, fontSize - 1.5), weight: .regular)
                    mutable.addAttribute(.backgroundColor, value: UIColor(Palette.surface3), range: range)
                } else {
                    var traits: UIFontDescriptor.SymbolicTraits = []
                    if bits.contains(.stronglyEmphasized) { traits.insert(.traitBold) }
                    if bits.contains(.emphasized) { traits.insert(.traitItalic) }
                    if !traits.isEmpty, let desc = baseFont.fontDescriptor.withSymbolicTraits(traits) {
                        runFont = UIFont(descriptor: desc, size: fontSize)
                    }
                }
            }
            mutable.addAttribute(.font, value: runFont, range: range)
            if attrs[.link] != nil {
                mutable.addAttribute(.foregroundColor, value: UIColor(Palette.primaryActive), range: range)
                mutable.addAttribute(.underlineStyle, value: NSUnderlineStyle.single.rawValue, range: range)
            }
        }

        // Also handle SwiftUI AttributedString inlinePresentationIntent directly in case UIKit omitted NSInlinePresentationIntent.
        var utf16Offset = 0
        for run in parsed.runs {
            let chunk = String(parsed[run.range].characters)
            let len = chunk.utf16.count
            defer { utf16Offset += len }
            guard len > 0, utf16Offset + len <= mutable.length else { continue }
            let range = NSRange(location: utf16Offset, length: len)
            if let intent = run.inlinePresentationIntent {
                if intent.contains(.code) {
                    code.append(range)
                    mutable.addAttribute(.font, value: UIFont.monospacedSystemFont(ofSize: max(13, fontSize - 1.5), weight: .regular), range: range)
                    mutable.addAttribute(.backgroundColor, value: UIColor(Palette.surface3), range: range)
                } else {
                    var traits: UIFontDescriptor.SymbolicTraits = []
                    if intent.contains(.stronglyEmphasized) { traits.insert(.traitBold) }
                    if intent.contains(.emphasized) { traits.insert(.traitItalic) }
                    if !traits.isEmpty, let desc = baseFont.fontDescriptor.withSymbolicTraits(traits) {
                        mutable.addAttribute(.font, value: UIFont(descriptor: desc, size: fontSize), range: range)
                    }
                }
            }
            if let link = run.link {
                mutable.addAttribute(.link, value: FileChip.link(link, chips), range: range)
                mutable.addAttribute(.foregroundColor, value: UIColor(Palette.primaryActive), range: range)
                mutable.addAttribute(.underlineStyle, value: NSUnderlineStyle.single.rawValue, range: range)
            }
        }

        // A reply's found file paths (Task 640 ⑨) before its emotes: both take the place of their words.
        FileChip.draw(chips, parsed: parsed, in: mutable, fontSize: fontSize, code: &code)
        let drawn = HomeEmotes.matches(in: mutable.string).filter { match in
            !code.contains { NSIntersectionRange($0, match.range).length > 0 }
        }
        EmoteText.draw(drawn, in: mutable)

        let frozen = NSAttributedString(attributedString: mutable)
        if cacheable {
            if cache.count > 1200 { cache.removeAll(keepingCapacity: true) }
            cache[key] = frozen
        }
        return (frozen, key)
    }

    static func plain(
        _ text: String,
        fontSize: CGFloat,
        lineSpacing: CGFloat = 5,
        color: UIColor = UIColor(Palette.ink)
    ) -> (NSAttributedString, String) {
        let emotes = HomeEmotes.plainMatches(in: text)
        let key = "plain|\(fontSize)|\(lineSpacing)|\(color.description)|\(text)" + EmoteText.key(emotes)
        if let hit = cache[key] { return (hit, key) }
        let paragraph = NSMutableParagraphStyle()
        paragraph.lineSpacing = lineSpacing
        paragraph.lineBreakMode = .byWordWrapping
        let attrs: [NSAttributedString.Key: Any] = [
            .font: UIFont.systemFont(ofSize: fontSize),
            .foregroundColor: color,
            .paragraphStyle: paragraph,
        ]
        let mutable = NSMutableAttributedString(string: text, attributes: attrs)
        EmoteText.draw(emotes, in: mutable)
        let built = NSAttributedString(attributedString: mutable)
        if cache.count > 1200 { cache.removeAll(keepingCapacity: true) }
        cache[key] = built
        return (built, key)
    }
}

import CatCafeKit
import SwiftUI
import UIKit

/// What the host found for the file paths in a conversation's cat replies (Task 640 ⑨), per message. A reply is asked
/// about once, with its own words (`ChatReferences.candidates`); the gateway answers only for words the message has.
@MainActor @Observable
final class FileReferences {
    private(set) var found: [String: [String: ChatReferenceTarget]] = [:]
    @ObservationIgnored private var asked: [String: String] = [:]
    @ObservationIgnored let conversationId: String
    @ObservationIgnored private let client: () -> GatewayClient?

    init(conversationId: String, client: @escaping () -> GatewayClient?) {
        self.conversationId = conversationId
        self.client = client
    }

    /// What a reply row hands its words: the message, and what its paths turned out to be.
    func context(for messageId: String) -> FileChipContext {
        FileChipContext(messageId: messageId, found: found[messageId] ?? [:])
    }

    func lookUp(_ message: Message) async {
        guard message.author.kind == .cat, !message.unfinished else { return }
        var seen = Set<String>()
        var asks: [String] = []
        for text in message.earlier.map(\.text) + [message.text] {
            for reference in ChatReferences.candidates(in: text) where seen.insert(reference).inserted { asks.append(reference) }
        }
        let signature = asks.joined(separator: "\u{1}")
        guard !asks.isEmpty, asked[message.id] != signature, let client = client() else { return }
        asked[message.id] = signature
        do {
            found[message.id] = try await client.references(conversationId: conversationId, messageId: message.id, asks)
        } catch {
            // Gone from the screen, or the desktop away for now (the line broke, or its workspace is restarting):
            // asked again when the reply shows. A gateway that said no (an older one has no such route) is not asked
            // again; the paths stay words.
            if Task.isCancelled || (error as? GatewayError)?.isDesktopAway == true { asked[message.id] = nil }
        }
    }

    func preview(_ open: FileChip.Open) async throws -> ChatReferencePreview {
        guard let client = client() else { throw GatewayError.notPaired }
        return try await client.referencePreview(conversationId: conversationId, messageId: open.messageId, reference: open.reference)
    }
}

/// A reply's message and its found paths, as the words of that reply are drawn (`SelectableAttributed.inlineMarkdown`).
struct FileChipContext: Equatable {
    let messageId: String
    let found: [String: ChatReferenceTarget]
}

extension EnvironmentValues {
    @Entry var fileChips: FileChipContext? = nil
}

extension View {
    /// The words of a cat reply draw its found file paths as tags, and ask about them once it has settled.
    @MainActor func fileChips(_ message: Message, in references: FileReferences) -> some View {
        environment(\.fileChips, references.context(for: message.id))
            .task(id: "\(message.id)|\(message.unfinished)|\(message.text.utf16.count)") { await references.lookUp(message) }
    }
}

/// A found path drawn as the desktop's chip (`chat-reference.module.css` `.chip`): the file's kind, its name, `:line`.
/// It is one character of the words, as a drawn emote is, holding what was written (`HomeEmotes.codeKey`), so a copy
/// or a quote gives the path back; a tap opens it (`urlKey`).
@MainActor
enum FileChip {
    static let urlKey = NSAttributedString.Key("CatCafeFileChipURL")
    private static let scheme = "catcafe-file"

    /// A path in a message, as the preview asks for it.
    struct Open: Identifiable, Hashable {
        let messageId: String
        let reference: String
        var id: String { messageId + "\u{1}" + reference }
    }

    static func url(_ open: Open) -> URL? {
        var parts = URLComponents()
        parts.scheme = scheme
        parts.host = "open"
        parts.queryItems = [URLQueryItem(name: "m", value: open.messageId), URLQueryItem(name: "r", value: open.reference)]
        return parts.url
    }

    static func open(_ url: URL) -> Open? {
        guard url.scheme == scheme, let items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems,
              let message = items.first(where: { $0.name == "m" })?.value, !message.isEmpty,
              let reference = items.first(where: { $0.name == "r" })?.value, !reference.isEmpty else { return nil }
        return Open(messageId: message, reference: reference)
    }

    /// What the drawn words' cache key adds: the message, and the found paths they have.
    static func key(_ context: FileChipContext?, _ text: String) -> String {
        guard let context else { return "" }
        let drawn = context.found.keys.filter { text.contains($0) }.sorted()
            .map { "\($0)=\(context.found[$0]?.kind.rawValue ?? "")" }
        return "|chips:\(context.messageId):" + drawn.joined(separator: ",")
    }

    /// A file link in a reply (`[说明](docs/x.md#L12)`) opens the preview of that message's path.
    static func link(_ url: URL, _ context: FileChipContext?) -> URL {
        guard let context, let path = WorkspacePath(url) else { return url }
        return Self.url(Open(messageId: context.messageId, reference: path.reference)) ?? url
    }

    /// Draws the found paths of `parsed` (whose words `text` holds) as chips, last first, and moves `code` (the inline
    /// code ranges) to match: a chip is one character where its words were several.
    static func draw(_ context: FileChipContext?, parsed: AttributedString, in text: NSMutableAttributedString,
                     fontSize: CGFloat, code: inout [NSRange]) {
        guard let context, !context.found.isEmpty else { return }
        for located in ChatReferences.locate(in: parsed).reversed() {
            guard let target = context.found[located.reference], located.range.upperBound <= text.length,
                  let url = Self.url(Open(messageId: context.messageId, reference: located.reference)) else { continue }
            var attributes = text.attributes(at: located.range.location, effectiveRange: nil)
            let font = attributes[.font] as? UIFont ?? UIFont.systemFont(ofSize: fontSize)
            let look = Look(target, written: located.reference)
            let image = picture(look, fontSize: fontSize)
            let attachment = NSTextAttachment()
            attachment.image = image
            attachment.bounds = CGRect(origin: CGPoint(x: 0, y: ((font.capHeight - image.size.height) / 2).rounded()), size: image.size)
            attachment.accessibilityLabel = look.spoken
            for key in [NSAttributedString.Key.backgroundColor, .link, .underlineStyle] { attributes[key] = nil }
            attributes[.attachment] = attachment
            attributes[HomeEmotes.codeKey] = text.attributedSubstring(from: located.range).string
            attributes[urlKey] = url
            text.replaceCharacters(in: located.range, with: NSAttributedString(string: "\u{FFFC}", attributes: attributes))
            let shrink = located.range.length - 1
            code = code.compactMap { (range: NSRange) -> NSRange? in
                if NSIntersectionRange(range, located.range).length > 0 { return nil }
                return range.location >= located.range.upperBound ? NSRange(location: range.location - shrink, length: range.length) : range
            }
        }
    }

    /// What a chip shows: the host's name for the file (the written path's last part when the file is gone), the line.
    struct Look: Hashable {
        let kind: ChatReferenceTarget.Kind
        let name: String
        let line: Int?
        let symbol: FileKind

        init(_ target: ChatReferenceTarget, written: String) {
            kind = target.kind
            let path = written.replacingOccurrences(of: #":[1-9][0-9]*(?::[1-9][0-9]*)?$"#, with: "", options: .regularExpression)
            let last = path.split(separator: "/").last.map(String.init) ?? path
            name = target.name ?? last
            let suffix = written.range(of: #":[1-9][0-9]*(?::[1-9][0-9]*)?$"#, options: .regularExpression)
            line = target.line ?? suffix.flatMap { written[$0].dropFirst().split(separator: ":").first }.flatMap { Int($0) }
            symbol = FileKind(name: name, directory: target.kind == .directory, mime: target.mime)
        }

        var spoken: String {
            [name, line.map { "line \($0)" }, kind == .missing ? "missing" : nil].compactMap { $0 }.joined(separator: ", ")
        }
    }

    private static var pictures: [String: UIImage] = [:]

    /// The chip as a picture: white with a hairline edge, or no fill and a dashed edge for a file that is gone.
    private static func picture(_ look: Look, fontSize: CGFloat) -> UIImage {
        let key = "\(look.hashValue)|\(fontSize)"
        if let hit = pictures[key] { return hit }
        let font = UIFont.systemFont(ofSize: max(13, fontSize - 2))
        let gone = look.kind == .missing
        let name = NSAttributedString(string: look.name, attributes: [
            .font: font, .foregroundColor: UIColor(gone ? Palette.muted : Palette.ink),
            .paragraphStyle: { let p = NSMutableParagraphStyle(); p.lineBreakMode = .byTruncatingMiddle; return p }(),
        ])
        let line = look.line.map { NSAttributedString(string: ":\($0)", attributes: [.font: font, .foregroundColor: UIColor(Palette.muted)]) }
        let icon = round(font.pointSize)
        let height = ceil(font.lineHeight) + 6
        let nameWidth = min(ceil(name.size().width), 200)
        let lineWidth = line.map { ceil($0.size().width) } ?? 0
        let width = 5 + icon + 5 + nameWidth + lineWidth + 7
        let image = UIGraphicsImageRenderer(size: CGSize(width: width + 2, height: height)).image { _ in
            let box = UIBezierPath(roundedRect: CGRect(x: 1.5, y: 0.5, width: width - 1, height: height - 1), cornerRadius: 6)
            if !gone {
                UIColor.white.setFill()
                box.fill()
            }
            UIColor(gone ? Palette.hairlineStrong : Palette.hairline).setStroke()
            box.lineWidth = 1
            if gone { box.setLineDash([3, 2], count: 2, phase: 0) }
            box.stroke()
            look.symbol.draw(in: CGRect(x: 1 + 5, y: (height - icon) / 2, width: icon, height: icon), faded: gone)
            let textY = (height - font.lineHeight) / 2
            name.draw(with: CGRect(x: 1 + 5 + icon + 5, y: textY, width: nameWidth, height: font.lineHeight),
                      options: [.usesLineFragmentOrigin, .truncatesLastVisibleLine], context: nil)
            line?.draw(at: CGPoint(x: 1 + 5 + icon + 5 + nameWidth, y: textY))
        }
        image.accessibilityLabel = look.spoken
        if pictures.count > 300 { pictures.removeAll(keepingCapacity: true) }
        pictures[key] = image
        return image
    }
}

/// A file's kind as the desktop marks it (`ChatReferenceIcon.tsx`): a folder, an Office file's letter on its colour,
/// code, a picture, or a page.
enum FileKind: Hashable {
    case folder, office(letter: String, color: UInt32), code, picture, text, other

    init(name: String, directory: Bool, mime: String?) {
        let ext = name.split(separator: ".").count > 1 ? name.split(separator: ".").last.map { $0.lowercased() } ?? "" : ""
        if directory {
            self = .folder
        } else if let office = ["pptx": ("P", 0xC9532D), "ppt": ("P", 0xC9532D), "docx": ("W", 0x3B67A8), "doc": ("W", 0x3B67A8),
                                "xlsx": ("X", 0x2F7A4D), "xls": ("X", 0x2F7A4D), "pdf": ("PDF", 0xB8392F)][ext] {
            self = .office(letter: office.0, color: UInt32(office.1))
        } else if name.range(of: #"\.(?:[cm]?[jt]sx?|py|rs|go|sh|css|html|json|ya?ml|toml|swift)$"#, options: [.regularExpression, .caseInsensitive]) != nil {
            self = .code
        } else if mime?.hasPrefix("image/") == true || ["png", "jpg", "jpeg", "gif", "webp", "heic", "svg"].contains(ext) {
            self = .picture
        } else if ["md", "mdx", "txt"].contains(ext) {
            self = .text
        } else {
            self = .other
        }
    }

    /// The kind's word in the preview's line (`chatReferenceFileType`): Folder, Markdown, or the extension in capitals.
    static func typeWord(name: String, directory: Bool) -> String? {
        if directory { return nil }
        let ext = name.split(separator: ".").count > 1 ? name.split(separator: ".").last.map { $0.lowercased() } ?? "" : ""
        let words = ["md": "Markdown", "mdx": "Markdown", "pptx": "PowerPoint", "ppt": "PowerPoint", "docx": "Word",
                     "doc": "Word", "xlsx": "Excel", "xls": "Excel", "pdf": "PDF"]
        return words[ext] ?? (ext.isEmpty ? nil : ext.uppercased())
    }

    var systemName: String {
        switch self {
        case .folder: "folder.fill"
        case .office: "doc"
        case .code: "chevron.left.forwardslash.chevron.right"
        case .picture: "photo"
        case .text: "doc.text"
        case .other: "doc"
        }
    }

    func draw(in rect: CGRect, faded: Bool) {
        if case .office(let letter, let color) = self, !faded {
            UIColor(Color(hex: color)).setFill()
            UIBezierPath(roundedRect: rect, cornerRadius: 3).fill()
            let shown = NSAttributedString(string: letter, attributes: [
                .font: UIFont.systemFont(ofSize: rect.height * (letter.count > 1 ? 0.4 : 0.6), weight: .bold),
                .foregroundColor: UIColor.white,
            ])
            let fit = shown.size()
            shown.draw(at: CGPoint(x: rect.midX - fit.width / 2, y: rect.midY - fit.height / 2))
            return
        }
        var tint = UIColor(Palette.muted)
        if case .folder = self, !faded { tint = UIColor(Color(hex: 0xC2A567)) }
        let configuration = UIImage.SymbolConfiguration(pointSize: rect.height * 0.78, weight: .regular)
        guard let symbol = UIImage(systemName: systemName, withConfiguration: configuration)?
            .withTintColor(tint, renderingMode: .alwaysOriginal) else { return }
        // Whole inside its square, however wide the symbol is (`</>` is wider than tall), so it never reaches the name.
        let scale = min(1, rect.width / symbol.size.width, rect.height / symbol.size.height)
        let fit = CGSize(width: symbol.size.width * scale, height: symbol.size.height * scale)
        symbol.draw(in: CGRect(x: rect.midX - fit.width / 2, y: rect.midY - fit.height / 2, width: fit.width, height: fit.height))
    }
}

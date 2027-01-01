import CatCafeKit
import Foundation
import Observation
import SwiftUI
import UIKit

/// The household cat emotes' pictures (`GET /v1/emotes/<id>`), the ones the desktop shows, read once each and kept on
/// disk as long as the gateway says (a day). Until one is here, or when the Mac has none (a gateway older than
/// emotes), its code shows as words. The messages read through `SelectableAttributed`, which has no app at hand, so
/// there is one of these.
@MainActor
@Observable
final class EmoteImages {
    static let shared = EmoteImages()

    /// The gateway the pictures are read from. Setting it drops what was on its way.
    @ObservationIgnored var client: GatewayClient? {
        didSet {
            let client = client
            bytes.connect(client.map { client in { src in try await client.media(src) } })
            asked = []
            askedStickers = []
        }
    }
    /// Read by the views that draw emotes: a picture arriving draws them again.
    private(set) var pictures: [String: EmotePicture] = [:]
    /// Catalogue stickers stuck on a cat's message from the desktop (`GET /v1/stickers/<id>`), by id.
    private(set) var stickers: [String: UIImage] = [:]
    @ObservationIgnored private var askedStickers: Set<String> = []
    /// Each picture as drawn beside letters of one size (`drawn`), by `<id>|<points>`.
    @ObservationIgnored private var drawnCache: [String: UIImage] = [:]
    @ObservationIgnored private var asked: Set<String> = []
    @ObservationIgnored private let bytes: MediaCache

    private init() {
        bytes = MediaCache(disk: DiskStore(folder: "CatCafeEmotes"))
    }

    /// The picture for `emote`, asked for when it is not here yet.
    func picture(_ emote: HomeEmote) -> EmotePicture? {
        if let hit = pictures[emote.id] { return hit }
        load(emote)
        return nil
    }

    /// `emote` as it is drawn beside letters of `pointSize`: the cat without the square's empty margins, sized by
    /// `HomeEmotes.drawnSize`, with 1.5 points clear on each side as the desktop's. Nil until its picture is here.
    func drawn(_ emote: HomeEmote, pointSize: CGFloat) -> UIImage? {
        guard let picture = picture(emote) else { return nil }
        let key = "\(emote.id)|\(pointSize)"
        if let hit = drawnCache[key] { return hit }
        let size = HomeEmotes.drawnSize(share: picture.share, pointSize: pointSize)
        let image = UIGraphicsImageRenderer(size: CGSize(width: size.width + 3, height: size.height)).image { _ in
            picture.image.draw(in: CGRect(x: 1.5, y: 0, width: size.width, height: size.height))
        }
        image.accessibilityLabel = emote.enName
        drawnCache[key] = image
        return image
    }

    private func load(_ emote: HomeEmote) {
        guard client != nil, asked.insert(emote.id).inserted else { return }
        let generation = bytes.generation
        Task {
            do {
                guard let data = try await bytes.data("/v1/emotes/\(emote.id)"), generation == bytes.generation,
                      let image = UIImage(data: data)
                else { return }
                pictures[emote.id] = EmotePicture(cutting: image)
            } catch GatewayError.http(404, _, _) {
                // The Mac has no such picture: the code stays words until the next pairing.
            } catch {
                // Offline, say: asked again the next time a message with it is drawn.
                if generation == bytes.generation { asked.remove(emote.id) }
            }
        }
    }

    /// A catalogue sticker's picture, asked for when it is not here yet; nil until it is (the strip shows a soft square).
    func sticker(_ id: String) -> UIImage? {
        if let hit = stickers[id] { return hit }
        guard client != nil, askedStickers.insert(id).inserted else { return nil }
        let generation = bytes.generation
        Task {
            do {
                guard let data = try await bytes.data("/v1/stickers/\(id)"), generation == bytes.generation,
                      let image = UIImage(data: data)
                else { return }
                stickers[id] = image
            } catch GatewayError.http(404, _, _) {
                // The Mac has no such sticker: the soft square stays.
            } catch {
                if generation == bytes.generation { askedStickers.remove(id) }
            }
        }
        return nil
    }

    /// Unpaired: the pictures go with the pairing, as the others do.
    func clear() {
        pictures = [:]
        stickers = [:]
        drawnCache = [:]
        asked = []
        askedStickers = []
        bytes.clear()
    }
}

/// An emote's picture with the empty margins of its square cut off, and how much of the square's width and height the
/// cat takes. The desktop draws the whole square, so a wide picture such as [贴贴] is small there in height; cut, it can
/// be drawn as large without opening the line (`HomeEmotes.drawnSize`). The host's pictures stay square: only the
/// phone cuts them.
struct EmotePicture {
    let image: UIImage
    let share: CGSize

    init(cutting image: UIImage) {
        guard let picture = image.cgImage, let alpha = Self.alpha(picture),
              let box = HomeEmotes.drawnBox(alpha: alpha, width: picture.width, height: picture.height),
              let cut = picture.cropping(to: CGRect(x: box.x, y: box.y, width: box.width, height: box.height))
        else {
            self.image = image
            share = CGSize(width: 1, height: 1)
            return
        }
        self.image = UIImage(cgImage: cut, scale: image.scale, orientation: image.imageOrientation)
        share = CGSize(width: CGFloat(box.width) / CGFloat(picture.width), height: CGFloat(box.height) / CGFloat(picture.height))
    }

    /// The picture's alpha, one byte a pixel, row by row from the top (as `cropping(to:)` counts).
    private static func alpha(_ picture: CGImage) -> [UInt8]? {
        let width = picture.width, height = picture.height
        var alpha = [UInt8](repeating: 0, count: width * height)
        let drawn = alpha.withUnsafeMutableBytes { bytes -> Bool in
            guard let context = CGContext(data: bytes.baseAddress, width: width, height: height, bitsPerComponent: 8,
                                          bytesPerRow: width, space: CGColorSpaceCreateDeviceGray(),
                                          bitmapInfo: CGImageAlphaInfo.alphaOnly.rawValue)
            else { return false }
            context.draw(picture, in: CGRect(x: 0, y: 0, width: width, height: height))
            return true
        }
        return drawn ? alpha : nil
    }
}

/// Emotes drawn in a message's text: each known code whose picture is here becomes that picture, one character
/// holding its code (`HomeEmotes.codeKey`), so a quote or a copy gets the code back (`HomeEmotes.expand`).
@MainActor
enum EmoteText {
    /// What the drawn text's cache key adds: the emotes of `matches` whose pictures are here, so a picture arriving
    /// makes a new key. Asks for the others.
    static func key(_ matches: [HomeEmotes.Match]) -> String {
        let ready = matches.filter { EmoteImages.shared.picture($0.emote) != nil }.map(\.emote.id)
        return ready.isEmpty ? "" : "|emotes:" + ready.joined(separator: ",")
    }

    /// Draws `matches` (ranges of `text`) whose pictures are here, in the size of the words around each (their font),
    /// centred on the letters as the desktop's are.
    static func draw(_ matches: [HomeEmotes.Match], in text: NSMutableAttributedString) {
        for match in matches.reversed() {
            guard match.range.upperBound <= text.length else { continue }
            var attributes = text.attributes(at: match.range.location, effectiveRange: nil)
            guard let font = attributes[.font] as? UIFont,
                  let image = EmoteImages.shared.drawn(match.emote, pointSize: font.pointSize)
            else { continue }
            let attachment = NSTextAttachment()
            attachment.image = image
            attachment.bounds = CGRect(origin: CGPoint(x: 0, y: rise(image, font)), size: image.size)
            attributes[.attachment] = attachment
            attributes[HomeEmotes.codeKey] = match.emote.code
            text.replaceCharacters(in: match.range, with: NSAttributedString(string: "\u{FFFC}", attributes: attributes))
        }
    }

    /// `text` (Markdown read for SwiftUI) as words with its emotes drawn, for the texts that are not selected in a
    /// text view: a todo's original words, a card's, a reply while it streams in. Inline code keeps its codes, and a
    /// link its words: a picture in a `Text` would drop where it goes.
    /// `font` is the words' own, for the pictures' size and place.
    static func inline(_ text: AttributedString, font: UIFont) -> Text {
        drawn(text, matches: HomeEmotes.matches(in: String(text.characters)), font: font)
    }

    /// Words that are not Markdown (a comment, a note on a work, a quoted passage) with their emotes drawn, a code in
    /// backticks kept as words as in his own messages (`SelectableAttributed.plain`).
    static func plain(_ text: String, font: UIFont) -> Text {
        drawn(AttributedString(text), matches: HomeEmotes.plainMatches(in: text), font: font)
    }

    /// `text` with `matches` (ranges of its characters) drawn where their pictures are here.
    private static func drawn(_ text: AttributedString, matches: [HomeEmotes.Match], font: UIFont) -> Text {
        let words = String(text.characters)
        var shown = Text("")
        var start = text.startIndex
        var any = false
        for match in matches {
            guard let found = Range(match.range, in: words) else { continue }
            let lower = text.unicodeScalars.index(text.startIndex, offsetBy: words.unicodeScalars.distance(from: words.startIndex, to: found.lowerBound))
            let upper = text.unicodeScalars.index(lower, offsetBy: words.unicodeScalars[found].count)
            guard lower >= start,
                  !text[lower..<upper].runs.contains(where: { $0.inlinePresentationIntent?.contains(.code) == true || $0.link != nil }),
                  let image = EmoteImages.shared.drawn(match.emote, pointSize: font.pointSize)
            else { continue }
            shown = shown + Text(AttributedString(text[start..<lower]))
                + Text(Image(uiImage: image)).baselineOffset(rise(image, font)).accessibilityLabel(match.emote.enName)
            start = upper
            any = true
        }
        guard any else { return Text(text) }
        return shown + Text(AttributedString(text[start..<text.endIndex]))
    }

    /// How far the picture's bottom sits from the line's baseline: its middle on the middle of the capitals.
    private static func rise(_ image: UIImage, _ font: UIFont) -> CGFloat {
        ((font.capHeight - image.size.height) / 2).rounded()
    }
}

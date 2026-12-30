import CatCafeKit
import Foundation
import Observation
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
        }
    }
    /// Read by the views that draw emotes: a picture arriving draws them again.
    private(set) var images: [String: UIImage] = [:]
    @ObservationIgnored private var asked: Set<String> = []
    @ObservationIgnored private let bytes: MediaCache

    private init() {
        bytes = MediaCache(disk: DiskStore(folder: "CatCafeEmotes"))
    }

    /// The picture for `emote`, asked for when it is not here yet.
    func image(_ emote: HomeEmote) -> UIImage? {
        if let hit = images[emote.id] { return hit }
        load(emote)
        return nil
    }

    private func load(_ emote: HomeEmote) {
        guard client != nil, asked.insert(emote.id).inserted else { return }
        let generation = bytes.generation
        Task {
            do {
                guard let data = try await bytes.data("/v1/emotes/\(emote.id)"), generation == bytes.generation,
                      let image = UIImage(data: data)
                else { return }
                image.accessibilityLabel = emote.enName
                images[emote.id] = image
            } catch GatewayError.http(404, _, _) {
                // The Mac has no such picture: the code stays words until the next pairing.
            } catch {
                // Offline, say: asked again the next time a message with it is drawn.
                if generation == bytes.generation { asked.remove(emote.id) }
            }
        }
    }

    /// Unpaired: the pictures go with the pairing, as the others do.
    func clear() {
        images = [:]
        asked = []
        bytes.clear()
    }
}

/// Emotes drawn in a message's text: each known code whose picture is here becomes that picture, one character
/// holding its code (`HomeEmotes.codeKey`), so a quote or a copy gets the code back (`HomeEmotes.expand`).
@MainActor
enum EmoteText {
    /// What the drawn text's cache key adds: the emotes of `matches` whose pictures are here, so a picture arriving
    /// makes a new key. Asks for the others.
    static func key(_ matches: [HomeEmotes.Match]) -> String {
        let ready = matches.filter { EmoteImages.shared.image($0.emote) != nil }.map(\.emote.id)
        return ready.isEmpty ? "" : "|emotes:" + ready.joined(separator: ",")
    }

    /// Draws `matches` (ranges of `text`) whose pictures are here, in the size of the words around each (their font),
    /// sitting on the line as the desktop's do (a little taller than the letters, centred on them).
    static func draw(_ matches: [HomeEmotes.Match], in text: NSMutableAttributedString) {
        for match in matches.reversed() {
            guard match.range.upperBound <= text.length, let image = EmoteImages.shared.image(match.emote) else { continue }
            var attributes = text.attributes(at: match.range.location, effectiveRange: nil)
            guard let font = attributes[.font] as? UIFont else { continue }
            let side = (font.pointSize * 1.3).rounded()
            let attachment = NSTextAttachment()
            attachment.image = image
            attachment.bounds = CGRect(x: 0, y: ((font.capHeight - side) / 2).rounded(), width: side, height: side)
            attributes[.attachment] = attachment
            attributes[HomeEmotes.codeKey] = match.emote.code
            text.replaceCharacters(in: match.range, with: NSAttributedString(string: "\u{FFFC}", attributes: attributes))
        }
    }
}

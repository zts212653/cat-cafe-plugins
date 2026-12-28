import CatCafeKit
import Foundation
import Observation
import SwiftUI
import UIKit

/// The picture behind the phone's pages, as the desktop has one behind its own: the desktop's by default, or one he
/// picks here, and how strongly it shows. Both stay on this phone; the desktop's strength is measured against the
/// desktop's text and is not used. The picture last shown is kept on disk, so a page opens with it before the Mac answers.
@MainActor
@Observable
final class BackgroundSetting {
    private static let choiceKey = "background.choice"
    /// `{url, value}`: the strength he set, for the picture he set it on.
    private static let opacityKey = "background.opacity"
    private static let keptKey = "background.kept"
    /// A picture can be drawn again at the same path; it is read again after this long.
    private static let recheckAfter: TimeInterval = 24 * 60 * 60

    private(set) var choice: BackgroundChoice
    /// What the Mac offers; nil until it answered, or when it is older than backgrounds (`macHasBackgrounds`).
    private(set) var offer: BackgroundOffer?
    private(set) var macHasBackgrounds: Bool?
    /// The picture on the screen now, and the path the host keeps it at. Set together, only once it is decoded.
    private(set) var image: UIImage?
    private(set) var imageURL: String?
    /// The strongest it may show with every text still readable.
    private(set) var readable = BackgroundReadability.most
    private(set) var failed = false
    private(set) var thumbnails: [String: UIImage] = [:]
    /// The strength he set and the picture it was set on; another picture starts at its own.
    private var chosen: (url: String, value: Double)?

    @ObservationIgnored private let disk = DiskStore(folder: "CatCafeBackground")
    /// Bumped by `forget`: what was asked for before (another Mac, or none) is dropped when it arrives.
    @ObservationIgnored private var generation = 0
    @ObservationIgnored private var reading: String?
    @ObservationIgnored private var decoding: String?
    @ObservationIgnored private var thumbnailsAsked: Set<String> = []

    init() {
        let defaults = UserDefaults.standard
        choice = BackgroundChoice(stored: defaults.string(forKey: Self.choiceKey))
        if let saved = defaults.dictionary(forKey: Self.opacityKey), let url = saved["url"] as? String, let value = saved["value"] as? Double {
            chosen = (url, min(max(value, 0), BackgroundReadability.most))
        }
        // The kept picture opens the pages before the Mac answers, when it is the one chosen. For the desktop's, the
        // last one it showed stands in until the Mac says what it shows now.
        guard let kept = keptPicture(), stillWanted(kept.url) else { return }
        let gen = generation
        Task { await show(kept.data, url: kept.url, generation: gen) }
    }

    var opacity: Double {
        if let chosen, chosen.url == imageURL { return chosen.value }
        return BackgroundReadability.recommended(readable: readable)
    }

    /// The picture the choice shows, once the Mac said what the desktop shows.
    var wantedURL: String? { choice.url(desktop: offer?.desktop?.url) }

    /// Whether a picture that arrives now is still the one to show: the chosen one, or, for the desktop's before the
    /// Mac said what that is, the one kept from before.
    private func stillWanted(_ url: String) -> Bool {
        if let wanted = wantedURL { return wanted == url }
        return choice == .desktop && offer == nil
    }

    /// Asks the Mac what the desktop shows and what it offers, then shows the picture chosen.
    func refresh(_ client: GatewayClient?) async {
        guard let client else { return }
        let gen = generation
        do {
            let read = try await client.fetchBackground()
            guard gen == generation else { return }
            offer = read
            macHasBackgrounds = read != nil
            failed = false
        } catch is CancellationError {
            return
        } catch {
            if gen == generation { failed = true }
            return
        }
        await load(client)
    }

    func choose(_ next: BackgroundChoice, client: GatewayClient?) {
        choice = next
        UserDefaults.standard.set(next.stored, forKey: Self.choiceKey)
        Task { await load(client) }
    }

    func setOpacity(_ value: Double) {
        guard let url = imageURL else { return }
        let next = (min(max(value, 0), BackgroundReadability.most) * 100).rounded() / 100
        chosen = (url, next)
        UserDefaults.standard.set(["url": url, "value": next], forKey: Self.opacityKey)
    }

    /// The small copy for the picker.
    func thumbnail(_ url: String, client: GatewayClient?) async {
        guard let client, thumbnails[url] == nil, !thumbnailsAsked.contains(url) else { return }
        let gen = generation
        thumbnailsAsked.insert(url)
        var small: UIImage?
        if let data = try? await client.resource(GatewayClient.backgroundImageSrc(url, thumbnail: true)) {
            small = await PictureCache.decode(data, maxPixels: 256)
        }
        guard gen == generation else { return }
        guard let small else {
            thumbnailsAsked.remove(url)
            return
        }
        thumbnails[url] = small
    }

    /// Unpaired or paired to another Mac: his pictures do not stay. What he chose does.
    func forget() {
        generation += 1
        image = nil
        imageURL = nil
        offer = nil
        macHasBackgrounds = nil
        failed = false
        thumbnails = [:]
        thumbnailsAsked = []
        reading = nil
        decoding = nil
        _ = disk.remove(key: "picture")
        UserDefaults.standard.removeObject(forKey: Self.keptKey)
    }

    /// Which picture is kept on disk, while it may still be shown without asking the Mac.
    private func keptURL() -> String? {
        guard let kept = UserDefaults.standard.dictionary(forKey: Self.keptKey), let url = kept["url"] as? String,
              Date().timeIntervalSince1970 - ((kept["at"] as? Double) ?? 0) < Self.recheckAfter else { return nil }
        return url
    }

    /// The picture kept on disk, with its bytes.
    private func keptPicture() -> (url: String, data: Data)? {
        guard let url = keptURL(), let data = disk.read(key: "picture") else { return nil }
        return (url, data)
    }

    /// Shows the wanted picture: as it is if it is on the screen, from disk while the kept one is fresh, else from the Mac.
    private func load(_ client: GatewayClient?) async {
        let gen = generation
        guard let url = wantedURL else {
            // None chosen, or the desktop shows none. Before the Mac answered, the desktop's kept picture stays.
            if offer != nil || choice == .none { clearShown() }
            return
        }
        if imageURL == url, image != nil, keptURL() == url {
            failed = false
            return
        }
        if decoding == url { return }
        if keptURL() == url, let kept = keptPicture() {
            await show(kept.data, url: url, generation: gen)
            return
        }
        guard let client, reading != url else { return }
        reading = url
        defer { if reading == url, gen == generation { reading = nil } }
        do {
            let media = try await client.media(GatewayClient.backgroundImageSrc(url))
            guard gen == generation, stillWanted(url) else { return }
            _ = disk.write(media.data, key: "picture")
            UserDefaults.standard.set(["url": url, "at": Date().timeIntervalSince1970], forKey: Self.keptKey)
            await show(media.data, url: url, generation: gen)
        } catch is CancellationError {
        } catch GatewayError.http(404, _, _) {
            // Taken away on the Mac: nothing behind the pages, as on the desktop when its picture is gone.
            if gen == generation, stillWanted(url) { clearShown() }
        } catch {
            // Offline, say: what is on the screen stays, and the picker says it could not be read.
            if gen == generation, stillWanted(url) { failed = true }
        }
    }

    private func show(_ data: Data, url: String, generation gen: Int) async {
        decoding = url
        let size = Self.screenSize
        let measured = await Task.detached(priority: .userInitiated) { () -> (UIImage, Double)? in
            guard let image = PictureCache.downsample(data, maxPixels: max(size.width, size.height) * 3) else { return nil }
            return (image, Self.readable(image, on: size))
        }.value
        guard gen == generation else { return }
        if decoding == url { decoding = nil }
        guard stillWanted(url) else { return }
        guard let measured else {
            // Not a picture after all: nothing behind the pages, and it is not kept.
            clearShown()
            return
        }
        image = measured.0
        imageURL = url
        readable = measured.1
        failed = false
    }

    private func clearShown() {
        image = nil
        imageURL = nil
        failed = false
        _ = disk.remove(key: "picture")
        UserDefaults.standard.removeObject(forKey: Self.keptKey)
    }

    /// The screen the picture covers, in points.
    static var screenSize: CGSize {
        let scene = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first
        let size = scene?.screen.bounds.size ?? .zero
        return size.width > 0 && size.height > 0 ? size : CGSize(width: 393, height: 852)
    }

    /// The picture as the screen shows it (filling it, centred), small, measured against the quietest text.
    nonisolated static func readable(_ image: UIImage, on screen: CGSize) -> Double {
        let width = 72
        let height = max(1, Int((Double(width) * screen.height / max(screen.width, 1)).rounded()))
        var pixels = [UInt8](repeating: 0, count: width * height * 4)
        let drawn: Bool = pixels.withUnsafeMutableBytes { buffer in
            guard let context = CGContext(data: buffer.baseAddress, width: width, height: height, bitsPerComponent: 8,
                                          bytesPerRow: width * 4, space: CGColorSpaceCreateDeviceRGB(),
                                          bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue),
                  let cg = image.cgImage else { return false }
            let scale = max(Double(width) / Double(cg.width), Double(height) / Double(cg.height))
            let w = Double(cg.width) * scale
            let h = Double(cg.height) * scale
            context.interpolationQuality = .medium
            context.draw(cg, in: CGRect(x: (Double(width) - w) / 2, y: (Double(height) - h) / 2, width: w, height: h))
            return true
        }
        guard drawn else { return BackgroundReadability.most }
        // Premultiplied: back to the colour itself, so a see-through pixel is measured as the page under it.
        for i in stride(from: 0, to: pixels.count, by: 4) where pixels[i + 3] > 0 && pixels[i + 3] < 255 {
            let alpha = Double(pixels[i + 3]) / 255
            for c in 0..<3 { pixels[i + c] = UInt8(min(255, (Double(pixels[i + c]) / alpha).rounded())) }
        }
        // The page colour and the quietest text over it (`Palette.surface1`, `Palette.muted`).
        return BackgroundReadability.readable(rgba: pixels, page: (252, 247, 240), text: (95, 93, 87))
    }
}

/// A page's own ground: the page colour, and the background picture over it as strongly as he set. Each page lays the
/// picture as the whole screen shows it, so it stands still from one page to the next.
struct PageBackdrop: View {
    @Environment(AppModel.self) private var app

    var body: some View {
        let background = app.background
        Palette.surface1
            .overlay {
                if let image = background.image, background.opacity > 0 {
                    GeometryReader { geo in
                        let frame = geo.frame(in: .global)
                        let screen = BackgroundSetting.screenSize
                        // The system draws a half-height sheet a little smaller than it lays it out; the picture keeps
                        // its size on the screen, or it would end short of the sheet's right and bottom edges.
                        let local = frame.width > 0 ? geo.size.width / frame.width : 1
                        Image(uiImage: image)
                            .resizable()
                            .scaledToFill()
                            .frame(width: screen.width * local, height: screen.height * local)
                            .clipped()
                            .offset(x: -frame.minX * local, y: -frame.minY * local)
                    }
                    .opacity(background.opacity)
                    .clipped()
                    .allowsHitTesting(false)
                    .accessibilityHidden(true)
                }
            }
            .ignoresSafeArea()
    }
}

extension View {
    /// The ground of a whole page: the page colour with the background picture over it.
    func pageBackground() -> some View { background(PageBackdrop()) }
}

import Foundation

/// The desktop's background and the pictures the phone can show behind its pages (`GET /v1/background`).
public struct BackgroundOffer: Decodable, Equatable, Sendable {
    /// The desktop's default background: nil when it shows none.
    public struct Picture: Decodable, Equatable, Sendable {
        public let url: String
        public let name: String
    }

    /// One of the desktop's own pictures; `key` names it in the host's words (`backgroundCopy.<key>`).
    public struct Choice: Decodable, Equatable, Sendable, Identifiable {
        public let key: String
        public let url: String
        public var id: String { url }

        public init(key: String, url: String) {
            self.key = key
            self.url = url
        }
    }

    public let desktop: Picture?
    public let choices: [Choice]

    public init(desktop: Picture?, choices: [Choice]) {
        self.desktop = desktop
        self.choices = choices
    }

    private enum Keys: String, CodingKey { case desktop, choices }
    private enum DesktopKeys: String, CodingKey { case kind, url, name }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        let d = try c.nestedContainer(keyedBy: DesktopKeys.self, forKey: .desktop)
        if try d.decode(String.self, forKey: .kind) == "image" {
            desktop = Picture(url: try d.decode(String.self, forKey: .url), name: try d.decode(String.self, forKey: .name))
        } else {
            desktop = nil
        }
        choices = try c.decode([Choice].self, forKey: .choices)
    }
}

/// What he chose to show behind the phone's pages.
public enum BackgroundChoice: Equatable, Sendable {
    /// Whatever the desktop shows by default: it changes when the desktop's does.
    case desktop
    case none
    /// A picture by the path the host keeps it at.
    case picture(String)

    /// As kept on the phone: `desktop`, `none`, or the picture's path.
    public var stored: String {
        switch self {
        case .desktop: "desktop"
        case .none: "none"
        case .picture(let url): url
        }
    }

    public init(stored: String?) {
        switch stored {
        case nil, "desktop": self = .desktop
        case "none": self = .none
        case let url?: self = url.hasPrefix("/") ? .picture(url) : .desktop
        }
    }

    /// The picture shown for this choice, given what the desktop shows.
    public func url(desktop: String?) -> String? {
        switch self {
        case .desktop: desktop
        case .none: nil
        case .picture(let url): url
        }
    }
}

/// How strongly a picture may show behind the phone's text: the desktop's rule (cat-cafe `background-contrast.ts`),
/// measured on the phone's screen. The picture is laid under the page colour at `opacity`; the darkest twentieth of what
/// that makes must still give the quietest text 4.5:1.
public enum BackgroundReadability {
    /// The strongest the slider goes, as on the desktop.
    public static let most = 0.4
    /// What a picture starts at: quiet enough for ordinary work, and never past what stays readable.
    public static let quiet = 0.2

    public static func recommended(readable: Double) -> Double { min(readable, quiet) }

    /// Relative luminance of an sRGB colour, 0–255 a channel (WCAG).
    public static func luminance(_ r: Double, _ g: Double, _ b: Double) -> Double {
        func linear(_ c: Double) -> Double {
            let v = c / 255
            return v <= 0.04045 ? v / 12.92 : pow((v + 0.055) / 1.055, 2.4)
        }
        return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b)
    }

    /// The contrast of dark `text` on the picture under `page` at `opacity`. `rgba` is the picture as the screen shows it,
    /// four bytes a pixel.
    public static func contrast(rgba: [UInt8], page: (Double, Double, Double), text: (Double, Double, Double), opacity: Double) -> Double {
        let count = rgba.count / 4
        guard count > 0 else { return .infinity }
        var values = [Double](repeating: 0, count: count)
        for i in 0..<count {
            let alpha = opacity * Double(rgba[i * 4 + 3]) / 255
            values[i] = luminance(page.0 * (1 - alpha) + Double(rgba[i * 4]) * alpha,
                                  page.1 * (1 - alpha) + Double(rgba[i * 4 + 1]) * alpha,
                                  page.2 * (1 - alpha) + Double(rgba[i * 4 + 2]) * alpha)
        }
        values.sort()
        let at = Double(count - 1) * 0.05
        let low = values[Int(at.rounded(.down))]
        let high = values[Int(at.rounded(.up))]
        let background = low + (high - low) * (at - at.rounded(.down))
        return (background + 0.05) / (luminance(text.0, text.1, text.2) + 0.05)
    }

    /// The largest whole percent up to `most` at which the text still passes 4.5:1; 0 when none does.
    public static func readable(rgba: [UInt8], page: (Double, Double, Double), text: (Double, Double, Double)) -> Double {
        for percent in stride(from: Int(most * 100), through: 0, by: -1) {
            let opacity = Double(percent) / 100
            if contrast(rgba: rgba, page: page, text: text, opacity: opacity) >= 4.5 { return opacity }
        }
        return 0
    }
}

public extension GatewayClient {
    /// `GET /v1/background`; nil when the gateway is older than backgrounds.
    func fetchBackground() async throws -> BackgroundOffer? {
        let (data, http) = try await perform("GET", path: ["v1", "background"], timeout: 15, passing: [404])
        return http.statusCode == 404 ? nil : try decode(BackgroundOffer.self, data)
    }

    /// Where the phone reads a background picture (`/v1/background/image`), for `media` or `resource`.
    static func backgroundImageSrc(_ url: String, thumbnail: Bool = false) -> String {
        var components = URLComponents()
        components.path = "/v1/background/image"
        components.setFormQuery([URLQueryItem(name: "u", value: url)] + (thumbnail ? [URLQueryItem(name: "thumb", value: "1")] : []))
        return components.string ?? components.path
    }
}

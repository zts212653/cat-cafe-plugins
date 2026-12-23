import Foundation

/// What the `@` panel reads besides the cat catalog (`fetchCatsMetadata`), as the desktop's picker reads it.
public extension GatewayClient {
    /// `GET /v1/config/cat-order` → the desktop's cat order.
    func fetchCatOrder() async throws -> [String] {
        let (data, _) = try await perform("GET", path: ["v1", "config", "cat-order"])
        return try decode(CatOrderResponse.self, data).catOrder
    }

    /// `GET /v1/plugins/mention-targets` → the plugin addresses the desktop offers under 「快捷」.
    func fetchMentionTargets() async throws -> [MentionPluginTarget] {
        let (data, _) = try await perform("GET", path: ["v1", "plugins", "mention-targets"])
        return try decode(MentionPluginTargetsResponse.self, data).targets
    }
}

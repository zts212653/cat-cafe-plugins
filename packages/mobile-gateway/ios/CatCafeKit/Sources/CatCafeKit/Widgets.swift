import Foundation

extension MessageBlock {
    /// A small HTML page the cat made (host `html_widget`), without its HTML: the phone reads the page when it shows it.
    public struct Widget: Codable, Hashable, Sendable {
        public var id: String
        public var title: String?
        /// The height the cat asked for, 50-2000 px.
        public var height: Int?

        public init(id: String, title: String? = nil, height: Int? = nil) {
            self.id = id
            self.title = title
            self.height = height
        }
    }
}

/// One widget's page, as the host's block route answers it.
public struct WidgetPage: Hashable, Sendable {
    public var html: String
    public var title: String?
    public var height: Int?

    public init(html: String, title: String? = nil, height: Int? = nil) {
        self.html = html
        self.title = title
        self.height = height
    }

    /// The host's `{threadId, messageId, block: {id, kind, v, html, title?, height?}}`, read as the web reads it
    /// (`parseBlock`): it must be this message's block, an `html_widget` of version 1 with its HTML; anything else is nil.
    public static func parse(_ data: Data, messageId: String, blockId: String) -> WidgetPage? {
        guard let body = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              body["messageId"] as? String == messageId,
              let block = body["block"] as? [String: Any],
              block["id"] as? String == blockId,
              block["kind"] as? String == "html_widget",
              (block["v"] as? NSNumber)?.intValue == 1,
              let html = block["html"] as? String else { return nil }
        return WidgetPage(html: html, title: block["title"] as? String, height: (block["height"] as? NSNumber)?.intValue)
    }
}

extension GatewayClient {
    /// `GET /v1/conversations/:id/messages/:messageId/widgets/:blockId`: one widget's page. The host answers 404 for a
    /// widget it will not show (`GatewayError.http(status: 404, …)`); an answer that is not this widget throws.
    public func widgetPage(conversationId: String, messageId: String, blockId: String) async throws -> WidgetPage {
        let (data, _) = try await perform("GET", path: ["v1", "conversations", conversationId, "messages", messageId, "widgets", blockId],
                                          timeout: 20)
        guard let page = WidgetPage.parse(data, messageId: messageId, blockId: blockId) else {
            throw GatewayError.decoding("not this widget's page")
        }
        return page
    }
}

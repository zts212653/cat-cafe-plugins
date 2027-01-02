import Foundation

/// The file paths in a cat's reply (Task 640 ⑨): the phone asks with the words of that message, never with a place on
/// the Mac, and the gateway answers only for words the message has.
public extension GatewayClient {
    /// `POST /v1/conversations/:id/messages/:messageId/references` → what the host found for each, in order (up to 64).
    func references(conversationId: String, messageId: String, _ references: [String]) async throws -> [String: ChatReferenceTarget] {
        let body = try JSONSerialization.data(withJSONObject: ["references": Array(references.prefix(64))])
        let (data, _) = try await perform("POST", path: ["v1", "conversations", conversationId, "messages", messageId, "references"],
                                          body: body, timeout: 15)
        var found: [String: ChatReferenceTarget] = [:]
        for result in try decode(ChatReferenceResults.self, data).results {
            if let target = result.target { found[result.reference] = target }
        }
        return found
    }

    /// `GET …/references/preview?reference=` → the file's start, or the lines around the one it names.
    func referencePreview(conversationId: String, messageId: String, reference: String) async throws -> ChatReferencePreview {
        let (data, _) = try await perform("GET", path: ["v1", "conversations", conversationId, "messages", messageId, "references", "preview"],
                                          query: [URLQueryItem(name: "reference", value: reference)], timeout: 20)
        return try decode(ChatReferencePreview.self, data)
    }
}

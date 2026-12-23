import Foundation

/// A scheduled task's template: its name, and what a task made from it may set.
public struct ScheduleTemplate: Codable, Sendable, Hashable {
    public let templateId: String
    public let label: String?
    public let paramSchema: JSONValue?

    public init(templateId: String, label: String? = nil, paramSchema: JSONValue? = nil) {
        self.templateId = templateId
        self.label = label
        self.paramSchema = paramSchema
    }

    /// Only such a template wakes a cat at all.
    var takesCat: Bool { paramSchema?.objectValue?["targetCatId"] != nil }
}

public struct ScheduleTemplatesResponse: Codable, Sendable {
    public let templates: [ScheduleTemplate]
}

/// The cat a scheduled task will wake once it is approved, and the conversation its coming run takes the effort from:
/// what he looks at first when he approves. Read as the desktop reads it (`ScheduleRunner.tsx`).
public struct ScheduleRunner: Sendable, Equatable {
    public let catId: String
    /// The task names no cat, so the run falls to the default one.
    public let isDefault: Bool
    /// Nil when no run is coming: already decided, or a deletion.
    public let effortThreadId: String?

    public init?(proposal: JSONValue, templates: [ScheduleTemplate], cats: [HostCatMetadata]) {
        let mutation = proposal["mutation"]
        let kind = mutation?["kind"]?.stringValue
        let task = kind == "create" ? mutation?["task"] : mutation?["taskSnapshot"]
        // An update carries the task's whole new parameters.
        let params = kind == "update" ? mutation?["params"] : task?["params"]
        if let named = params?["targetCatId"]?.stringValue, !named.isEmpty {
            catId = named
            isDefault = false
        } else if templates.first(where: { $0.templateId == task?["templateId"]?.stringValue })?.takesCat == true,
                  let fallback = cats.first(where: { $0.isDefaultResponder == true }) {
            catId = fallback.id
            isDefault = true
        } else {
            return nil
        }
        let status = proposal["status"]?.stringValue
        let waiting = status == "pending" || status == "applying"
        effortThreadId = waiting && kind != "delete" ? task?["deliveryThreadId"]?.stringValue : nil
    }
}

/// How hard a cat thinks in a conversation.
public enum CatEffort: Sendable, Equatable {
    case chosen(String)
    /// Nothing chosen there: the cat's own.
    case inherited
    case unread
}

struct ConversationEffortsResponse: Decodable {
    struct Member: Decodable {
        let catId: String
        let override: String?
    }
    let members: [Member]
}

public extension GatewayClient {
    /// `GET /v1/schedule/templates`.
    func fetchScheduleTemplates() async throws -> [ScheduleTemplate] {
        let (data, _) = try await perform("GET", path: ["v1", "schedule", "templates"])
        return try decode(ScheduleTemplatesResponse.self, data).templates
    }

    /// `GET /v1/conversations/:id/efforts`, for one cat.
    func fetchEffort(of catId: String, in conversationId: String) async -> CatEffort {
        do {
            let (data, _) = try await perform("GET", path: ["v1", "conversations", conversationId, "efforts"])
            let row = try decode(ConversationEffortsResponse.self, data).members.first { $0.catId == catId }
            return row?.override.map(CatEffort.chosen) ?? .inherited
        } catch GatewayError.http(status: 400, _, _) {
            // The shared default conversation holds no effort of its own.
            return .inherited
        } catch {
            return .unread
        }
    }
}

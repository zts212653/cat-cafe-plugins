import Foundation

public extension GatewayClient {
    /// `GET /v1/accounts/usage`; nil when the Mac's Cat Café is older than this page. It reads what is already known and
    /// asks no provider.
    func fetchAccountUsage(language: ShellLanguage) async throws -> AccountUsage? {
        let (data, http) = try await perform("GET", path: ["v1", "accounts", "usage"], query: [Self.words(language)], timeout: 15, passing: [404])
        return http.statusCode == 404 ? nil : try decode(AccountUsage.self, data)
    }

    /// `GET /v1/accounts/:id/trend`.
    func fetchAccountTrend(_ accountId: String, range: AccountTrendRange, language: ShellLanguage) async throws -> AccountTrend {
        let query = [URLQueryItem(name: "range", value: range.rawValue), Self.words(language)]
        let (data, _) = try await perform("GET", path: ["v1", "accounts", accountId, "trend"], query: query, timeout: 15)
        return try decode(AccountTrend.self, data)
    }

    /// `POST /v1/accounts/:id/:family/refresh`: the Mac asks the provider, which can take twenty seconds. What it read is
    /// in the next `fetchAccountUsage`.
    func refreshAccount(_ accountId: String, family: String) async throws {
        _ = try await perform("POST", path: ["v1", "accounts", accountId, family, "refresh"], body: Data("{}".utf8), timeout: 35)
    }

    /// `POST /v1/accounts/:id/:family/switch/preview`: who would move to this account. Changes nothing.
    func previewSwitch(to accountId: String, family: String, everyone: Bool) async throws -> AccountSwitchPlan {
        let data = try await postSwitch(accountId, family, "preview", ["includeOverrides": .bool(everyone)])
        return try decode(AccountSwitchPlan.self, data)
    }

    /// Moves the cats of `plan` and says how it came out. The answer to a switch can be lost on the way, and one sent again
    /// over another line is refused because the first did it. So without a yes, where the cats are now settles it.
    func commitSwitch(_ plan: AccountSwitchPlan, to accountId: String, family: String, everyone: Bool) async -> AccountSwitchOutcome {
        var refusal: (reason: String?, given: Bool) = (nil, false)
        do {
            _ = try await postSwitch(accountId, family, "commit", ["includeOverrides": .bool(everyone), "previewToken": .string(plan.previewToken)])
            return .done
        } catch GatewayError.http(let status, _, let reason) where status < 500 {
            refusal = (reason, true)
        } catch {}
        do {
            return try await hasSwitched(plan, to: accountId, family: family, everyone: everyone) ? .done : .refused(reason: refusal.reason)
        } catch GatewayError.http(let status, _, _) where status < 500 && refusal.given {
            return .refused(reason: refusal.reason)
        } catch {
            return .unknown
        }
    }

    /// Whether the cats of `plan` run on the account now. A new plan for the same move says where each of them is, also one
    /// on an API key, which `fetchAccountUsage` leaves out.
    func hasSwitched(_ plan: AccountSwitchPlan, to accountId: String, family: String, everyone: Bool) async throws -> Bool {
        try await previewSwitch(to: accountId, family: family, everyone: everyone).shows(plan, movedTo: accountId)
    }

    private func postSwitch(_ accountId: String, _ family: String, _ step: String, _ body: [String: JSONValue]) async throws -> Data {
        let sent = try encoder.encode(JSONValue.object(body))
        return try await perform("POST", path: ["v1", "accounts", accountId, family, "switch", step], body: sent, timeout: 30).0
    }

    private static func words(_ language: ShellLanguage) -> URLQueryItem { URLQueryItem(name: "language", value: language.rawValue) }
}

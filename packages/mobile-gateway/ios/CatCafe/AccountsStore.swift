import CatCafeKit
import Foundation
import Observation

/// What each account has left, as the Mac works it out, for the account page and the small bars in the drawer.
@MainActor
@Observable
final class AccountsStore {
    enum Trouble: Equatable {
        /// The Cat Café on the Mac is older than this page.
        case olderMac
        case failed(String)
    }

    private(set) var usage: AccountUsage?
    /// Why the last read brought nothing. What was read before stays on the page.
    private(set) var trouble: Trouble?
    /// The accounts being read from their providers now.
    private(set) var reading: Set<String> = []
    /// Those the provider gave nothing for the last time he asked.
    private(set) var unread: Set<String> = []

    /// The Mac all of this is about.
    @ObservationIgnored private weak var source: GatewayClient?

    func reset() {
        source = nil
        usage = nil
        trouble = nil
        reading = []
        unread = []
    }

    func load(_ client: GatewayClient?) async {
        guard let client else { return }
        source = client
        do {
            let read = try await client.fetchAccountUsage(language: AppLanguage.shared.current)
            guard source === client else { return }
            if let read { take(read) } else { trouble = .olderMac }
        } catch is CancellationError {
        } catch {
            if source === client { trouble = .failed(AppModel.describe(error)) }
        }
    }

    /// Two reads can cross on the way; the later one stands.
    private func take(_ read: AccountUsage) {
        trouble = nil
        if read.now >= usage?.now ?? 0 { usage = read }
    }

    /// Asks the providers again: one account, or all of them. They answer side by side, some in twenty seconds.
    func refresh(_ client: GatewayClient?, only accountId: String? = nil) async {
        guard let client, let usage else { return }
        let asked = usage.families.flatMap { family in
            family.accounts.filter { $0.canRefresh && !reading.contains($0.id) && (accountId == nil || $0.id == accountId) }
                .map { (id: $0.id, family: family.id) }
        }
        let ids = Set(asked.map(\.id))
        reading.formUnion(ids)
        let failed = await withTaskGroup(of: String?.self) { group in
            for account in asked {
                group.addTask {
                    do {
                        try await client.refreshAccount(account.id, family: account.family)
                        return nil
                    } catch {
                        return account.id
                    }
                }
            }
            return await group.reduce(into: Set<String>()) { if let id = $1 { $0.insert(id) } }
        }
        guard source === client else { return }
        await load(client)
        guard source === client else { return }
        reading.subtract(ids)
        unread = unread.subtracting(ids).union(failed)
    }
}

import Foundation

/// `GET /v1/accounts/usage` (F051): what each account has left, worked out on the Mac by the rules the web page uses.
/// The phone draws it and decides nothing about it.
public struct AccountUsage: Decodable, Hashable, Sendable {
    public var now: EpochMs
    public var families: [Family]

    /// One kind of account and the cats that run on it.
    public struct Family: Decodable, Hashable, Sendable, Identifiable {
        /// `claude`, `codex`, `agy` or `kimi`.
        public var id: String
        /// The tightest window its cats run on now, in percent; nil without a reading.
        public var left: Double?
        public var low: Bool
        /// What the numbers of the accounts not in use are of, when that is one pool of several.
        public var comparedPool: String?
        /// Those in use first, then the others, the one to move to first.
        public var accounts: [Account]

        public var inUse: [Account] { accounts.filter(\.inUse) }
        public var spare: [Account] { accounts.filter { !$0.inUse } }
    }

    public struct Cat: Decodable, Hashable, Sendable, Identifiable {
        public var id: String
        public var name: String
    }

    public struct Account: Decodable, Hashable, Sendable, Identifiable {
        public var id: String
        public var name: String
        public var plan: String?
        public var paidThrough: EpochMs?
        public var inUse: Bool
        /// The cats that run on it, told only while their family is on more than one account.
        public var usedBy: [Cat]
        /// The cat to draw beside it.
        public var face: String?
        public var needsSignIn: Bool
        public var readFailed: Bool
        public var canRefresh: Bool
        public var canSwitch: Bool
        public var windows: [Window]
        public var compared: Compared?

        /// The window it is held against the other accounts by.
        public var comparedWindow: Window? { compared.flatMap { compared in windows.first { $0.id == compared.window } } }

        public var readAt: EpochMs? { windows.map(\.observedAt).max() }
    }

    public struct Compared: Decodable, Hashable, Sendable {
        public var window: String
        /// Its name, where it is not the week the others are compared by.
        public var name: String?
    }

    /// One limit of an account, such as its week.
    public struct Window: Decodable, Hashable, Sendable, Identifiable {
        public var id: String
        public var name: String
        /// Heads the windows of one pool, when the account has several.
        public var pool: String?
        public var left: Double?
        public var low: Bool
        public var exhausted: Bool
        /// Its reset has passed: the number is from before it.
        public var elapsed: Bool
        public var notStarted: Bool
        public var resetsAt: EpochMs?
        /// When it resets, in the provider's own words, where they give no time.
        public var resetsText: String?
        public var pace: Pace?
        public var observedAt: EpochMs
    }

    public struct Pace: Decodable, Hashable, Sendable {
        /// What would be left by now at an even pace.
        public var expected: Double
        /// How far off that it is: above zero there is some to spare, below it goes too fast.
        public var points: Int
    }

    public func account(_ id: String) -> Account? { families.lazy.flatMap(\.accounts).first { $0.id == id } }
}

public extension [AccountUsage.Window] {
    /// The windows pool by pool, as they came. Without pools there is one group, with no name.
    var byPool: [(pool: String?, windows: [AccountUsage.Window])] {
        reduce(into: []) { groups, window in
            if let at = groups.firstIndex(where: { $0.pool == window.pool }) { groups[at].windows.append(window) }
            else { groups.append((window.pool, [window])) }
        }
    }
}

public enum AccountTrendRange: String, CaseIterable, Sendable {
    case cycle, day = "24h", week = "7d", month = "30d"
}

/// `GET /v1/accounts/:id/trend`: an account's readings over time, as lines to draw.
public struct AccountTrend: Decodable, Hashable, Sendable {
    public var from: EpochMs
    public var to: EpochMs
    public var now: EpochMs
    /// When the first reading was kept; nil before there is one.
    public var since: EpochMs?
    public var drawable: Bool
    public var lines: [Line]

    public struct Line: Decodable, Hashable, Sendable, Identifiable {
        public var id: String
        public var name: String
        public var points: [Point]
        /// Where it is heading, from its last point on.
        public var forecast: Point?
        public var outlook: Outlook

        /// The reading nearest to `at`; nil before its first one and after its last.
        public func nearest(to at: EpochMs) -> Point? {
            guard let first = points.first, let last = points.last, at >= first.at, at <= last.at else { return nil }
            return points.min { abs($0.at - at) < abs($1.at - at) }
        }
    }

    /// `[ms, percent left]`.
    public struct Point: Decodable, Hashable, Sendable {
        public var at: EpochMs
        public var left: Double

        public init(at: EpochMs, left: Double) {
            self.at = at
            self.left = left
        }

        public init(from decoder: Decoder) throws {
            var pair = try decoder.unkeyedContainer()
            at = EpochMs(try pair.decode(Double.self))
            left = try pair.decode(Double.self)
        }
    }

    /// `lasts`, `usedUp`, `notStarted`, `runsOut` (with the time), or `unknown`.
    public struct Outlook: Decodable, Hashable, Sendable {
        public var kind: String
        public var at: Double?
    }
}

/// What moving a family to another account would do, before it does (`…/switch/preview`).
public struct AccountSwitchPlan: Decodable, Hashable, Sendable {
    /// Sent back with the commit: the Mac refuses it once anything about the plan has changed.
    public var previewToken: String
    /// The cats that move.
    public var targets: [Cat]
    /// Those that stay where they are.
    public var exceptions: [Cat]

    public struct Cat: Decodable, Hashable, Sendable, Identifiable {
        public var catId: String
        public var name: String
        public var previousAccountRef: String?
        public var previousAccountName: String?
        /// False when it cannot move to that account at all, for `reason`.
        public var canSwitch: Bool?
        public var reason: String?

        public var id: String { catId }

        init(catId: String, name: String, previousAccountRef: String? = nil) {
            self.catId = catId
            self.name = name
            self.previousAccountRef = previousAccountRef
        }
    }

    /// The cats this changes for, less those already on `account`.
    public func moving(to account: String) -> [Cat] { targets.filter { $0.previousAccountRef != account } }
    public func staying(besides account: String) -> [Cat] { exceptions.filter { $0.previousAccountRef != account } }

    /// Whether every cat an earlier plan was to move to `account` is on it by the time of this one.
    public func shows(_ earlier: AccountSwitchPlan, movedTo account: String) -> Bool {
        let there = Set((targets + exceptions).filter { $0.previousAccountRef == account }.map(\.catId))
        let moving = earlier.moving(to: account)
        return !moving.isEmpty && moving.allSatisfy { there.contains($0.catId) }
    }
}

/// How a switch came out.
public enum AccountSwitchOutcome: Hashable, Sendable {
    case done
    /// Nothing changed, for this reason if the Mac gave one.
    case refused(reason: String?)
    /// The Mac did not answer, and could not be asked again: it may have happened.
    case unknown
}

public extension AccountUsage {
    /// How long until a window fills up again, as the web's countdown: "5d 10h", "8h 59m", "47m" ("5 天 10 小时").
    static func untilReset(_ ms: EpochMs, language: ShellLanguage) -> String {
        let english = language == .en
        let seconds = max(0, ms) / 1000
        let (days, hours, minutes) = (seconds / 86_400, seconds % 86_400 / 3600, seconds % 3600 / 60)
        if days > 0 {
            let whole = english ? "\(days)d" : "\(days) 天"
            return hours == 0 ? whole : whole + (english ? " \(hours)h" : " \(hours) 小时")
        }
        if hours > 0 {
            let whole = english ? "\(hours)h" : "\(hours) 小时"
            return minutes == 0 ? whole : whole + (english ? " \(minutes)m" : " \(minutes) 分")
        }
        if minutes > 0 { return english ? "\(minutes)m" : "\(minutes) 分钟" }
        return english ? "\(seconds)s" : "\(seconds) 秒"
    }
}

/// Which families appear as bars in the drawer icon, and their width/gap geometry matching the web icon:
/// only families with an account in use (keeping unread ones grey), or three grey placeholders before any are known.
public struct AccountBarsSpec: Equatable, Sendable {
    public var families: [AccountUsage.Family]
    public var barCount: Int
    public var isPlaceholder: Bool
    public var barWidth: Double
    public var barGap: Double

    public init(families: [AccountUsage.Family]) {
        let active = families.filter { !$0.inUse.isEmpty }
        self.families = active
        self.isPlaceholder = active.isEmpty
        self.barCount = active.isEmpty ? 3 : active.count
        let compact = active.count >= 4
        self.barWidth = compact ? 3.6 : 4.8
        self.barGap = compact ? 1.8 : 2.7
    }
}

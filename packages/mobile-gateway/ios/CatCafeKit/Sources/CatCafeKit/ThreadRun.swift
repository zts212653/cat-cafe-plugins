import Foundation

/// What runs in one conversation, as the host judged it: the groups of Home's "Happening now", the most pressing one.
public struct ThreadRun: Codable, Hashable, Sendable {
    /// In the order they are said and listed.
    public enum Kind: String, Codable, CaseIterable, Sendable {
        case needsLook, working, jobs
    }

    /// The command that runs on its own; no cat is in a turn for it.
    public struct Job: Codable, Hashable, Sendable {
        public var startedAt: EpochMs
        public var limitMs: EpochMs?
        /// It ended; the host is still confirming the cleanup.
        public var finalizing: Bool
    }

    public var kind: Kind
    /// The cats behind `kind`.
    public var cats: [CatRef]
    /// The silence of the turn that needs a look.
    public var activity: HomeWorkingEntry.Activity?
    /// The command behind `jobs`, or the one past its limit that needs a look.
    public var job: Job?
}

/// How many conversations each group holds.
public struct ThreadRunCounts: Codable, Hashable, Sendable {
    public var needsLook: Int
    public var working: Int
    public var jobs: Int

    public init(needsLook: Int, working: Int, jobs: Int) {
        self.needsLook = needsLook
        self.working = working
        self.jobs = jobs
    }

    public subscript(kind: ThreadRun.Kind) -> Int {
        switch kind {
        case .needsLook: needsLook
        case .working: working
        case .jobs: jobs
        }
    }
}

extension KeyedDecodingContainer {
    /// A run of a group this build does not know is left out; the conversation it is on still shows.
    func decodeRun(forKey key: Key) -> ThreadRun? {
        (try? decodeIfPresent(ThreadRun.self, forKey: key)) ?? nil
    }
}

/// The words of Home's "Happening now", for every place that says what runs. `t` is the shell copy in the owner's language.
public struct HappeningWords {
    private let t: (String, [JSONValue?]) -> String

    public init(_ t: @escaping (String, [JSONValue?]) -> String) {
        self.t = t
    }

    public func duration(_ ms: EpochMs, verbose: Bool = false) -> String {
        let seconds = max(0, ms / 1_000)
        let prefix = "happeningCopy.dur."
        if seconds < 60 && !verbose { return t(prefix + "seconds", [.int64(seconds)]) }
        if seconds < 3_600 { return t(prefix + (verbose ? "verboseMinutes" : "minutes"), [.int64(max(1, seconds / 60))]) }
        let hours = seconds / 3_600
        let minutes = seconds % 3_600 / 60
        if minutes == 0 || verbose { return t(prefix + (verbose ? "verboseHours" : "hours"), [.int64(hours)]) }
        return t(prefix + "hoursMinutes", [.int64(hours), .int64(minutes)])
    }

    /// A command's time limit. It is a round number someone chose, but its start and deadline are stamped a moment apart.
    public func limit(_ ms: EpochMs) -> String {
        duration(max(1, (ms + 30_000) / 60_000) * 60_000)
    }

    /// A turn that went silent, as the desktop says it. The verdict leads: a narrow row cuts the end of the line.
    public func silence(_ activity: HomeWorkingEntry.Activity, stuck: Bool) -> String {
        let quiet = t("executionRowCopy.liveness.quiet", [.string(duration(activity.elapsedMs, verbose: true))])
        if activity.errorTail == true { return "\(t("executionRowCopy.liveness.errorTail", [])) · \(quiet)" }
        let tool = activity.step?.toolName ?? ""
        let words = tool.isEmpty ? quiet : t("executionRowCopy.liveness.onStep", [.string(quiet), .string(tool)])
        return stuck ? "\(t("executionRowCopy.liveness.stuck", [])) · \(words)" : words
    }

    /// What to tell him once he asked a cat to stop. Nothing, unless a restart could bring the turn back: he sees it stop.
    public func stopNotice(_ result: GatewayClient.StopResult) -> String? {
        guard result == .requested(unconfirmed: true) else { return nil }
        return t("executionDetailCopy.stopRequested", []) + " · " + t("executionDetailCopy.stopPersistenceUnconfirmed", [])
    }

    /// `1 to look at`, `3 working`, `2 jobs`: only the groups that hold something.
    public func parts(_ counts: ThreadRunCounts) -> [(kind: ThreadRun.Kind, text: String)] {
        ThreadRun.Kind.allCases.filter { counts[$0] > 0 }
            .map { ($0, t("happeningCopy.scope.\($0.rawValue)", [.int(counts[$0])])) }
    }

    /// One conversation's line: a command says how long it has run, a silent turn for how long it has said nothing.
    public func line(_ run: ThreadRun, now: EpochMs) -> String {
        if let activity = run.activity { return silence(activity, stuck: true) }
        guard let job = run.job else { return t("happeningCopy.groups.\(run.kind.rawValue)", []) }
        if job.finalizing { return t("happeningCopy.job.confirmingCleanup", []) }
        let elapsed = duration(now - job.startedAt)
        guard run.kind == .needsLook, let limit = job.limitMs else { return t("happeningCopy.job.running", [.string(elapsed)]) }
        return t("happeningCopy.job.pastLimit", [.string(elapsed), .string(self.limit(limit))])
    }
}

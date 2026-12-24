import XCTest
@testable import CatCafeKit

/// What runs in a sub-thread: a cat at work, a command on its own, one to look at. All data is made up (public repository).
final class ThreadRunTests: XCTestCase {
    private let now: EpochMs = 1_798_000_000_000
    private let minute: EpochMs = 60_000

    private func words(_ language: ShellLanguage) -> HappeningWords {
        let store = ShellCopyStore()
        return HappeningWords { store.text($0, args: $1, language: language) }
    }

    private func run(_ json: String) throws -> ThreadRun {
        try JSONDecoder().decode(ThreadRun.self, from: Data(json.utf8))
    }

    /// One command on its own, one cat at work, one silent turn, one command past its limit, one nothing runs in.
    private func list() throws -> ConversationList {
        func row(_ id: String, _ kind: String, _ run: String?) -> String {
            #"{"id":"\#(id)","title":"示例","status":{"kind":"\#(kind)","text":"在想…"}\#(run.map { #","run":"# + $0 } ?? "")}"#
        }
        let rows = [
            row("silent", "thinking", #"{"kind":"needsLook","cats":[{"id":"codex61-sol","name":"小太阳"}],"activity":{"kind":"quiet","elapsedMs":1200000,"step":{"toolName":"Bash"}}}"#),
            row("overdue", "replied", #"{"kind":"needsLook","cats":[],"job":{"startedAt":\#(now - 90 * minute),"limitMs":3600000,"finalizing":false}}"#),
            row("working", "thinking", #"{"kind":"working","cats":[{"id":"gemini-neon","name":"奶盖"}]}"#),
            row("command", "replied", #"{"kind":"jobs","cats":[],"job":{"startedAt":\#(now - 52 * minute),"limitMs":null,"finalizing":false}}"#),
            row("later", "idle", #"{"kind":"a later kind","cats":[]}"#),
            row("done", "replied", nil),
        ]
        let json = #"{"conversationId":"main","total":239,"running":4,"runs":{"needsLook":2,"working":1,"jobs":1},"conversations":[\#(rows.joined(separator: ","))]}"#
        return try JSONDecoder().decode(ConversationList.self, from: Data(json.utf8))
    }

    func testTheListTellsACatAtWorkFromACommandAndFromOneToLookAt() throws {
        let list = try list()
        XCTAssertEqual(list.runs, ThreadRunCounts(needsLook: 2, working: 1, jobs: 1))
        XCTAssertEqual(list.conversations.map { $0.run?.kind }, [.needsLook, .needsLook, .working, .jobs, nil, nil],
                       "a group this build does not know leaves the row, without a run")
        XCTAssertEqual(list.conversations.map(\.isAtWork), [false, false, true, false, false, false], "only the one a cat works in turns")
        XCTAssertEqual(list.conversations.map { $0.saidRun?.kind }, [.needsLook, .needsLook, nil, .jobs, nil, nil],
                       "a cat at work keeps its own status line")
        var heard = list.conversations[3]
        heard.status = ConversationStatus(kind: .replying, text: "在回你")
        XCTAssertNil(heard.saidRun, "a cat heard since the list was read is newer than it")
    }

    func testEachLineSaysItInTheDesktopsWords() throws {
        let runs = try list().conversations.compactMap(\.run)
        XCTAssertEqual(runs.map { words(.zh).line($0, now: now) }, [
            "可能卡住 · 20 分钟无新输出（Bash）", "1 小时 30 分 / 1 小时 · 已超时限，仍在运行", "在干活", "后台在跑 · 52 分钟",
        ])
        XCTAssertEqual(runs.map { words(.en).line($0, now: now) }, [
            "May be stuck · No new output for 20 min (Bash)", "1h 30m / 1h · past its limit, still running", "Working", "Background job · 52m",
        ])
        XCTAssertEqual(words(.zh).line(try run(#"{"kind":"jobs","cats":[],"job":{"startedAt":1,"finalizing":true}}"#), now: now), "已结束 · 正在确认清理")
        XCTAssertEqual(words(.zh).line(try run(#"{"kind":"needsLook","cats":[],"activity":{"kind":"quiet","elapsedMs":180000,"errorTail":true}}"#), now: now),
                       "出错后无终态 · 3 分钟无新输出")
    }

    func testALimitStampedAMomentShortStillReadsAsTheOneChosen() throws {
        let late = try run(#"{"kind":"needsLook","cats":[],"job":{"startedAt":\#(now - 90 * minute),"limitMs":3599996,"finalizing":false}}"#)
        XCTAssertEqual(words(.zh).line(late, now: now), "1 小时 30 分 / 1 小时 · 已超时限，仍在运行")
    }

    func testAStopIsOnlySpokenOfWhenARestartCouldBringTheTurnBack() {
        XCTAssertNil(words(.zh).stopNotice(.requested(unconfirmed: false)))
        XCTAssertNil(words(.zh).stopNotice(.over), "it had ended by itself: not a failure")
        XCTAssertEqual(words(.zh).stopNotice(.requested(unconfirmed: true)), "已请求停止 · 未能确认停止记录已保存，若此时重启，原回合仍可能被自动续接。")
        XCTAssertEqual(words(.en).stopNotice(.requested(unconfirmed: true)),
                       "Stop requested · The stop record could not be confirmed. This turn may resume automatically after a restart.")
    }

    func testTheCountsNameOnlyTheGroupsThatHoldSomething() {
        let all = ThreadRunCounts(needsLook: 1, working: 3, jobs: 2)
        XCTAssertEqual(words(.zh).parts(all).map(\.text), ["1 项待看", "3 在干活", "2 后台"])
        XCTAssertEqual(words(.en).parts(all).map(\.text), ["1 to look at", "3 working", "2 jobs"])
        XCTAssertEqual(words(.en).parts(ThreadRunCounts(needsLook: 0, working: 0, jobs: 1)).map(\.text), ["1 job"])
        XCTAssertTrue(words(.zh).parts(ThreadRunCounts(needsLook: 0, working: 0, jobs: 0)).isEmpty)
    }

    func testASlipTellsThemApartToo() throws {
        func tone(_ run: String?) throws -> (DispatchSlip.Tone, String) {
            let json = #"[{"id":"line","title":"示例线","startedAt":1\#(run.map { #","run":"# + $0 } ?? "")}]"#
            let working = try JSONDecoder().decode([WorkingItem].self, from: Data(json.utf8))
            return (DispatchSlip.facts(conversationId: "line", working: working, waiting: [], glance: nil).tone,
                    DispatchSlip.readKey(conversationId: "line", working: working, waiting: [], lastActiveAt: 1))
        }
        let command = try tone(#"{"kind":"jobs","cats":[],"job":{"startedAt":1,"finalizing":false}}"#)
        let working = try tone(#"{"kind":"working","cats":[]}"#)
        XCTAssertEqual([command.0, working.0], [.job, .running])
        XCTAssertEqual(try tone(#"{"kind":"needsLook","cats":[]}"#).0, .look)
        XCTAssertEqual(try tone(nil).0, .running, "a gateway that does not say")
        XCTAssertNotEqual(command.1, working.1, "its words are read again when a command follows the cat")
    }
}

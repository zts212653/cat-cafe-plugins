import Foundation
import XCTest
@testable import CatCafeKit

private final class AccountsStub: URLProtocol, @unchecked Sendable {
    nonisolated(unsafe) static var answer: ((String, String) throws -> (Int, String))?

    override class func canInit(with _: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func stopLoading() {}

    override func startLoading() {
        do {
            let url = request.url!
            let (status, body) = try Self.answer!(request.httpMethod!, url.path + (url.query.map { "?\($0)" } ?? ""))
            client?.urlProtocol(self, didReceive: HTTPURLResponse(url: url, statusCode: status, httpVersion: nil, headerFields: nil)!, cacheStoragePolicy: .notAllowed)
            client?.urlProtocol(self, didLoad: Data(body.utf8))
            client?.urlProtocolDidFinishLoading(self)
        } catch {
            client?.urlProtocol(self, didFailWithError: error)
        }
    }
}

final class AccountUsageTests: XCTestCase {
    private let client = GatewayClient(endpoint: GatewayEndpoint(host: nil, ip: "127.0.0.1", port: 8443, fingerprint: "aa:bb"),
                                       deviceKey: "demo-key", protocolClasses: [AccountsStub.self])
    private var asked: [String] = []

    override func tearDown() {
        AccountsStub.answer = nil
        super.tearDown()
    }

    /// Two AGY accounts: both cats on `on`, or one of them on the other. The host names the cats only in the second case.
    private func usage(on: String, apart: Bool = false) -> String {
        func account(_ id: String, _ name: String) -> String {
            let cat = id == on ? #"{"id":"cat-a","name":"奶盖"}"# : #"{"id":"cat-b","name":"碳碳"}"#
            let cats = apart ? "[\(cat)]" : "[]"
            return """
            {"id":"\(id)","name":"\(name)","inUse":\(id == on || apart),"usedBy":\(cats),"needsSignIn":false,"readFailed":false,"canRefresh":true,"canSwitch":true,
             "windows":[
              {"id":"g-week","name":"Weekly","pool":"Gemini","left":80,"low":false,"exhausted":false,"elapsed":false,"notStarted":false,
               "resetsAt":1798500000000,"pace":{"expected":57,"points":23},"observedAt":1798200000000},
              {"id":"c-week","name":"Weekly","pool":"Claude / GPT","low":false,"exhausted":false,"elapsed":true,"notStarted":false,"resetsText":"soon","observedAt":1798200100000},
              {"id":"g-5h","name":"5 hours","pool":"Gemini","left":63,"low":false,"exhausted":false,"elapsed":false,"notStarted":true,"observedAt":1798200000000}],
             "compared":{"window":"g-5h","name":"5 hours"}}
            """
        }
        return #"{"v":1,"now":1798200200000,"families":[{"id":"agy","left":63,"low":false,"comparedPool":"Gemini","accounts":["#
            + account("one", "主号") + "," + account("two", "小号") + #"]},{"id":"kimi","left":null,"low":false,"accounts":[]}]}"#
    }

    private let plan = AccountSwitchPlan(previewToken: "t", targets: [.init(catId: "cat-a", name: "奶盖"), .init(catId: "cat-b", name: "碳碳")], exceptions: [])

    private func answer(_ respond: @escaping (String) throws -> (Int, String)) {
        AccountsStub.answer = { method, path in
            self.asked.append("\(method) \(path)")
            return try respond(path)
        }
    }

    func testUsageKeepsTheOrderAndNamesOfTheMac() async throws {
        answer { _ in (200, self.usage(on: "one")) }
        let read = try await client.fetchAccountUsage(language: .en)
        XCTAssertEqual(asked, ["GET /v1/accounts/usage?language=en"])
        let agy = try XCTUnwrap(read?.families.first)
        XCTAssertEqual(agy.inUse.map(\.name), ["主号"])
        XCTAssertEqual(agy.spare.map(\.name), ["小号"])
        XCTAssertNil(read?.families.last?.left)
        XCTAssertEqual(agy.accounts[0].comparedWindow?.left, 63)
        XCTAssertEqual(agy.accounts[0].readAt, 1_798_200_100_000)
        // A pool's windows stand together under its name, wherever they came.
        XCTAssertEqual(agy.accounts[0].windows.byPool.map(\.pool), ["Gemini", "Claude / GPT"])
        XCTAssertEqual(agy.accounts[0].windows.byPool[0].windows.map(\.id), ["g-week", "g-5h"])
    }

    func testAMacOlderThanThisPageIsNotAnError() async throws {
        answer { _ in (404, #"{"code":"not_found","message":"Not found"}"#) }
        let read = try await client.fetchAccountUsage(language: .zh)
        XCTAssertNil(read)
    }

    func testTrendReadsPointsForecastAndOutlook() async throws {
        answer { _ in (200, """
        {"v":1,"now":300,"range":"24h","from":0,"to":400,"since":100,"drawable":true,"lines":[
         {"id":"w","name":"Weekly","points":[[100,90],[200.5,70.25],[300,60]],"forecast":[400,40],"outlook":{"kind":"runsOut","at":900.7}}]}
        """) }
        let trend = try await client.fetchAccountTrend("a/b", range: .day, language: .zh)
        XCTAssertEqual(asked, ["GET /v1/accounts/a/b/trend?range=24h&language=zh"])
        let line = try XCTUnwrap(trend.lines.first)
        XCTAssertEqual(line.points.map(\.left), [90, 70.25, 60])
        XCTAssertEqual(line.forecast, .init(at: 400, left: 40))
        XCTAssertEqual(line.outlook.kind, "runsOut")
        XCTAssertEqual(line.nearest(to: 240)?.at, 200)
        XCTAssertNil(line.nearest(to: 50))
        XCTAssertNil(line.nearest(to: 350))
    }

    func testASwitchThatWorked() async {
        answer { path in path.hasSuffix("/commit") ? (200, "{}") : (200, self.usage(on: "two")) }
        let result = await client.commitSwitch(plan, to: "two", family: "agy", everyone: false, language: .en)
        XCTAssertEqual(asked, ["POST /v1/accounts/two/agy/switch/commit", "GET /v1/accounts/usage?language=en"])
        XCTAssertEqual(result.outcome, .done)
        XCTAssertEqual(result.usage?.account("two")?.inUse, true)
    }

    /// Its answer was lost, or a second try was refused because the first had done it: where the cats are says so.
    func testASwitchWhoseAnswerWasLostIsReadBack() async {
        for refused in [true, false] {
            answer { path in
                guard path.hasSuffix("/commit") else { return (200, self.usage(on: "two")) }
                if refused { return (409, #"{"error":"Binding preview changed; please review it again"}"#) }
                throw URLError(.timedOut)
            }
            let result = await client.commitSwitch(plan, to: "two", family: "agy", everyone: false, language: .en)
            XCTAssertEqual(result.outcome, .done)
        }
    }

    func testARefusedSwitchKeepsItsReason() async {
        answer { path in path.hasSuffix("/commit") ? (409, #"{"error":"signed_out"}"#) : (200, self.usage(on: "one")) }
        let result = await client.commitSwitch(plan, to: "two", family: "agy", everyone: false, language: .en)
        XCTAssertEqual(result.outcome, .refused(reason: "signed_out"))
        XCTAssertEqual(result.usage?.account("one")?.inUse, true)
    }

    /// One cat arrived and the other did not: that is not the switch he asked for.
    func testCatsOnTwoAccountsAreToldApart() throws {
        let read = try JSONDecoder().decode(AccountUsage.self, from: Data(usage(on: "two", apart: true).utf8))
        XCTAssertFalse(read.runs(plan.targets, on: "two"))
        XCTAssertTrue(read.runs([plan.targets[0]], on: "two"))
        XCTAssertFalse(read.runs([], on: "three"))
    }

    func testASwitchNobodyCanConfirmIsUnknown() async {
        answer { _ in throw URLError(.networkConnectionLost) }
        let result = await client.commitSwitch(plan, to: "two", family: "agy", everyone: false, language: .en)
        XCTAssertEqual(result.outcome, .unknown)
        XCTAssertNil(result.usage)
    }

    func testCatsAlreadyThereAreNeitherMovingNorStaying() {
        let plan = AccountSwitchPlan(previewToken: "t",
                                     targets: [.init(catId: "a", name: "a", previousAccountRef: "one"), .init(catId: "b", name: "b", previousAccountRef: "two")],
                                     exceptions: [.init(catId: "c", name: "c", previousAccountRef: "two"), .init(catId: "d", name: "d", previousAccountRef: "one")])
        XCTAssertEqual(plan.moving(to: "two").map(\.catId), ["a"])
        XCTAssertEqual(plan.staying(besides: "two").map(\.catId), ["d"])
    }

    func testUntilReset() {
        let minute: EpochMs = 60_000, hour = 60 * minute, day = 24 * hour
        let spans: [(EpochMs, String, String)] = [
            (-5, "0s", "0 秒"), (42_000, "42s", "42 秒"), (47 * minute, "47m", "47 分钟"), (8 * hour + 59 * minute, "8h 59m", "8 小时 59 分"),
            (3 * hour, "3h", "3 小时"), (5 * day + 10 * hour + minute, "5d 10h", "5 天 10 小时"), (2 * day, "2d", "2 天"),
        ]
        for (span, english, chinese) in spans {
            XCTAssertEqual(AccountUsage.untilReset(span, language: .en), english)
            XCTAssertEqual(AccountUsage.untilReset(span, language: .zh), chinese)
        }
    }

    /// The app draws these with the web's words, so they have to be in it before it has reached a Mac.
    func testTheWordsOfThePageAreInTheApp() throws {
        let copy = ShellCopyStore()
        XCTAssertEqual(copy.text("quotaPinCopy.title", language: .en), "Account usage")
        XCTAssertEqual(copy.text("quotaPinCopy.usedBy", args: [.string("奶盖"), .int(2)], language: .en), "Used by 奶盖 +2")
        XCTAssertEqual(copy.text("quotaPinCopy.usedBy", args: [.string("奶盖"), .int(0)], language: .zh), "奶盖在用")
        XCTAssertEqual(copy.text("quotaCardCopy.toSpare", args: [.int(23)], language: .en), "23% to spare")
        XCTAssertEqual(copy.text("quotaCopy.switchTo", args: [.string("主号")], language: .en), "Switch to 主号")
    }
}

import XCTest
@testable import CatCafeKit

/// `decision-<way>.v1.json`: the host's cards for kinds decided by their way (F342 AC-A2), with the manifest entries the
/// host sends the phone for them.
private struct DecisionWayFixtureFile: Decodable {
    struct Case: Decodable {
        let input: ApprovalCardContractInput
        let expected: JSONValue
    }
    let v: Int
    let way: String
    let manifest: [ApprovalProducerManifestEntry]
    let cases: [Case]
}

final class DecisionWayContractTests: XCTestCase {
    private func load(_ way: String) throws -> DecisionWayFixtureFile {
        let url = try XCTUnwrap(
            Bundle.module.url(forResource: "decision-\(way).v1", withExtension: "json", subdirectory: "Fixtures"),
            "Missing fixture decision-\(way).v1.json"
        )
        return try JSONDecoder().decode(DecisionWayFixtureFile.self, from: Data(contentsOf: url))
    }

    /// What a current gateway forwards past approve and reject (`x-decision-verbs`).
    private static let verbs: Set<String> = ["respond", "resolve"]

    private func replay(_ name: String, way: String? = nil, expectedCases: Int) throws {
        let fixture = try load(name)
        XCTAssertEqual(fixture.way, way ?? name)
        XCTAssertEqual(fixture.cases.count, expectedCases, "decision-\(name) case count")
        for item in fixture.cases {
            let actual = ApprovalCardContract.deriveForApp(
                input: item.input, manifest: fixture.manifest, decisionRoutes: true, decisionVerbs: Self.verbs
            ).toJSON()
            XCTAssertTrue(
                JSONValue.structurallyEqual(actual, item.expected),
                """
                [decision-\(name): \(item.input.name)] mismatch!
                ACTUAL:   \(actual.canonicalJSONString())
                EXPECTED: \(item.expected.canonicalJSONString())
                """
            )
        }
    }

    func testVerdictWayMatchesHostExactly() throws {
        try replay("verdict", expectedCases: 9)
    }

    func testFullTextWayMatchesHostExactly() throws {
        try replay("full-text", expectedCases: 8)
    }

    func testOriginCardMatchesHostExactly() throws {
        try replay("origin-card", expectedCases: 12)
    }

    func testConflictMatchesHostExactly() throws {
        try replay("conflict", way: "verdict", expectedCases: 6)
    }

    // MARK: - Version skew: anything the phone cannot vouch for stays read-only

    private func openCase(_ way: String, _ name: String) throws -> (DecisionWayFixtureFile, ApprovalCardContractInput) {
        let fixture = try load(way)
        let input = try XCTUnwrap(fixture.cases.first(where: { $0.input.name == name })?.input)
        return (fixture, input)
    }

    private func replacing(
        _ entry: ApprovalProducerManifestEntry, base: String? = nil, rule: ApprovalDecisionRule? = nil,
        routePrefix: String? = nil
    ) -> ApprovalProducerManifestEntry {
        ApprovalProducerManifestEntry(
            id: entry.id, badgeLabel: entry.badgeLabel, label: entry.label,
            cardContractVersion: entry.cardContractVersion, lifecycleVersion: entry.lifecycleVersion,
            decisionEndpointBase: base ?? entry.decisionEndpointBase, decision: rule ?? entry.decision,
            decisionReceipt: routePrefix.map { ApprovalDecisionReceipt(routePrefix: $0) } ?? entry.decisionReceipt
        )
    }

    private func assertReadOnly(
        _ input: ApprovalCardContractInput, _ manifest: [ApprovalProducerManifestEntry], routes: Bool = true,
        verbs: Set<String> = verbs, _ why: String, line: UInt = #line
    ) {
        let card = ApprovalCardContract.deriveForApp(
            input: input, manifest: manifest, decisionRoutes: routes, decisionVerbs: verbs
        )
        XCTAssertEqual(card.mode, "read-only", why, line: line)
        XCTAssertTrue(card.actions.isEmpty, why, line: line)
        XCTAssertTrue(card.isVersionFallback, why, line: line)
    }

    func testTheSameCardIsDecidedOnlyWhenGatewayHostAndPhoneAllKnowTheWay() throws {
        let (fixture, input) = try openCase("verdict", "F321-open")
        let entry = try XCTUnwrap(fixture.manifest.first(where: { $0.id == "F321" }))
        let rule = try XCTUnwrap(entry.decision)
        let decided = ApprovalCardContract.deriveForApp(input: input, manifest: fixture.manifest, decisionRoutes: true)
        XCTAssertEqual(decided.mode, "native")
        XCTAssertEqual(decided.actions.map(\.enabled), [true, true])

        assertReadOnly(input, fixture.manifest, routes: false, "an older gateway forwards no decisions by the manifest")
        assertReadOnly(input, [], "a host that lists no such kind")
        assertReadOnly(
            input,
            [replacing(entry, rule: ApprovalDecisionRule(input: rule.input, surfaces: ["chat", "mailbox"]))],
            "an older host does not list the phone among the kind's surfaces"
        )
        assertReadOnly(
            input,
            [replacing(entry, rule: ApprovalDecisionRule(input: "draft-selection", surfaces: rule.surfaces))],
            "a way the phone does not supply"
        )
        assertReadOnly(input, [replacing(entry, base: "/v1/elsewhere")], "an address that is not the host's api")
        assertReadOnly(input, [replacing(entry, base: "/api/a/b")], "more than one segment, which the gateway refuses")
        assertReadOnly(input, [replacing(entry, base: "/api/../x")], "a dot segment, which the gateway refuses")
        assertReadOnly(input, [replacing(entry, base: "/api/")], "no name after /api/")
    }

    func testAnOriginCardIsAnsweredOnlyThroughAGatewayThatForwardsAnswers() throws {
        let (fixture, input) = try openCase("origin-card", "origin-open")
        let entry = try XCTUnwrap(fixture.manifest.first(where: { $0.id == "F306" }))
        let rule = try XCTUnwrap(entry.decision)
        XCTAssertNil(entry.decisionEndpointBase)
        let answered = ApprovalCardContract.deriveForApp(
            input: input, manifest: fixture.manifest, decisionRoutes: true, decisionVerbs: Self.verbs
        )
        XCTAssertEqual(answered.mode, "native")
        XCTAssertEqual(answered.actions.map(\.label), ["允许一次", "本次会话允许", "允许并应用命令规则", "拒绝", "拒绝并停止本轮"])
        XCTAssertEqual(answered.onConflict, "reread")

        assertReadOnly(input, fixture.manifest, verbs: ["resolve"], "a gateway that does not forward an answer")
        assertReadOnly(input, fixture.manifest, verbs: [], "an older gateway")
        assertReadOnly(
            input, [replacing(entry, rule: ApprovalDecisionRule(input: rule.input, surfaces: ["chat", "mailbox"]))],
            "an older host does not list the phone for an origin card"
        )
        assertReadOnly(input, [replacing(entry, routePrefix: "/api/a/b")], "a route the gateway would not forward to")
        assertReadOnly(
            input, [replacing(entry, base: "/api/runtime-interactions", routePrefix: "")],
            "an origin card is never answered at a decision address"
        )
    }

    func testAClashIsResolvedOnlyThroughAGatewayThatForwardsResolutions() throws {
        let (fixture, input) = try openCase("conflict", "conflict-collision-renamed")
        let resolved = ApprovalCardContract.deriveForApp(
            input: input, manifest: fixture.manifest, decisionRoutes: true, decisionVerbs: Self.verbs
        )
        XCTAssertEqual(resolved.mode, "native")
        XCTAssertEqual(resolved.actions.filter(\.enabled).map(\.id), ["resolve:correct", "resolve:transfer", "resolve:polysemy", "reject"])
        assertReadOnly(input, fixture.manifest, verbs: ["respond"], "a gateway that does not forward a resolution")
    }

    func testAnOptionThePhoneDoesNotHonourKeepsTheKindReadOnly() throws {
        let (fixture, input) = try openCase("full-text", "handover-open")
        let entry = try XCTUnwrap(fixture.manifest.first(where: { $0.id == "thread-handover" }))
        let rule = try XCTUnwrap(entry.decision)
        XCTAssertEqual(rule.otherThreadTasks, "optional")
        assertReadOnly(
            input,
            [replacing(entry, rule: ApprovalDecisionRule(input: rule.input, otherThreadTasks: "required", surfaces: rule.surfaces))],
            "the phone would move fewer tasks than the kind asks for"
        )
        assertReadOnly(
            input,
            [replacing(entry, rule: ApprovalDecisionRule(input: rule.input, conflict: "merge", surfaces: rule.surfaces))],
            "a conflict resolution the phone does not know"
        )
    }

    func testAKindWithACardOfItsOwnIsNeverDrawnByItsWay() throws {
        let (fixture, _) = try openCase("verdict", "F321-open")
        let entry = try XCTUnwrap(fixture.manifest.first(where: { $0.id == "F321" }))
        let f139 = ApprovalProducerManifestEntry(
            id: "F139", cardContractVersion: ApprovalCardVersionGate.supportedVersion(for: "F139"),
            decisionEndpointBase: entry.decisionEndpointBase, decision: entry.decision
        )
        XCTAssertNil(DecisionWayContract.entry(for: "F139", manifest: [f139], routes: true))
        XCTAssertNotNil(DecisionWayContract.entry(for: "F321", manifest: fixture.manifest, routes: true))
    }

    func testOnlyThisProposalsOwnCardCarriesItsFullText() throws {
        let (fixture, input) = try openCase("full-text", "handover-open")
        let proof = try XCTUnwrap(input.originalCard)
        XCTAssertNotNil(DecisionWayContract.originalBlock(input.item, proof: proof))

        func with(_ change: (inout [String: JSONValue]) -> Void) -> JSONValue {
            guard case .object(var top) = proof, case .object(var block)? = top["block"] else { return proof }
            change(&block)
            top["block"] = .object(block)
            return .object(top)
        }
        let otherKind = with {
            $0["meta"] = .object(["approval": .object([
                "producerId": .string("F225"), "canonicalProposalId": .string(input.item.proposalId),
            ])])
        }
        XCTAssertNil(DecisionWayContract.originalBlock(input.item, proof: otherKind), "another kind's card")
        let thirdAction = with {
            $0["actions"] = .array(($0["actions"]?.arrayValue ?? []) + [.object(["action": .string("x:open")])])
        }
        XCTAssertNil(DecisionWayContract.originalBlock(input.item, proof: thirdAction), "a card with more than its verdict")

        let manifest = fixture.manifest
        let shown = ApprovalCardContract.deriveForApp(
            input: ApprovalCardContractInput(
                name: "foreign-card", item: input.item, original: nil, statusRead: input.statusRead, ui: input.ui,
                originalCard: otherKind
            ),
            manifest: manifest, decisionRoutes: true
        )
        XCTAssertEqual(shown.mode, "read-only")
        XCTAssertTrue(shown.actions.isEmpty)
    }

    func testAConflictKeepsAnItemOutOfApproveAll() throws {
        let fixture = try load("verdict")
        func batchable(_ name: String) throws -> Bool {
            let approval = try XCTUnwrap(fixture.cases.first(where: { $0.input.name == name })?.input.item)
            guard case .object(var raw) = try JSONDecoder().decode(JSONValue.self, from: JSONEncoder().encode(approval)) else {
                throw NSError(domain: "DecisionWayContractTests", code: 2)
            }
            raw["inlineApprovable"] = .bool(true) // the host says so for every open verdict kind, conflict or not
            let item = JSONValue.object([
                "id": .string("decision:approval:F260:\(approval.proposalId)"), "version": .string("1"),
                "group": .string("decisions"), "kind": .string("decision"), "decision": .object(["approval": .object(raw)]),
            ])
            let decoded = try JSONDecoder().decode(OwnerAttentionItem.self, from: JSONEncoder().encode(item))
            return ApprovalCardContract.isDecisionBatchable(decoded)
        }
        XCTAssertTrue(try batchable("F260-open"))
        XCTAssertFalse(try batchable("F260-conflict"), "a conflict is resolved on its own card, never by Approve all")
    }

    func testConflictIsReadAsTheHostReadsIt() {
        XCTAssertFalse(DecisionWayContract.truthy(nil))
        XCTAssertFalse(DecisionWayContract.truthy(.null))
        XCTAssertFalse(DecisionWayContract.truthy(.bool(false)))
        XCTAssertFalse(DecisionWayContract.truthy(.string("")))
        XCTAssertFalse(DecisionWayContract.truthy(.number(0)))
        XCTAssertFalse(DecisionWayContract.truthy(.number(.nan)))
        XCTAssertTrue(DecisionWayContract.truthy(.bool(true)))
        XCTAssertTrue(DecisionWayContract.truthy(.string("name")))
        XCTAssertTrue(DecisionWayContract.truthy(.number(2)))
        XCTAssertTrue(DecisionWayContract.truthy(.object([:])))
        XCTAssertTrue(DecisionWayContract.truthy(.array([])))
    }
}

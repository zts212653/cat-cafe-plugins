import XCTest
@testable import CatCafeKit

/// The phone's `@` panel against the desktop picker. `mention-panel-golden.json` is the desktop's own
/// `buildMentionPickerView` run on `mention-panel-catalog.json` (host catalog, cat order, plugin targets and the cases);
/// regenerate both together when the desktop picker changes.
final class MentionPanelParityTests: XCTestCase {
    private struct Case: Decodable {
        var name: String
        var query: String
        var inThreadCatIds: [String]
        var preferredCatIds: [String]
        var onlyCatIds: [String]?
    }

    private struct Catalog: Decodable {
        var cats: [HostCatMetadata]
        var catOrder: [String]
        var targets: [MentionPluginTarget]
        var cases: [Case]
    }

    private struct Golden: Decodable {
        struct Entry: Decodable {
            var name: String
            var view: JSONValue
        }
        var cases: [Entry]
    }

    private func fixture<T: Decodable>(_ name: String, as type: T.Type) throws -> T {
        let url = try XCTUnwrap(Bundle.module.url(forResource: name, withExtension: "json", subdirectory: "Fixtures"))
        return try JSONDecoder().decode(type, from: Data(contentsOf: url))
    }

    func testEveryCaseMatchesTheDesktopPicker() throws {
        let catalog = try fixture("mention-panel-catalog", as: Catalog.self)
        let golden = try fixture("mention-panel-golden", as: Golden.self)
        XCTAssertEqual(golden.cases.map(\.name), catalog.cases.map(\.name), "golden is stale: regenerate it from the catalog")

        let cats = MentionPanelCatalog.cats(catalog.cats, catOrder: catalog.catOrder)
        let plugins = MentionPanelCatalog.plugins(catalog.targets)
        for (spec, expected) in zip(catalog.cases, golden.cases) {
            let chosen = spec.onlyCatIds.map { ids in cats.filter { ids.contains($0.id) } } ?? cats
            let view = MentionPanel.build(MentionPanelInput(cats: chosen, plugins: plugins, query: spec.query,
                                                            inThreadCatIds: spec.inThreadCatIds, preferredCatIds: spec.preferredCatIds))
            if let difference = firstDifference(Self.json(view), expected.view, path: spec.name) {
                XCTFail(difference)
            }
        }
    }

    func testInThreadCatsAreTheNewestSpeakersOnce() {
        func message(_ id: String, cat: String?) -> Message {
            Message(id: id, conversationId: "c", author: Author(kind: cat == nil ? .user : .cat, catId: cat), text: "", at: 0)
        }
        let messages = [message("1", cat: "opus55"), message("2", cat: nil), message("3", cat: "gemini-neon"),
                        message("4", cat: "opus55"), message("5", cat: " ")]
        XCTAssertEqual(MentionPanelCatalog.inThreadCatIds(messages), ["opus55", "gemini-neon"])
    }

    // MARK: - Same shape as the generator's output

    private static func json(_ view: MentionPanelContent) -> JSONValue {
        func indices(_ items: [MentionPanelItem]) -> JSONValue { .array(items.map { .number(Double($0.flatIndex)) }) }
        func text(_ s: String?) -> JSONValue { s.map(JSONValue.string) ?? .null }
        func icon(_ i: MentionPluginIcon?) -> JSONValue {
            switch i {
            case .named(let name)?: .string(name)
            case .image(let type, let src)?: .object(["type": .string(type), "src": .string(src)])
            case nil: .null
            }
        }
        func item(_ i: MentionPanelItem) -> JSONValue {
            .object([
                "selectionKey": .string(i.selectionKey), "id": .string(i.targetId), "kind": .string(i.kind.rawValue),
                "section": .string(i.section.rawValue), "flatIndex": .number(Double(i.flatIndex)), "label": .string(i.label),
                "shortName": .string(i.shortName), "fullName": .string(i.fullName), "subtitle": .string(i.subtitle),
                "desc": .string(i.desc), "insert": .string(i.insert), "color": .string(i.color), "avatar": .string(i.avatar),
                "isGroup": .bool(i.isGroup), "isPlugin": .bool(i.isPlugin), "pluginIcon": icon(i.pluginIcon),
                "isCloud": .bool(i.isCloud), "providerLabel": text(i.providerLabel),
                "inThreadRank": i.inThreadRank.map { .number(Double($0)) } ?? .null, "routePreferred": .bool(i.routePreferred),
                "isLead": .bool(i.isLead), "familyKey": .string(i.familyKey), "breedShortLabel": .string(i.breedShortLabel),
                "matchReason": text(i.matchReason), "matchBadge": text(i.matchBadge),
            ])
        }
        return .object([
            "mode": .string(view.mode.rawValue), "layout": .string(view.layout.rawValue), "query": .string(view.query),
            "inThreadBar": indices(view.inThreadBar),
            "groups": .array(view.groups.map { g in
                .object(["familyKey": .string(g.familyKey), "label": .string(g.label), "shortLabel": .string(g.shortLabel),
                         "accentColor": .string(g.accentColor), "members": indices(g.members)])
            }),
            "pluginItems": indices(view.pluginItems), "groupItems": indices(view.groupItems),
            "flatItems": .array(view.flatItems.map(item)),
        ])
    }

    private func firstDifference(_ actual: JSONValue, _ expected: JSONValue, path: String) -> String? {
        switch (actual, expected) {
        case let (.object(a), .object(e)):
            for key in Set(a.keys).union(e.keys).sorted() {
                if let found = firstDifference(a[key] ?? .null, e[key] ?? .null, path: "\(path).\(key)") { return found }
            }
            return nil
        case let (.array(a), .array(e)):
            for (index, pair) in zip(a, e).enumerated() {
                if let found = firstDifference(pair.0, pair.1, path: "\(path)[\(index)]") { return found }
            }
            return a.count == e.count ? nil : "\(path): \(a.count) entries, desktop has \(e.count)"
        default:
            return actual == expected ? nil : "\(path): phone \(actual), desktop \(expected)"
        }
    }
}

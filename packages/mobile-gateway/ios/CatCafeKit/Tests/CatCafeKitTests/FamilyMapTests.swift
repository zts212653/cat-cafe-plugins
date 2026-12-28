@testable import CatCafeKit
import CoreGraphics
import Foundation
import XCTest

/// The map of a conversation's family (F124): who is on it, in which order, and that nothing lies over anything.
final class FamilyMapTests: XCTestCase {
    private func conversation(_ id: String, from parent: String?, title: String? = nil, run: ThreadRun.Kind? = nil) -> Conversation {
        var made = Conversation(id: id, title: title ?? id, cat: nil, status: ConversationStatus(kind: .idle, text: "", at: 0), parentId: parent)
        made.run = run.map { ThreadRun(kind: $0, cats: []) }
        return made
    }

    func testWhatRunsComesFirstAndWhatRunsDeepDownBringsItsSubThreadUp() {
        let family = Family(of: "me", in: ConversationList(conversations: [
            conversation("k7", from: "me", title: "F124 seven", run: .working),
            conversation("k1", from: "me", title: "F124 one"), conversation("k2", from: "me", title: "F325 two"),
            conversation("k3", from: "me", title: "F124"), conversation("k4", from: "me", title: "F124｜four"),
            conversation("k5", from: "me", title: "F124 five"), conversation("k6", from: "me", title: "F124 six"),
            conversation("deep", from: "k6", run: .jobs), conversation("deeper", from: "deep", run: .needsLook),
            // A loop in old data ends rather than hangs.
            conversation("x", from: "y", run: .working), conversation("y", from: "x"),
        ]))
        XCTAssertEqual(family.children.map(\.id), ["k6", "k7", "k1", "k2", "k3", "k4"])
        XCTAssertEqual(family.children.map(\.below), [.needsLook, nil, nil, nil, nil, nil])
        XCTAssertEqual(family.children.map(\.name), ["six", "seven", "one", "F325 two", "F124", "four"])
    }

    func testAnOlderGatewayStillGetsAMapOfWhatIsBelow() throws {
        let old = #"{"conversationId":"me","total":1,"running":0,"conversations":[{"id":"a","title":"A","status":{"kind":"idle","text":"安静","at":0}}]}"#
        let family = Family(of: "me", in: try JSONDecoder().decode(ConversationList.self, from: Data(old.utf8)))
        XCTAssertEqual(family.children.map(\.id), ["a"])
        XCTAssertNil(family.parent)
        XCTAssertEqual(family.siblings, [])
    }

    func testNothingLiesOverAnythingAtAnyWidth() {
        for width in [320, 359, 360, 375, 393, 402, 440, 519, 520, 700, 1024] as [CGFloat] {
            for hasParent in [true, false] {
                for count in [0, 1, 2, 3, 4, 5, 6, 42] where hasParent || count > 0 {
                    let map = FamilyMapLayout(maxWidth: width, hasParent: hasParent, children: count)
                    let what = "\(width) wide, parent \(hasParent), \(count) below"
                    let page = CGRect(origin: .zero, size: map.size)
                    XCTAssertLessThanOrEqual(map.size.width, width, what)
                    let under = [map.this, map.parent].compactMap(\.self).map { spot in
                        let half = max(spot.radius, spot.labelWidth / 2)
                        return CGRect(x: spot.center.x - half, y: spot.center.y - spot.radius, width: half * 2, height: spot.radius * 2 + 59)
                    }
                    let beside = map.children.map { spot in
                        CGRect(x: spot.center.x - spot.radius, y: spot.center.y - 18,
                               width: spot.radius * 2 + FamilyMapLayout.gap + spot.labelWidth, height: 36)
                    }
                    let boxes = under + beside
                    for (index, box) in boxes.enumerated() {
                        XCTAssertTrue(page.insetBy(dx: -0.01, dy: -0.01).contains(box), "\(what): \(box) leaves the page")
                        for other in boxes.dropFirst(index + 1) { XCTAssertFalse(box.intersects(other), "\(what): \(box) over \(other)") }
                    }
                    let orbit = map.parentOrbit.joined()
                    XCTAssertEqual(orbit.count > 40, hasParent, what)
                    for spot in [map.this, map.parent].compactMap(\.self) {
                        let name = CGRect(x: spot.center.x - spot.labelWidth / 2, y: spot.center.y + spot.radius, width: spot.labelWidth, height: 59)
                        XCTAssertFalse(orbit.contains(where: name.contains), "\(what): the orbit runs through a name")
                    }
                    for dot in map.siblings {
                        XCTAssertTrue(page.insetBy(dx: 8, dy: 8).contains(dot), "\(what): a dot leaves the page")
                        for box in under { XCTAssertFalse(box.contains(dot), "\(what): a dot on \(box)") }
                    }
                }
            }
        }
    }
}

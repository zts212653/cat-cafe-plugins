@testable import CatCafeKit
import XCTest

/// File links in a reply, read by the desktop's rules: a tap on the phone says where the file opens. Made-up paths only.
final class WorkspacePathTests: XCTestCase {
    private func path(_ string: String) -> WorkspacePath? {
        URL(string: string).flatMap(WorkspacePath.init)
    }

    func testRelativeFileLinksAndTheirLines() {
        XCTAssertEqual(path("docs/demo.md")?.reference, "docs/demo.md")
        XCTAssertEqual(path("docs/demo.md")?.name, "demo.md")
        XCTAssertEqual(path("docs/demo.md#L12")?.reference, "docs/demo.md:12")
        XCTAssertEqual(path("docs/demo.md#L12")?.line, 12)
        XCTAssertNil(path("docs/demo.md#some-heading")?.line, "only #L<n> names a line")
        XCTAssertNil(path("docs/demo.md#L0")?.line)
        XCTAssertEqual(path("src/demo.ts:30")?.reference, "src/demo.ts:30")
        XCTAssertEqual(path("README")?.reference, "README")
        XCTAssertEqual(path("../demo/notes.txt")?.reference, "../demo/notes.txt")
        // Foundation reads `demo.swift:12` as the scheme `demo.swift`; it is still a file at the top of the workspace.
        XCTAssertEqual(path("demo.swift:12")?.reference, "demo.swift:12")
        XCTAssertEqual(path("demo.swift:12:4")?.reference, "demo.swift:12:4")
    }

    func testPathsAreDecodedAndFoldersKnown() {
        XCTAssertEqual(path("docs/%E7%A4%BA%E4%BE%8B.md")?.path, "docs/示例.md")
        XCTAssertEqual(path("docs/demo/")?.isDirectory, true)
        XCTAssertEqual(path("docs/demo/")?.name, "demo")
        XCTAssertEqual(path("file:///Users/demo/notes.md")?.reference, "/Users/demo/notes.md")
    }

    /// The desktop's `parseLocalFileUrl`: a file on this computer, one exact path, its `#L` line kept.
    func testLocalFileLinks() {
        XCTAssertEqual(path("file:///Users/demo/notes.md#L12")?.reference, "/Users/demo/notes.md:12")
        XCTAssertEqual(path("file:///Users/demo/notes.md#L12-L30")?.line, 12)
        XCTAssertEqual(path("FILE:///Users/demo/notes.md")?.path, "/Users/demo/notes.md")
        XCTAssertEqual(path("file://localhost/Users/demo/notes.md")?.path, "/Users/demo/notes.md")
        XCTAssertEqual(path("file:///Users/demo/%E7%A4%BA%E4%BE%8B.md")?.path, "/Users/demo/示例.md")
        XCTAssertNil(path("file://example.com/Users/demo/notes.md"), "another computer's file")
        XCTAssertNil(path("file:///Users/demo/notes.md?v=1"))
        XCTAssertNil(path("file:////Users/demo/notes.md"))
        XCTAssertNil(path("file:///Users/demo%2Fnotes.md"))
        XCTAssertNil(path("file:///Users/demo%5Cnotes.md"))
        XCTAssertNil(path("file:///Users/demo/notes%0A.md"))
    }

    func testWebAddressesInAppLinksAndAnchorsAreNotFiles() {
        XCTAssertNil(path("https://example.com/docs/demo.md"))
        XCTAssertNil(path("mailto:demo@example.com"), "fits the desktop's file-name shape, but is a scheme")
        XCTAssertNil(path("tel:5550100"))
        XCTAssertNil(path("/thread/thread_demo"), "an in-app link opens the conversation")
        XCTAssertNil(path("/group/group_demo"))
        XCTAssertNil(path("#section"))
    }

    func testTheDesktopsCandidateShapes() {
        XCTAssertTrue(WorkspacePath.isCandidate("notes"))
        XCTAssertTrue(WorkspacePath.isCandidate("~/demo/a.md"))
        XCTAssertTrue(WorkspacePath.isCandidate("demo.swift:12:4"))
        XCTAssertFalse(WorkspacePath.isCandidate(""))
        XCTAssertFalse(WorkspacePath.isCandidate("two words"))
        XCTAssertFalse(WorkspacePath.isCandidate("//example.com/a"))
        XCTAssertFalse(WorkspacePath.isCandidate("ftp://example.com/a"))
        XCTAssertFalse(WorkspacePath.isCandidate("a\nb/c"))
    }
}

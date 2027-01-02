import XCTest
@testable import CatCafeKit

final class ShellCopyTests: XCTestCase {
    func testBundledFallbackLoadsAndRendersBilingualDesktopKeys() {
        let store = ShellCopyStore()
        XCTAssertTrue(store.hasKey("mailboxV2Copy.title"))
        XCTAssertTrue(store.hasKey("proposalCardCopy.agree"))
        XCTAssertTrue(store.hasKey("scheduleApprovalCopy.approveCreate"))
        XCTAssertTrue(store.hasKey("domainApprovalCopy.approve"))
        XCTAssertTrue(store.hasKey("mailboxV2RoundCopy.approveAll"))

        XCTAssertEqual(store.text("proposalCardCopy.agree", language: .zh), "同意")
        XCTAssertEqual(store.text("proposalCardCopy.agree", language: .en), "Approve")
        XCTAssertEqual(store.text("mailboxV2Copy.title", language: .en), "To-do")
        XCTAssertFalse(store.text("mailboxV2Copy.title", language: .zh).isEmpty)

        // Dynamic plural / parameterized expressions from host shell-copy.generated.json.
        let restZh = store.text("mailboxV2RoundCopy.approveRest", args: [.int(3)], language: .zh)
        let restEn = store.text("mailboxV2RoundCopy.approveRest", args: [.int(3)], language: .en)
        XCTAssertTrue(restZh.contains("3"), "Expected count in zh copy, got: \(restZh)")
        XCTAssertTrue(restEn.contains("3"), "Expected count in en copy, got: \(restEn)")
        XCTAssertNotEqual(restZh, restEn)

        XCTAssertEqual(store.currentVersion, "2b96362f07f4e9ba7d255df4be07489a7ad0cb622f9125ff4567a8ad1c53864b")
        XCTAssertEqual(store.text("mailboxV2Copy.groups.quiet", language: .zh), "你回过话的")
        XCTAssertEqual(store.text("mailboxV2Copy.groups.quiet", language: .en), "You replied since")
        XCTAssertEqual(store.text("homeConstellationCopy.peek.notNeededToast", language: .zh), "已移到「你回过话的」")
        XCTAssertFalse(store.hasKey("workConversationCopy.sending"))
        XCTAssertFalse(store.hasKey("threadProposalCopy.approved"))
        XCTAssertFalse(store.hasKey("mailboxV2Copy.contextTitle"))
        XCTAssertFalse(store.hasKey("mailboxV2Copy.contextAttribution"))
        // A clash on an entity proposal is settled on its card in the desktop panel's words (F342 AC-A2).
        XCTAssertEqual(store.text("entityConflictCopy.collision", language: .en), "This name already belongs to another entity")
        XCTAssertEqual(store.text("entityConflictCopy.aliases", args: [.array([.string("A"), .string("B")])], language: .en), "Aliases: A, B")
        // Dictation in the composer reuses these desktop strings.
        for key in ["connectionCopy.open", "microphoneCopy.noTranscript", "microphoneCopy.opening", "microphoneCopy.recording"] {
            XCTAssertTrue(store.hasKey(key), key)
        }
        XCTAssertEqual(store.text("trajectoryCopy.triggerInput", language: .zh), "触发输入")
        XCTAssertEqual(store.text("trajectoryCopy.toolDetails", language: .en), "View input and result")
        XCTAssertEqual(store.text("headerCountsCopy.subThreads", language: .zh), "子对话")
        XCTAssertEqual(store.text("headerCountsCopy.subThreads", language: .en), "Sub-threads")
        XCTAssertEqual(store.text("domainApprovalCopy.corrections.outdated", language: .zh), "原记录已经过时")
        XCTAssertEqual(store.text("domainApprovalCopy.corrections.outdated", language: .en), "The original record is outdated")
        XCTAssertTrue(store.hasKey("effortCopy.shortDefault"))
        XCTAssertTrue(store.hasKey("handledHistoryCopy.readMore"))
        XCTAssertTrue(store.hasKey("mailboxEntryCopy.mentionRestore"))
    }

    func testUnknownRuntimeOpFallsBackToBundledSameKey() throws {
        let json = """
        {
          "v": 1,
          "version": "future-runtime-v99",
          "entries": {
            "proposalCardCopy.agree": {
              "parameters": [],
              "zh": { "op": "future_magic_op", "payload": 123 },
              "en": { "op": "future_magic_op", "payload": 123 }
            },
            "mailboxV2Copy.title": {
              "parameters": [],
              "zh": { "op": "literal", "value": "运行时待办" },
              "en": { "op": "literal", "value": "Runtime To-do" }
            }
          }
        }
        """
        let table = try JSONDecoder().decode(ShellCopyTableV1.self, from: Data(json.utf8))
        let store = ShellCopyStore()
        store.updateRuntime(table, etag: "\"future-runtime-v99\"")

        // Recognized runtime override wins.
        XCTAssertEqual(store.text("mailboxV2Copy.title", language: .zh), "运行时待办")
        XCTAssertEqual(store.text("mailboxV2Copy.title", language: .en), "Runtime To-do")
        // Unrecognized future op gracefully falls back to bundled copy for the exact same key.
        XCTAssertEqual(store.text("proposalCardCopy.agree", language: .zh), "同意")
        XCTAssertEqual(store.text("proposalCardCopy.agree", language: .en), "Approve")
        // Missing key in runtime falls back to bundled copy.
        XCTAssertEqual(store.text("domainApprovalCopy.approve", language: .en), "Approve")
    }

    func testExpressionEvaluatorOperations() throws {
        // Conditional plural: count === 1 ? "1 item" : count + " items"
        let exprJSON = """
        {
          "op": "if",
          "test": { "op": "binary", "kind": "===", "left": { "op": "arg", "index": 0 }, "right": { "op": "literal", "value": 1 } },
          "yes": { "op": "literal", "value": "1 item" },
          "no": { "op": "concat", "args": [{ "op": "arg", "index": 0 }, { "op": "literal", "value": " items" }] }
        }
        """
        let expr = try JSONDecoder().decode(CopyExpression.self, from: Data(exprJSON.utf8))
        XCTAssertEqual(try ShellCopyEvaluator.renderString(expr, args: [.int(1)]), "1 item")
        XCTAssertEqual(try ShellCopyEvaluator.renderString(expr, args: [.int(4)]), "4 items")

        // Calls: filterTruthy + join + trimDecimalZero + slice + regexTest.
        let joinJSON = """
        {
          "op": "call",
          "name": "join",
          "args": [
            { "op": "call", "name": "filterTruthy", "args": [{ "op": "array", "args": [
              { "op": "literal", "value": "alpha" },
              { "op": "literal", "value": "" },
              { "op": "literal", "value": "beta" }
            ]}]},
            { "op": "literal", "value": " · " }
          ]
        }
        """
        let joinExpr = try JSONDecoder().decode(CopyExpression.self, from: Data(joinJSON.utf8))
        XCTAssertEqual(try ShellCopyEvaluator.renderString(joinExpr), "alpha · beta")

        let trimJSON = """
        { "op": "call", "name": "trimDecimalZero", "args": [{ "op": "call", "name": "toFixed", "args": [{ "op": "literal", "value": 2 }, { "op": "literal", "value": 1 }] }] }
        """
        let trimExpr = try JSONDecoder().decode(CopyExpression.self, from: Data(trimJSON.utf8))
        XCTAssertEqual(try ShellCopyEvaluator.renderString(trimExpr), "2")
    }

    func testMobileOnlyCopyRegistryCoversFallbackAndHasBilingualEntries() {
        XCTAssertEqual(MobileOnlyCopy.text("mobile.todo.unsupportedCardNotice", language: .zh), "这一类暂时到电脑上处理")
        XCTAssertEqual(MobileOnlyCopy.text("mobile.todo.unsupportedCardNotice", language: .en), "Handle this one on desktop for now")
        XCTAssertEqual(MobileOnlyCopy.text("mobile.outbox.sending", language: .zh), "正在发送")
        XCTAssertEqual(MobileOnlyCopy.text("mobile.outbox.sending", language: .en), "Sending")
        XCTAssertEqual(MobileOnlyCopy.text("mobile.outbox.notDelivered", language: .zh), "没发出去")
        XCTAssertEqual(MobileOnlyCopy.text("mobile.outbox.notDelivered", language: .en), "Not delivered")
        XCTAssertEqual(MobileOnlyCopy.text("mobile.outbox.unknown", language: .zh), "还不确定发出去没有")
        XCTAssertEqual(MobileOnlyCopy.text("mobile.outbox.unknown", language: .en), "Not sure it went out")
        for entry in MobileOnlyCopy.allEntries {
            XCTAssertFalse(entry.scene.isEmpty, "Scene required for \(entry.key)")
            XCTAssertFalse(entry.reason.isEmpty, "Reason required for \(entry.key)")
            XCTAssertNotEqual(entry.zh?.isEmpty, true, "a Chinese line, when there is one, is not empty: \(entry.key)")
            XCTAssertFalse(entry.en.isEmpty, "en required for \(entry.key)")
        }
        // New words are English only; the Chinese interface shows them as they are.
        XCTAssertEqual(MobileOnlyCopy.text("mobile.workspacePath.note", language: .zh), "Files in the workspace open on the desktop.")
    }
}

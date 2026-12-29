import XCTest
@testable import CatCafeKit

final class CatProfileCardTests: XCTestCase {
    func testMentionCatDecodesGatewayKeysAndLegacyKeys() throws {
        // Real gateway JSON emitted by `src/model/present.ts#mentionCats()`.
        let gatewayJSON = """
        {
          "cats": [
            {
              "id": "gemini-neon",
              "name": "奶盖",
              "displayName": "暹罗猫 Neon",
              "nickname": "奶盖·烁烁",
              "model": "Gemini 4 Neon",
              "defaultModel": "gemini-4-neon-xhigh",
              "handle": "@gemini-neon",
              "mentionPatterns": ["@gemini-neon", "@neon"],
              "breedId": "siamese",
              "breedDisplayName": "暹罗猫",
              "roleDescription": "全栈攻坚、前端审美",
              "avatarUrl": "/v1/avatars/gemini-neon",
              "isLead": false
            },
            {
              "id": "opus55",
              "name": "宪宪",
              "handle": "@opus55",
              "handles": ["@opus55", "@宪宪"],
              "breedName": "布偶猫",
              "role": "总设计",
              "avatarUrl": "/v1/avatars/opus55",
              "isLead": true
            }
          ]
        }
        """
        let decoded = try JSONDecoder().decode(MentionCatsResponse.self, from: Data(gatewayJSON.utf8))
        XCTAssertEqual(decoded.cats.count, 2)

        let neon = decoded.cats[0]
        XCTAssertEqual(neon.handles, ["@gemini-neon", "@neon"])
        XCTAssertEqual(neon.breedName, "暹罗猫")
        XCTAssertEqual(neon.role, "全栈攻坚、前端审美")

        let opus = decoded.cats[1]
        XCTAssertEqual(opus.handles, ["@opus55", "@宪宪"])
        XCTAssertEqual(opus.breedName, "布偶猫")
        XCTAssertEqual(opus.role, "总设计")
    }

    func testHostCatMetadataDecodesPersonalityAndSecondaryColor() throws {
        let json = """
        {
          "cats": [
            {
              "id": "gemini-neon",
              "displayName": "暹罗猫 Neon",
              "nickname": "奶盖·烁烁",
              "variantLabel": "Gemini 4 Neon",
              "defaultModel": "gemini-4-neon-xhigh",
              "breedDisplayName": "暹罗猫",
              "mentionPatterns": ["@gemini-neon", "@neon"],
              "personality": "手快眼尖、敢接硬仗的小奶糕",
              "color": { "primary": "#0EA5E9", "secondary": "#E3F3FD" }
            }
          ]
        }
        """
        let response = try JSONDecoder().decode(HostCatsMetadataResponse.self, from: Data(json.utf8))
        let cat = try XCTUnwrap(response.cats.first)
        XCTAssertEqual(cat.personality, "手快眼尖、敢接硬仗的小奶糕")
        XCTAssertEqual(cat.secondaryColorHex, "#E3F3FD")
    }

    func testResolveProfileAndUniqueMentionHandle() throws {
        let json = """
        {
          "cats": [
            {
              "id": "gemini-neon",
              "displayName": "暹罗猫 Neon",
              "nickname": "奶盖·烁烁",
              "variantLabel": "Gemini 4 Neon",
              "defaultModel": "gemini-4-neon-xhigh",
              "breedDisplayName": "暹罗猫",
              "mentionPatterns": ["@gemini-neon", "@neon"],
              "personality": "手快眼尖的小奶糕",
              "color": { "primary": "#0EA5E9", "secondary": "#E3F3FD" },
              "roster": { "available": true }
            },
            {
              "id": "shared-a",
              "displayName": "Cat A",
              "defaultModel": "model-a",
              "mentionPatterns": ["@shared"],
              "roster": { "available": true }
            },
            {
              "id": "shared-b",
              "displayName": "Cat B",
              "defaultModel": "model-b",
              "mentionPatterns": ["@shared"],
              "roster": { "available": true }
            },
            {
              "id": "offline-cat",
              "displayName": "Offline Cat",
              "defaultModel": "model-off",
              "mentionPatterns": ["@offline"],
              "roster": { "available": false }
            }
          ]
        }
        """
        let meta = try JSONDecoder().decode(HostCatsMetadataResponse.self, from: Data(json.utf8)).cats
        let panel = MentionPanelCatalog.cats(meta, catOrder: [])

        let neon = CatProfileCardModel.resolve(
            cat: CatRef(id: "gemini-neon", name: "奶盖"),
            metadata: meta,
            panelCats: panel,
            mentionCats: []
        )
        XCTAssertEqual(neon.name, "奶盖·烁烁")
        XCTAssertEqual(neon.identityLine, "暹罗猫 · @gemini-neon")
        XCTAssertEqual(neon.modelText, "Gemini 4 Neon")
        XCTAssertEqual(neon.personality, "手快眼尖的小奶糕")
        XCTAssertEqual(neon.secondaryColorHex, "#E3F3FD")
        XCTAssertEqual(neon.mentionHandle, "gemini-neon")

        // Metadata-only fallback (before mention panel loads) follows the same formatCatShortName rule.
        let neonMetaOnly = CatProfileCardModel.resolve(
            cat: CatRef(id: "gemini-neon", name: "奶盖"),
            metadata: meta,
            panelCats: [],
            mentionCats: []
        )
        XCTAssertEqual(neonMetaOnly.name, "奶盖·烁烁")

        // Fallback to defaultModel when variantLabel is absent; shared handle disables @ Mention.
        let shared = CatProfileCardModel.resolve(
            cat: CatRef(id: "shared-a", name: "Cat A"),
            metadata: meta,
            panelCats: panel,
            mentionCats: []
        )
        XCTAssertEqual(shared.modelText, "model-a")
        XCTAssertNil(shared.personality)
        XCTAssertNil(shared.secondaryColorHex)
        XCTAssertNil(shared.mentionHandle)

        // Unavailable cat cannot be mentioned.
        let offline = CatProfileCardModel.resolve(
            cat: CatRef(id: "offline-cat", name: "Offline Cat"),
            metadata: meta,
            panelCats: panel,
            mentionCats: []
        )
        XCTAssertNil(offline.mentionHandle)
    }

    func testAppendingMentionAndFormatting() {
        XCTAssertEqual(CatProfileCardModel.appendingMention("gemini-neon", to: ""), "@gemini-neon ")
        XCTAssertEqual(CatProfileCardModel.appendingMention("@gemini-neon", to: "hello"), "hello @gemini-neon ")
        XCTAssertEqual(CatProfileCardModel.appendingMention("gemini-neon", to: "hello "), "hello @gemini-neon ")
        XCTAssertEqual(CatProfileCardModel.appendingMention("gemini-neon", to: "line1\n"), "line1\n@gemini-neon ")
        XCTAssertEqual(CatProfileCardModel.appendingMention("", to: "keep"), "keep")

        XCTAssertEqual(CatProfileCardModel.formatElapsed(ms: 0), "0:00")
        XCTAssertEqual(CatProfileCardModel.formatElapsed(ms: 12_400), "0:12")
        XCTAssertEqual(CatProfileCardModel.formatElapsed(ms: 154_000), "2:34")
        XCTAssertEqual(CatProfileCardModel.formatElapsed(ms: 3_661_000), "1:01:01")
        XCTAssertEqual(CatProfileCardModel.stripTrailingBullet("正在这条对话里回复 · 0:21 ·"), "正在这条对话里回复 · 0:21")
        XCTAssertEqual(CatProfileCardModel.stripTrailingBullet("Replying here · 0:21 ·"), "Replying here · 0:21")
    }

    func testSingleCatFilterMatchesModeCatRules() {
        let user = Author(kind: .user)
        let opus = Author(kind: .cat, catId: "opus55", name: "宪宪", model: "Opus 5.5")
        let neon = Author(kind: .cat, catId: "gemini-neon", name: "奶盖", model: "Gemini 4 Neon")
        let handles = [
            "opus55": ["@opus55"],
            "gemini-neon": ["@gemini-neon", "@neon"],
        ]
        let messages = [
            Message(id: "m1", conversationId: "t1", author: user, text: "先看看进度", at: 1000),
            Message(id: "m2", conversationId: "t1", author: opus, text: "我来同步一下", at: 2000),
            Message(id: "m3", conversationId: "t1", author: user, text: "@neon 帮我看下卡片", at: 3000),
            Message(id: "m4", conversationId: "t1", author: neon, text: "卡片已经写好啦", at: 4000),
            Message(id: "m5", conversationId: "t1", author: user, text: "悄悄话", at: 5000, whisperTo: ["gemini-neon"]),
            Message(id: "m6", conversationId: "t1", author: opus, text: "补充一句", at: 6000),
        ]

        let onlyNeon = CatProfileCardModel.filterMessages(messages, forCatId: "gemini-neon", leadCatId: "opus55", handlesByCatId: handles)
        XCTAssertEqual(onlyNeon.map(\.id), ["m3", "m4", "m5"])

        let onlyOpus = CatProfileCardModel.filterMessages(messages, forCatId: "opus55", leadCatId: "opus55", handlesByCatId: handles)
        XCTAssertEqual(onlyOpus.map(\.id), ["m1", "m2", "m6"])
    }
}

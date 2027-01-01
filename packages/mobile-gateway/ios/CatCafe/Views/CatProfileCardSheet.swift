import CatCafeKit
import SwiftUI

/// Bottom sheet shown when tapping a cat's avatar or name in a conversation (`CatProfileCard.tsx` on the desktop).
/// Single-purpose sheet: solid `Palette.surface1` background, content-fitted height, drag indicator.
struct CatProfileCardSheet: View {
    @Environment(AppModel.self) private var app
    let cat: CatRef
    let store: ConversationStore
    let efforts: ConversationEfforts
    let onMention: (String) -> Void
    let onOnlyCat: (String) -> Void
    let onInspect: (HomeLiveExecution) -> Void

    @State private var height: CGFloat = 300
    @State private var liveExecution: HomeLiveExecution?

    private var metadataCatalog: [HostCatMetadata] {
        app.catsMetadata.isEmpty ? app.todo.catsMetadata : app.catsMetadata
    }

    private var profile: CatProfileCardInfo {
        CatProfileCardModel.resolve(
            cat: cat,
            metadata: metadataCatalog,
            panelCats: app.mentionPanelCats,
            mentionCats: app.mentionCats
        )
    }

    private var replyingStartedAt: EpochMs? {
        liveExecution?.startedAt ?? store.activeReplyStart(forCatId: cat.id)
    }

    var body: some View {
        let info = profile
        let tint = info.secondaryColorHex.flatMap(Color.init(hexString:))

        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                header(info: info, tint: tint)
                bodySection(info: info)
                effortSection
                footer(info: info)
            }
            .onGeometryChange(for: CGFloat.self, of: \.size.height) { measured in
                if measured > 0 { height = measured }
            }
        }
        .scrollBounceBehavior(.basedOnSize)
        .presentationDetents([.height(max(180, height))])
        .presentationDragIndicator(.visible)
        .presentationBackground(Palette.surface1)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("catProfileCard-\(cat.id)")
        .task(id: cat.id) {
            await loadMetadataAndExecution()
        }
        .task { await efforts.load(store.id, app: app) }
        .toast(Bindable(store).toast)
    }

    // MARK: - Sections

    @ViewBuilder
    private func header(info: CatProfileCardInfo, tint: Color?) -> some View {
        if let tint {
            ZStack(alignment: .topLeading) {
                tint
                    .frame(maxWidth: .infinity)
                    .frame(height: 58)
                HStack(alignment: .bottom, spacing: 14) {
                    AvatarView(cat: info.avatar, size: 64, ring: true)
                        .padding(2)
                        .background(Palette.surface1, in: Circle())
                    identityText(info: info)
                        .padding(.bottom, 2)
                }
                .padding(.top, 26)
                .padding(.horizontal, 20)
                .padding(.bottom, 10)
            }
        } else {
            HStack(alignment: .center, spacing: 14) {
                AvatarView(cat: info.avatar, size: 64, ring: true)
                identityText(info: info)
            }
            .padding(.top, 28)
            .padding(.horizontal, 20)
            .padding(.bottom, 10)
        }
    }

    private func identityText(info: CatProfileCardInfo) -> some View {
        VStack(alignment: .leading, spacing: 3) {
            Text(info.name)
                .font(.title3.weight(.semibold))
                .foregroundStyle(Palette.ink)
                .lineLimit(1)
                .accessibilityIdentifier("catCardName")
            if let identity = info.identityLine, !identity.isEmpty {
                Text(identity)
                    .font(.footnote)
                    .foregroundStyle(Palette.muted)
                    .lineLimit(2)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("catCardIdentity")
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    @ViewBuilder
    private func bodySection(info: CatProfileCardInfo) -> some View {
        let hasLive = replyingStartedAt != nil
        let hasModel = info.modelText != nil
        let hasPersonality = info.personality != nil
        if hasLive || hasModel || hasPersonality {
            VStack(alignment: .leading, spacing: 8) {
                if let startedAt = replyingStartedAt {
                    replyingRow(startedAt: startedAt)
                }
                if let model = info.modelText {
                    HStack(alignment: .firstTextBaseline, spacing: 6) {
                        Text(app.todo.t("catProfileCardCopy.model"))
                            .font(.footnote)
                            .foregroundStyle(Palette.muted)
                        Text(model)
                            .font(.footnote.weight(.medium))
                            .foregroundStyle(Palette.body)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                    .accessibilityElement(children: .combine)
                    .accessibilityIdentifier("catCardModel")
                }
                if let personality = info.personality {
                    Text("「\(personality)」")
                        .font(.subheadline)
                        .foregroundStyle(Palette.body)
                        .lineSpacing(3)
                        .lineLimit(3)
                        .fixedSize(horizontal: false, vertical: true)
                        .accessibilityIdentifier("catCardPersonality")
                }
            }
            .padding(.horizontal, 20)
            .padding(.top, 4)
            .padding(.bottom, 14)
        }
    }

    @ViewBuilder private var effortSection: some View {
        if let effort = efforts[cat.id], !effort.options.isEmpty {
            VStack(alignment: .leading, spacing: 8) {
                Text(app.todo.mobileText("mobile.effort.title"))
                    .font(.footnote)
                    .foregroundStyle(Palette.muted)
                EffortChoices(effort: effort, saving: efforts.saving.contains(cat.id)) { level in Task { await efforts.choose(level, for: cat.id, in: store, app: app) } }
            }
            .padding(.horizontal, 20)
            .padding(.bottom, 16)
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("catCardEffort")
        }
    }

    private func replyingRow(startedAt: EpochMs) -> some View {
        TimelineView(.periodic(from: .now, by: 1)) { context in
            let nowMs = context.date.epochMs + app.serverSkewMs
            let elapsed = CatProfileCardModel.formatElapsed(ms: nowMs - startedAt)
            let workingRaw = app.todo.t("catProfileCardCopy.working", args: [.string(elapsed)])
            HStack(alignment: .firstTextBaseline, spacing: 7) {
                Circle()
                    .fill(Palette.info)
                    .frame(width: 8, height: 8)
                if let exec = liveExecution, exec.canInspect {
                    HStack(alignment: .firstTextBaseline, spacing: 4) {
                        Text(workingRaw)
                            .font(.footnote)
                            .foregroundStyle(Palette.body)
                        Button(app.todo.t("catProfileCardCopy.activity")) {
                            onInspect(exec)
                        }
                        .font(.footnote.weight(.medium))
                        .foregroundStyle(Palette.primaryActive)
                        .buttonStyle(.plain)
                        .accessibilityIdentifier("catCardActivity")
                    }
                } else {
                    Text(CatProfileCardModel.stripTrailingBullet(workingRaw))
                        .font(.footnote)
                        .foregroundStyle(Palette.body)
                }
            }
            .accessibilityIdentifier("catCardReplying")
        }
    }

    private func footer(info: CatProfileCardInfo) -> some View {
        VStack(spacing: 0) {
            Palette.hairline.frame(height: 1)
            HStack(spacing: 10) {
                Button {
                    if let handle = info.mentionHandle {
                        onMention(handle)
                    }
                } label: {
                    Text(app.todo.t("catProfileCardCopy.mention"))
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(Color.white)
                        .frame(maxWidth: .infinity, minHeight: 42)
                        .background(Palette.primary, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                        .opacity(info.mentionHandle != nil ? 1 : 0.45)
                }
                .buttonStyle(.plain)
                .disabled(info.mentionHandle == nil)
                .accessibilityIdentifier("catCardMention")

                Button {
                    onOnlyCat(info.id)
                } label: {
                    HStack(spacing: 6) {
                        Image(systemName: "eye")
                            .font(.footnote.weight(.medium))
                        Text(app.todo.t("catProfileCardCopy.onlyCat"))
                            .font(.subheadline.weight(.medium))
                    }
                    .foregroundStyle(Palette.ink)
                    .frame(maxWidth: .infinity, minHeight: 42)
                    .background(Palette.canvas, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                    .overlay(
                        RoundedRectangle(cornerRadius: 10, style: .continuous)
                            .strokeBorder(Palette.hairlineStrong, lineWidth: 1)
                    )
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("catCardOnlyCat")
            }
            .padding(.horizontal, 20)
            .padding(.top, 12)
            .padding(.bottom, 16)
        }
    }

    // MARK: - Live data

    private func loadMetadataAndExecution() async {
        if app.catsMetadata.isEmpty {
            await app.refreshCats()
        }
        guard let client = app.client else { return }
        if let happening = try? await client.readHomeHappeningNow(),
           app.isCurrent(client),
           let exec = happening.sources.executions.data?.executions.first(where: {
               $0.threadId == store.id && $0.catId == cat.id && $0.kind == "live_invocation"
           }) {
            liveExecution = exec
        }
    }
}

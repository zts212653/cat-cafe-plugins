import CatCafeKit
import SwiftUI

/// Settings, first thing: how big he reads. The sample is a cat's message as a conversation sets it, and follows the
/// thumb; the app itself changes when he lets go, so the slider does not move away under his finger. The slider stands
/// there while he follows the phone too, at the phone's size: moving it is picking a size of his own.
struct TextSizeSection: View {
    @Environment(AppModel.self) private var app
    @Environment(TextSizeSetting.self) private var setting
    @Environment(\.dynamicTypeSize) private var typeSize
    @State private var dragged: Int?

    private var step: Int { dragged ?? setting.step ?? TextSizeSetting.phoneStep }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(app.todo.mobileText("mobile.textSize.title"))
                .font(Fonts.section)
                .foregroundStyle(Palette.muted)
                .padding(.horizontal, 4)
            VStack(alignment: .leading, spacing: 12) {
                Toggle(isOn: Binding(
                    get: { setting.step == nil },
                    set: { follow in setting.choose(follow ? nil : TextSizeSetting.phoneStep) }
                )) {
                    Text(app.todo.mobileText("mobile.textSize.followPhone")).font(.body).foregroundStyle(Palette.ink)
                }
                .tint(Palette.primary)
                .accessibilityIdentifier("textSizeFollow")
                TextSizeSlider(dragged: $dragged)
                Divider()
                sample.dynamicTypeSize(setting.step == nil && dragged == nil ? typeSize : TextSizeSetting.steps[step])
            }
            .padding(14)
            .background(Palette.canvas, in: RoundedRectangle(cornerRadius: 12))
            .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(Palette.hairline))
        }
    }

    private var sample: some View {
        VStack(alignment: .leading, spacing: 6) {
            MarkdownView(text: app.todo.mobileText("mobile.textSize.sample"))
            Text(app.todo.mobileText("mobile.textSize.sampleBeside")).font(.subheadline).foregroundStyle(Palette.muted)
        }
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("textSizeSample")
    }
}

/// From iOS's standard size up. Used alone over a conversation, it shows what it does there once he lets go.
struct TextSizeSlider: View {
    @Environment(AppModel.self) private var app
    @Environment(TextSizeSetting.self) private var setting
    /// The step under his finger, for a sample beside it to follow.
    var dragged: Binding<Int?>?
    @State private var held: Int?

    private var step: Int { held ?? setting.step ?? TextSizeSetting.phoneStep }

    private func hold(_ next: Int?) {
        held = next
        dragged?.wrappedValue = next
    }

    var body: some View {
        HStack(spacing: 12) {
            Text(verbatim: "A").font(.footnote)
            Slider(value: Binding(get: { Double(step) }, set: { hold(Int($0.rounded())) }),
                   in: 0...Double(TextSizeSetting.steps.count - 1), step: 1) { editing in
                guard !editing, let held else { return }
                setting.choose(held)
                hold(nil)
            }
            .tint(Palette.primary)
            .accessibilityLabel(app.todo.mobileText("mobile.textSize.title"))
            .accessibilityValue("\(step + 1) / \(TextSizeSetting.steps.count)")
            .accessibilityIdentifier("textSizeSlider")
            Text(verbatim: "A").font(.title2)
        }
        .foregroundStyle(Palette.muted)
        // The two letters show the way, not the size.
        .dynamicTypeSize(.large)
    }
}

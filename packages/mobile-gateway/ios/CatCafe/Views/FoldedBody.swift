import CatCafeKit
import SwiftUI
import UIKit

/// Long message bodies he opened, remembered while the app runs, so a reply that scrolls out of the lazy list and
/// back stays open (the desktop keeps the same per message).
@MainActor @Observable
final class OpenedBodies {
    static let shared = OpenedBodies()
    private(set) var keys: Set<String> = []

    func toggle(_ key: String) {
        if keys.contains(key) { keys.remove(key) } else { keys.insert(key) }
    }

    /// A body opened under one key stays open under the next: a streamed reply once it is a message.
    func carry(from old: String, to new: String) {
        if keys.remove(old) != nil { keys.insert(new) }
    }
}

/// The conversation keeps a body in place while it opens or closes (`FoldPlace`): given where the body is, whether
/// it opens, and the change itself. Outside a conversation there is none, and the body just opens.
struct FoldToggle {
    let run: (_ anchor: UIView?, _ opening: Bool, _ toggle: @escaping () -> Void) -> Void
}

extension EnvironmentValues {
    @Entry var foldToggle: FoldToggle? = nil
}

/// A point of UIKit at the body's top, for where the body is in the list's scroll view.
private final class FoldAnchorBox {
    weak var view: UIView?
}

private struct FoldAnchor: UIViewRepresentable {
    let box: FoldAnchorBox

    func makeUIView(context: Context) -> UIView {
        let view = UIView()
        view.isUserInteractionEnabled = false
        box.view = view
        return view
    }

    func updateUIView(_ view: UIView, context: Context) { box.view = view }
}

/// A message body folded as on the desktop (`CollapsibleMarkdown.tsx`): past 20 lines (`TextFold`) the first
/// 320 points show, fading out over the last 36, with 「展开（还有 N 行）」 under them; 「收起」 folds it again.
/// Cat replies, letters and his own bubbles all fold, as they do there.
struct FoldedBody<Content: View>: View {
    @Environment(AppModel.self) private var app
    /// The words the content shows: the rule counts their lines.
    let text: String
    /// Which body this is, for remembering it open: a message id, or a part of one.
    let key: String
    @ViewBuilder var content: Content
    @Environment(\.foldToggle) private var foldToggle
    @State private var anchor = FoldAnchorBox()

    var body: some View {
        if let hidden = TextFold.hiddenLines(text) {
            let open = OpenedBodies.shared.keys.contains(key)
            VStack(alignment: .leading, spacing: 4) {
                content
                    // Its whole height, then the frame keeps the top 320 points.
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(height: open ? nil : TextFold.foldedHeight, alignment: .top)
                    .clipped()
                    // Clipping hides the rest, but taps would still land on it; they stop at the fold.
                    .contentShape(Rectangle())
                    .mask { if open { Rectangle() } else { fade } }
                Button {
                    let key = key
                    if let foldToggle {
                        foldToggle.run(anchor.view, !open) { OpenedBodies.shared.toggle(key) }
                    } else {
                        OpenedBodies.shared.toggle(key)
                    }
                } label: {
                    Text(open ? app.todo.t("replyBodyCopy.showLess")
                         : app.todo.t("replyBodyCopy.showMore", args: [.int(hidden)]))
                        .font(.footnote)
                        .foregroundStyle(Palette.muted)
                        .frame(minHeight: 30)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("bodyFold-\(key)")
            }
            .background(alignment: .topLeading) { FoldAnchor(box: anchor).frame(width: 1, height: 1) }
        } else {
            content
        }
    }

    private var fade: some View {
        VStack(spacing: 0) {
            Rectangle()
            LinearGradient(colors: [.black, .clear], startPoint: .top, endPoint: .bottom)
                .frame(height: TextFold.fadeHeight)
        }
    }
}

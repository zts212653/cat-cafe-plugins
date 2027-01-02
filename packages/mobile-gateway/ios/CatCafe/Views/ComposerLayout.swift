import SwiftUI

/// Where the parts of the message box stand. At rest all is on one line: `+`, the field, the buttons. While he writes,
/// the words take the whole width and everything else stands under them, as on the desktop and in the apps he comes from
/// (the owner, 01-02: nobody puts it over the words). One layout for both, so the field stays the same view and keeps
/// its focus and its caret when the box opens up.
struct ComposerLayout: Layout {
    enum Part { case field, plus, recipient, buttons }

    var writing: Bool
    /// At the largest sizes the cat and its level get a line to themselves, over the buttons.
    var recipientAlone: Bool
    /// On one line: what sets the buttons level with the last line of the words.
    var lift: CGFloat
    private let gap: CGFloat = 6

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let width = proposal.replacingUnspecifiedDimensions(by: CGSize(width: 320, height: 0)).width
        return CGSize(width: width, height: frames(width: width, height: proposal.height, subviews).height)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        for (view, frame) in frames(width: bounds.width, height: bounds.height, subviews).placed {
            view.place(at: CGPoint(x: bounds.minX + frame.minX, y: bounds.minY + frame.minY), proposal: ProposedViewSize(frame.size))
        }
    }

    private func frames(width: CGFloat, height: CGFloat?, _ subviews: Subviews) -> (placed: [(LayoutSubview, CGRect)], height: CGFloat) {
        func part(_ part: Part) -> LayoutSubview? { subviews.first { $0[ComposerPart.self] == part } }
        guard let field = part(.field), let buttons = part(.buttons) else { return ([], 0) }
        let plus = part(.plus), recipient = part(.recipient)
        let plusSize = plus?.sizeThatFits(.unspecified) ?? .zero, buttonsSize = buttons.sizeThatFits(.unspecified)
        let lead = plus == nil ? 0 : plusSize.width + gap
        let between = max(0, width - lead - buttonsSize.width - gap)
        var placed: [(LayoutSubview, CGRect)] = []
        var total: CGFloat

        if writing {
            let alone = recipientAlone && recipient != nil
            let named = recipient?.sizeThatFits(ProposedViewSize(width: alone ? width : between, height: nil)) ?? .zero
            let row = max(plusSize.height, buttonsSize.height, alone ? 0 : named.height)
            let under = row + gap + (alone ? named.height + gap : 0)
            let words = field.sizeThatFits(ProposedViewSize(width: width, height: height.map { max(0, $0 - under) }))
            placed.append((field, CGRect(x: 0, y: 0, width: width, height: words.height)))
            total = words.height + under
            if let recipient {
                placed.append((recipient, alone
                    ? CGRect(x: 0, y: words.height + gap, width: width, height: named.height)
                    : CGRect(x: lead, y: total - named.height, width: between, height: named.height)))
            }
        } else {
            let words = field.sizeThatFits(ProposedViewSize(width: between, height: height))
            total = max(words.height, plusSize.height + lift, buttonsSize.height + lift)
            placed.append((field, CGRect(x: lead, y: total - words.height, width: between, height: words.height)))
        }
        let floor = total - (writing ? 0 : lift)
        if let plus { placed.append((plus, CGRect(origin: CGPoint(x: 0, y: floor - plusSize.height), size: plusSize))) }
        placed.append((buttons, CGRect(origin: CGPoint(x: width - buttonsSize.width, y: floor - buttonsSize.height), size: buttonsSize)))
        return (placed, total)
    }
}

private struct ComposerPart: LayoutValueKey {
    static let defaultValue: ComposerLayout.Part? = nil
}

extension View {
    func composerPart(_ part: ComposerLayout.Part) -> some View { layoutValue(key: ComposerPart.self, value: part) }
}

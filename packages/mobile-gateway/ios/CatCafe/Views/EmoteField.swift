import CatCafeKit
import SwiftUI
import UIKit

/// A comment field (a note on a work, a quick reply from the mailbox) that writes a picked emote where its caret is, as
/// the composer's field does (`Composer.insert`): setting `pick` writes that emote's code over the selection, puts the
/// caret after it and clears `pick`. A selection taken in other words (the text changed since, by dictation or a send)
/// is not used: the code goes last.
struct CaretTextField: View {
    let title: String
    @Binding var text: String
    @Binding var pick: HomeEmote?

    @State private var selection: TextSelection?
    /// The words `selection` was taken in.
    @State private var selectionText = ""

    var body: some View {
        TextField(title, text: $text, selection: $selection, axis: .vertical)
            .onChange(of: selection) { _, _ in selectionText = text }
            .onChange(of: text) { _, now in
                if selectionText != now { selection = nil }
            }
            .onChange(of: pick) { _, emote in
                guard let emote else { return }
                pick = nil
                let picked = HomeEmotes.inserting(emote, into: text, over: selected)
                text = picked.text
                selectionText = picked.text
                if let caret = picked.text.utf16.index(picked.text.utf16.startIndex, offsetBy: picked.caret,
                                                       limitedBy: picked.text.utf16.endIndex) {
                    selection = TextSelection(insertionPoint: caret)
                }
            }
    }

    /// The selection in UTF-16 units; when none is known, a place past the end.
    private var selected: NSRange {
        guard let selection, selectionText == text, case .selection(let range) = selection.indices,
              let lower = Self.offset(of: range.lowerBound, in: text),
              let upper = Self.offset(of: range.upperBound, in: text)
        else { return NSRange(location: NSNotFound, length: 0) }
        return NSRange(location: lower, length: upper - lower)
    }

    /// `index` in UTF-16 units, nil when it is not a place in `text`.
    private static func offset(of index: String.Index, in text: String) -> Int? {
        guard index >= text.startIndex, index <= text.endIndex, index.samePosition(in: text.utf16) != nil else { return nil }
        return text.utf16.distance(from: text.utf16.startIndex, to: index)
    }
}

/// The cat face beside a comment field that opens the emote panel in the keyboard's place, as the composer's cat button
/// beside its field does (`Composer.emoteButton`).
struct EmoteToggle: View {
    @Binding var open: Bool
    var id: String

    @ScaledMetric(relativeTo: .body) private var side: CGFloat = 22

    var body: some View {
        Button { withAnimation(.easeOut(duration: 0.16)) { open.toggle() } } label: {
            CatEmoteFaceIcon(side: side)
                .foregroundStyle(open ? Palette.primary : Palette.muted)
                .frame(width: 38, height: 38)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Emotes")
        .accessibilityAddTraits(open ? .isSelected : [])
        .accessibilityIdentifier(id)
    }
}

/// Words that are not Markdown (a comment, a note on a work, a quoted passage) with the household's emotes drawn in
/// them as a message draws them, beside letters of `style`'s size. The caller sets the font and color.
struct EmoteWords: View {
    let text: String
    var style: ReadingText = .main

    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        EmoteText.inline(AttributedString(text), font: style.uiFont(typeSize))
    }
}

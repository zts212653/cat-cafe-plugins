import CatCafeKit
import SwiftUI
import UIKit

/// A comment field (a note on a work, a quick reply from the mailbox) that writes a picked emote where its caret is, as
/// the composer's field does (`Composer.insert`): setting `pick` writes that emote's code over the selection, puts the
/// caret after it and clears `pick`. Unlike the composer's, this field gives its place to the emote panel, so the pick
/// goes where the caret was when he left the field. A selection taken in other words (the text changed since, by
/// dictation or a send) is not used: the code goes last. A field that refuses the words (sending, dictating) keeps its
/// caret.
struct CaretTextField: View {
    let title: String
    @Binding var text: String
    @Binding var pick: HomeEmote?

    @State private var selection: TextSelection?
    /// The last caret or selection the field reported, kept when it reports none on leaving.
    @State private var caret: TextSelection?
    /// The words `caret` was taken in.
    @State private var caretText = ""

    var body: some View {
        TextField(title, text: $text, selection: $selection, axis: .vertical)
            .onChange(of: selection) { _, now in
                guard let now else { return }
                caret = now
                caretText = text
            }
            .onChange(of: text) { _, now in
                if caretText != now { caret = nil; selection = nil }
            }
            .onChange(of: pick) { _, emote in
                guard let emote else { return }
                pick = nil
                let picked = HomeEmotes.inserting(emote, into: text, over: selected)
                text = picked.text
                guard text == picked.text,
                      let place = picked.text.utf16.index(picked.text.utf16.startIndex, offsetBy: picked.caret,
                                                         limitedBy: picked.text.utf16.endIndex)
                else { return }
                let after = TextSelection(insertionPoint: place)
                caretText = picked.text
                caret = after
                selection = after
            }
    }

    /// The caret or selection in UTF-16 units; when none is known, a place past the end.
    private var selected: NSRange {
        guard let caret, caretText == text, case .selection(let range) = caret.indices,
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
/// them as his own messages draw them (a code in backticks stays words), beside letters of `style`'s size. The caller
/// sets the font and color.
struct EmoteWords: View {
    let text: String
    var style: ReadingText = .main

    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        EmoteText.plain(text, font: style.uiFont(typeSize))
    }
}

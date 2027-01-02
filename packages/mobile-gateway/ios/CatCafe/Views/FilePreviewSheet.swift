import CatCafeKit
import SwiftUI
import UIKit

/// A file path in a cat reply, opened (Task 640 ⑨): its name, its folder, what it is, and its words, read-only. Code
/// and text come with line numbers and keep each line whole (it scrolls sideways), the line the reply named marked and
/// in view, as GitHub's and GitLab's phone pages show a file; Markdown reads as Markdown. What cannot be shown says why.
struct FilePreviewSheet: View {
    @Environment(AppModel.self) private var app
    @Environment(\.dynamicTypeSize) private var typeSize
    let open: FileChip.Open
    let references: FileReferences
    @State private var state: Shown = .loading
    @State private var copied = false
    /// The title's mark grows with the title's text.
    @ScaledMetric(relativeTo: .title3) private var iconSize: CGFloat = 28

    enum Shown: Equatable {
        case loading
        case preview(ChatReferencePreview)
        case unreachable, denied, failed
    }

    private var target: ChatReferenceTarget? { references.found[open.messageId]?[open.reference] }
    private var preview: ChatReferencePreview? {
        guard case .preview(let preview) = state else { return nil }
        return preview
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            header
                .padding(.horizontal, 20)
                .padding(.top, 24)
                .padding(.bottom, 14)
            Rectangle().fill(Palette.hairline).frame(height: 1)
            content
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        }
        .background(Palette.surface1)
        .presentationDetents([.medium, .large])
        .presentationDragIndicator(.visible)
        .presentationBackground(Palette.surface1)
        .task(id: open) { await load() }
    }

    // MARK: Header

    private var name: String {
        preview?.name ?? target?.name ?? FileChip.Look(ChatReferenceTarget(kind: .missing), written: open.reference).name
    }
    private var directory: String? { preview?.directory ?? target?.directory }
    private var kind: ChatReferenceTarget.Kind? { preview?.kind ?? target?.kind }
    private var line: Int? { preview?.line ?? target?.line }

    private var header: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .center, spacing: 12) {
                FileKindIcon(kind: FileKind(name: name, directory: kind == .directory, mime: preview?.mime ?? target?.mime),
                             faded: kind == .missing, size: iconSize)
                VStack(alignment: .leading, spacing: 2) {
                    (Text(verbatim: name) + Text(verbatim: line.map { ":\($0)" } ?? "").foregroundColor(Palette.muted))
                        .font(.title3.weight(.semibold))
                        .foregroundStyle(Palette.ink)
                        .lineLimit(2)
                        .truncationMode(.middle)
                        .accessibilityIdentifier("filePreviewName")
                    if let directory, !directory.isEmpty {
                        Text(verbatim: directory)
                            .font(.footnote.monospaced())
                            .foregroundStyle(Palette.muted)
                            .lineLimit(2)
                            .truncationMode(.head)
                            .accessibilityIdentifier("filePreviewDirectory")
                    }
                }
            }
            if let facts = facts {
                Text(verbatim: facts)
                    .font(.footnote)
                    .foregroundStyle(Palette.muted)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("filePreviewFacts")
            }
            Button {
                UIPasteboard.general.string = copyText
                copied = true
            } label: {
                Label(app.todo.t(copied ? "clipboardCopy.copied" : "composerContextCopy.copyPath"),
                      systemImage: copied ? "checkmark" : "doc.on.doc")
                    .font(.subheadline.weight(.medium))
            }
            .buttonStyle(.bordered)
            .tint(Palette.primaryActive)
            .accessibilityIdentifier("filePreviewCopy")
        }
    }

    /// The desktop card's line (`ChatFileReferenceView`): type · lines · size · date.
    private var facts: String? {
        var parts: [String] = []
        if kind == .directory {
            parts.append(app.todo.t("chatReferenceCopy.directory"))
        } else if kind != .missing {
            if let word = FileKind.typeWord(name: name, directory: false) { parts.append(word) }
            if let count = preview?.lineCount { parts.append(String(format: app.todo.mobileText("mobile.filePreview.lines"), count)) }
            if let size = preview?.size ?? target?.size { parts.append(ByteCountFormatter.string(fromByteCount: Int64(size), countStyle: .file)) }
            if let at = (preview?.modifiedAt ?? target?.modifiedAt).flatMap(Self.date) { parts.append(at.formatted(date: .abbreviated, time: .shortened)) }
        }
        return parts.isEmpty ? nil : parts.joined(separator: " · ")
    }

    /// The path inside the project, as the reply named it: the folder, the name, the line.
    private var copyText: String {
        guard kind == .file || kind == .directory else { return open.reference }
        return (directory ?? "") + name + (kind == .directory && !name.hasSuffix("/") ? "/" : "") + (line.map { ":\($0)" } ?? "")
    }

    private static func date(_ iso: String) -> Date? {
        let withFraction = ISO8601DateFormatter()
        withFraction.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return withFraction.date(from: iso) ?? ISO8601DateFormatter().date(from: iso)
    }

    // MARK: Content

    @ViewBuilder private var content: some View {
        switch state {
        case .loading:
            ProgressView().frame(maxWidth: .infinity).padding(.top, 40)
        case .unreachable:
            reason(app.todo.mobileText("mobile.filePreview.unreachable"), retry: true)
        case .denied:
            reason(app.todo.mobileText("mobile.filePreview.denied"))
        case .failed:
            reason(app.todo.t("chatReferenceCopy.failed"), retry: true)
        case .preview(let preview):
            switch preview.kind {
            case .missing:
                reason(app.todo.t("chatMissingFileCopy.missing"))
            case .directory:
                reason(app.todo.mobileText("mobile.filePreview.folder"))
            case .file:
                switch preview.shown {
                case .lines(let lines):
                    if Self.isMarkdown(name: name, mime: preview.mime), preview.line == nil {
                        ScrollView {
                            VStack(alignment: .leading, spacing: 12) {
                                MarkdownView(text: TextDocument.maskLeadingFrontmatter(lines.lines.joined(separator: "\n")), size: .beside)
                                window(lines, of: preview.lineCount)
                            }
                            .padding(20)
                        }
                        .accessibilityIdentifier("filePreviewMarkdown")
                    } else {
                        FileLinesView(lines: lines, marked: preview.line, fontSize: max(13, ReadingText.beside.points(typeSize) - 1)) {
                            window(lines, of: preview.lineCount)
                        }
                    }
                case .pastEnd(let line):
                    reason(String(format: app.todo.mobileText("mobile.filePreview.pastEnd"), line))
                case .tooLong, nil:
                    reason(app.todo.mobileText("mobile.filePreview.binary"))
                }
            }
        }
    }

    /// Which lines are shown, when they are not the whole file.
    @ViewBuilder private func window(_ lines: ChatReferencePreview.Lines, of count: Int?) -> some View {
        if let count, let shown = lines.shownRange(of: count) {
            Text(verbatim: String(format: app.todo.mobileText("mobile.filePreview.window"), shown.lowerBound, shown.upperBound, count))
                .font(.footnote).foregroundStyle(Palette.muted)
                .accessibilityIdentifier("filePreviewWindow")
        } else if count == nil, lines.truncated {
            Text(app.todo.mobileText("mobile.filePreview.more"))
                .font(.footnote).foregroundStyle(Palette.muted)
                .accessibilityIdentifier("filePreviewWindow")
        }
    }

    private func reason(_ words: String, retry: Bool = false) -> some View {
        VStack(alignment: .leading, spacing: 14) {
            Text(words)
                .font(.body)
                .foregroundStyle(Palette.body)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityIdentifier("filePreviewReason")
            if retry {
                Button(app.todo.t("executionDetailCopy.retry")) { Task { await load() } }
                    .buttonStyle(.bordered)
                    .tint(Palette.primaryActive)
                    .accessibilityIdentifier("filePreviewRetry")
            }
        }
        .padding(20)
    }

    static func isMarkdown(name: String, mime: String?) -> Bool {
        mime == "text/markdown" || name.lowercased().hasSuffix(".md") || name.lowercased().hasSuffix(".mdx")
    }

    private func load() async {
        state = .loading
        do {
            state = .preview(try await references.preview(open))
        } catch let error as GatewayError {
            switch error {
            case _ where error.isDesktopAway: state = .unreachable
            case .http(403, _, _): state = .denied
            default: state = .failed
            }
        } catch {
            if !Task.isCancelled { state = .failed }
        }
    }
}

/// A file's words with their line numbers, each line whole: the block scrolls sideways, and the marked line (the one the
/// reply named) is tinted and brought into view.
private struct FileLinesView<Footer: View>: View {
    let lines: ChatReferencePreview.Lines
    let marked: Int?
    let fontSize: CGFloat
    @ViewBuilder let footer: () -> Footer
    @State private var viewport: CGFloat = 0

    var body: some View {
        let last = lines.startLine + lines.lines.count - 1
        let gutter = CGFloat(String(last).count) * fontSize * 0.62
        // One view that scrolls both ways, opened where the named line stands: it is as far down the words as it is
        // down the view, so it is in sight from the first layout (a `scrollTo` once the sheet is up was lost under its
        // presentation and left the line below the edge).
        let at = marked.map { CGFloat($0 - lines.startLine) + 0.5 } ?? 0
        let down = lines.lines.isEmpty ? 0 : min(1, max(0, at / CGFloat(lines.lines.count)))
        ScrollView([.vertical, .horizontal]) {
            VStack(alignment: .leading, spacing: 0) {
                ForEach(Array(lines.lines.enumerated()), id: \.offset) { index, words in
                    let number = lines.startLine + index
                    HStack(alignment: .firstTextBaseline, spacing: 14) {
                        Text(verbatim: "\(number)")
                            .foregroundStyle(Palette.muted)
                            .frame(width: gutter, alignment: .trailing)
                        Text(verbatim: words.isEmpty ? " " : words.replacingOccurrences(of: "\t", with: "    "))
                            .foregroundStyle(Palette.ink)
                            .fixedSize()
                    }
                    .font(.system(size: fontSize, design: .monospaced))
                    .padding(.vertical, 1.5)
                    .padding(.horizontal, 16)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(number == marked ? Palette.warning.opacity(0.16) : Color.clear)
                    .overlay(alignment: .leading) {
                        if number == marked { Rectangle().fill(Palette.warning).frame(width: 3) }
                    }
                    .accessibilityIdentifier(number == marked ? "filePreviewMarkedLine" : "filePreviewLine-\(number)")
                }
                footer()
                    .padding(.horizontal, 16)
                    .padding(.top, 12)
            }
            .padding(.vertical, 12)
            .frame(minWidth: viewport, alignment: .leading)
            .textSelection(.enabled)
        }
        .scrollBounceBehavior(.basedOnSize)
        .defaultScrollAnchor(UnitPoint(x: 0, y: down), for: .initialOffset)
        .onGeometryChange(for: CGFloat.self, of: \.size.width) { viewport = $0 }
        .accessibilityIdentifier("filePreviewLines")
    }
}

/// The chip's mark, larger, for the preview's title.
private struct FileKindIcon: View {
    let kind: FileKind
    let faded: Bool
    /// Drawn at the size it is shown, so it stays sharp at every text size.
    let size: CGFloat

    var body: some View {
        Image(uiImage: UIGraphicsImageRenderer(size: CGSize(width: size, height: size)).image { _ in
            kind.draw(in: CGRect(x: 0, y: 0, width: size, height: size), faded: faded)
        })
        .frame(width: size, height: size)
        .accessibilityHidden(true)
    }
}

import CatCafeKit
import SwiftUI
import UIKit

/// Asymmetrical speech-pin pill matching the F342 prototype (`.pin`):
/// small avatar circle + monospaced comment number, dashed terracotta border when held, solid terracotta when open.
struct WorkNotePinBadge: View {
    let number: Int
    var cat: CatRef? = nil
    var ownerInitial: String = "M"
    var isHeld: Bool = false
    var isSelected: Bool = false
    var isResolved: Bool = false

    private var shape: UnevenRoundedRectangle {
        UnevenRoundedRectangle(
            topLeadingRadius: 12,
            bottomLeadingRadius: 4,
            bottomTrailingRadius: 12,
            topTrailingRadius: 12,
            style: .continuous
        )
    }

    var body: some View {
        HStack(spacing: 4) {
            if let cat {
                AvatarView(cat: cat, size: 17, ring: false)
            } else {
                Circle()
                    .fill(isResolved ? Palette.surface3 : Palette.primarySoft)
                    .frame(width: 17, height: 17)
                    .overlay {
                        Text(ownerInitial)
                            .font(.footnote.weight(.semibold))
                            .minimumScaleFactor(0.6)
                            .foregroundStyle(isResolved ? Palette.faint : Palette.primaryActive)
                    }
            }
            Text("\(number)")
                .font(.footnote.weight(.semibold).monospacedDigit())
                .foregroundStyle(
                    isResolved
                        ? Palette.faint
                        : (isHeld || isSelected ? Palette.primaryActive : Palette.muted)
                )
        }
        .barTextSize()
        .padding(.leading, 3)
        .padding(.trailing, 7)
        .frame(height: 24)
        .background(Palette.canvas, in: shape)
        .overlay {
            if isHeld {
                shape.stroke(Palette.primary, style: StrokeStyle(lineWidth: 1.5, dash: [3.5, 2.5]))
            } else {
                shape.stroke(isSelected ? Palette.primary : Palette.hairlineStrong, lineWidth: isSelected ? 1.5 : 1)
            }
        }
        .shadow(color: Color.black.opacity(0.18), radius: 3, y: 1.5)
    }
}

/// Cropped thumbnail of a circled/brushed picture spot (or whole picture), used on the Note Paper (`52x40`),
/// All Comments list (`52x40`), chat bubbles (`36x28`), and composer held chips (`36x28`).
struct WorkPictureCropView: View {
    @Environment(AppModel.self) private var app

    var localImage: UIImage? = nil
    var snapshotSrc: String? = nil
    var snapshotWidth: Int
    var snapshotHeight: Int
    var region: WorkPictureRegion? = nil
    var size: CGSize = CGSize(width: 52, height: 40)
    var cornerRadius: CGFloat = 7

    private var resolvedImage: UIImage? {
        if let localImage { return localImage }
        guard let snapshotSrc, !snapshotSrc.isEmpty else { return nil }
        if case .loaded(let img)? = app.pictures.state(for: snapshotSrc) { return img }
        return nil
    }

    var body: some View {
        ZStack {
            Color.white
            if let img = resolvedImage {
                croppedCanvas(image: img)
            } else {
                Palette.surface2
                Image(systemName: "photo")
                    .font(.footnote)
                    .foregroundStyle(Palette.faint)
            }
        }
        .frame(width: size.width, height: size.height)
        .clipShape(RoundedRectangle(cornerRadius: cornerRadius, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: cornerRadius, style: .continuous)
                .strokeBorder(Palette.hairlineStrong, lineWidth: 1)
        )
        .task(id: snapshotSrc) {
            if localImage == nil, let src = snapshotSrc, !src.isEmpty {
                await app.pictures.load(src)
            }
        }
    }

    private func croppedCanvas(image: UIImage) -> some View {
        let imgW = CGFloat(max(1, snapshotWidth > 0 ? snapshotWidth : Int(image.size.width)))
        let imgH = CGFloat(max(1, snapshotHeight > 0 ? snapshotHeight : Int(image.size.height)))
        let boxW = size.width
        let boxH = size.height

        let layout = Self.computeCropLayout(
            imgW: imgW,
            imgH: imgH,
            boxW: boxW,
            boxH: boxH,
            region: region
        )

        return Canvas { ctx, _ in
            let drawRect = CGRect(x: layout.left, y: layout.top, width: layout.scaledW, height: layout.scaledH)
            ctx.draw(Image(uiImage: image), in: drawRect)

            if let strokes = region?.inkStrokes, !strokes.isEmpty {
                var path = Path()
                for stroke in strokes where stroke.count >= 2 {
                    for (idx, pt) in stroke.enumerated() where pt.count >= 2 {
                        let p = CGPoint(
                            x: layout.left + CGFloat(pt[0]) * layout.scale,
                            y: layout.top + CGFloat(pt[1]) * layout.scale
                        )
                        if idx == 0 { path.move(to: p) } else { path.addLine(to: p) }
                    }
                }
                ctx.stroke(
                    path,
                    with: .color(Color.white.opacity(0.92)),
                    style: StrokeStyle(lineWidth: 4, lineCap: .round, lineJoin: .round)
                )
                ctx.stroke(
                    path,
                    with: .color(Palette.primary),
                    style: StrokeStyle(lineWidth: 2, lineCap: .round, lineJoin: .round)
                )
            } else if let reg = region {
                let b = reg.boundingRect
                let rect = CGRect(
                    x: layout.left + CGFloat(b.x) * layout.scale,
                    y: layout.top + CGFloat(b.y) * layout.scale,
                    width: max(4, CGFloat(b.width) * layout.scale),
                    height: max(4, CGFloat(b.height) * layout.scale)
                )
                let rounded = Path(roundedRect: rect, cornerRadius: 2)
                ctx.stroke(rounded, with: .color(Color.white.opacity(0.9)), lineWidth: 2.4)
                ctx.stroke(rounded, with: .color(Palette.primary), lineWidth: 1.4)
            }
        }
        .frame(width: boxW, height: boxH)
    }

    struct CropLayout {
        let scale: CGFloat
        let scaledW: CGFloat
        let scaledH: CGFloat
        let left: CGFloat
        let top: CGFloat
    }

    static func computeCropLayout(
        imgW: CGFloat,
        imgH: CGFloat,
        boxW: CGFloat,
        boxH: CGFloat,
        region: WorkPictureRegion?
    ) -> CropLayout {
        let minFill = max(boxW / imgW, boxH / imgH)
        guard let region else {
            let scaledW = imgW * minFill
            let scaledH = imgH * minFill
            return CropLayout(
                scale: minFill,
                scaledW: scaledW,
                scaledH: scaledH,
                left: (boxW - scaledW) / 2,
                top: (boxH - scaledH) / 2
            )
        }
        let b = region.boundingRect
        let hasInk = region.inkStrokes?.isEmpty == false
        let rawScale = min(boxW / max(1, CGFloat(b.width)), boxH / max(1, CGFloat(b.height)), 0.42) * (hasInk ? 0.72 : 0.88)
        let scale = max(minFill, rawScale)
        let scaledW = imgW * scale
        let scaledH = imgH * scale
        let cx = (CGFloat(b.x) + CGFloat(b.width) / 2) * scale
        let cy = (CGFloat(b.y) + CGFloat(b.height) / 2) * scale
        let rawLeft = boxW / 2 - cx
        let rawTop = boxH / 2 - cy
        let clampedLeft = min(0, max(boxW - scaledW, rawLeft))
        let clampedTop = min(0, max(boxH - scaledH, rawTop))
        return CropLayout(scale: scale, scaledW: scaledW, scaledH: scaledH, left: clampedLeft, top: clampedTop)
    }
}

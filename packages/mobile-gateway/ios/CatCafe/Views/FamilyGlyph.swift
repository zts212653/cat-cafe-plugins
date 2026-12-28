import SwiftUI

/// A planet with a cat's ears and a ring: a conversation and the ones around it, as the desktop's `subThreads` glyph draws it.
private struct FamilyPlanet: Shape {
    func path(in rect: CGRect) -> Path {
        let scale = min(rect.width, rect.height) / 24
        func at(_ x: CGFloat, _ y: CGFloat) -> CGPoint { CGPoint(x: rect.minX + x * scale, y: rect.minY + y * scale) }
        var path = Path()
        path.move(to: at(5.6, 13.83))
        path.addCurve(to: at(6.06, 10.06), control1: at(5.37, 12.56), control2: at(5.53, 11.24))
        path.addLine(to: at(6.2, 3.6))
        path.addLine(to: at(9.36, 6.76))
        path.addCurve(to: at(14.64, 6.76), control1: at(11.04, 6.01), control2: at(12.96, 6.01))
        path.addLine(to: at(17.8, 3.6))
        path.addLine(to: at(17.96, 10.11))
        path.move(to: at(17.48, 16.19))
        path.addCurve(to: at(9.36, 18.64), control1: at(15.75, 18.9), control2: at(12.3, 19.94))
        path.move(to: at(19.99, 8))
        path.addCurve(to: at(19.43, 12.28), control1: at(23.24, 8.31), control2: at(23, 10.15))
        path.addCurve(to: at(5.91, 16.42), control1: at(15.86, 14.42), control2: at(10.07, 16.19))
        path.addCurve(to: at(3.03, 13.19), control1: at(1.75, 16.65), control2: at(0.52, 15.27))
        return path
    }
}

struct FamilyGlyph: View {
    /// A menu takes a picture, not a view.
    static let menuImage: Image = {
        let side: CGFloat = 22
        let picture = UIGraphicsImageRenderer(size: CGSize(width: side, height: side)).image { context in
            let path = FamilyPlanet().path(in: CGRect(x: 0, y: 0, width: side, height: side))
                .strokedPath(StrokeStyle(lineWidth: side * 1.75 / 24, lineCap: .round, lineJoin: .round))
            context.cgContext.addPath(path.cgPath)
            context.cgContext.fillPath()
        }
        return Image(uiImage: picture.withRenderingMode(.alwaysTemplate))
    }()

    /// Grows with the words it stands beside.
    @ScaledMetric(relativeTo: .subheadline) private var side: CGFloat = 19

    var body: some View {
        FamilyPlanet()
            .stroke(style: StrokeStyle(lineWidth: side * 1.75 / 24, lineCap: .round, lineJoin: .round))
            .frame(width: side, height: side)
            .accessibilityHidden(true)
    }
}

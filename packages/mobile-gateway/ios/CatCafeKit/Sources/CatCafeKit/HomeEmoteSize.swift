import CoreGraphics

extension HomeEmotes {
    /// The smallest box around the drawn part of a picture: the pixels whose alpha is above 24 of 255 (a shadow's
    /// faint edge is not the cat). `alpha` holds `width` × `height` values, row by row from the top. Nil when nothing
    /// is drawn or the map is not that size.
    public static func drawnBox(alpha: [UInt8], width: Int, height: Int) -> (x: Int, y: Int, width: Int, height: Int)? {
        guard width > 0, height > 0, alpha.count == width * height else { return nil }
        var minX = width, minY = height, maxX = -1, maxY = -1
        for y in 0..<height {
            let row = y * width
            for x in 0..<width where alpha[row + x] > 24 {
                minX = min(minX, x)
                maxX = max(maxX, x)
                minY = min(minY, y)
                maxY = max(maxY, y)
            }
        }
        guard maxX >= 0 else { return nil }
        return (minX, minY, maxX - minX + 1, maxY - minY + 1)
    }

    /// How large an emote is drawn beside letters of `pointSize`, once its transparent margins are cut off (`share`:
    /// the part of the square's width and height it keeps). The phone's line spacing is added after each line, so a
    /// taller picture opens its line: the height stays at most 1.3 times the letters, the width follows, and neither
    /// grows past the desktop's 1.55 (opus56 12-30). A wide picture such as [贴贴] gets as large as the desktop's.
    public static func drawnSize(share: CGSize, pointSize: CGFloat) -> CGSize {
        guard share.width > 0, share.height > 0 else { return CGSize(width: pointSize * 1.3, height: pointSize * 1.3) }
        let k = min(1.3 / share.height, 1.55)
        return CGSize(width: (share.width * k * pointSize).rounded(), height: (share.height * k * pointSize).rounded())
    }
}

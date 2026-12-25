/// Whether an open conversation keeps its newest message in view as more arrive.
///
/// Being near the bottom is not enough to go by. One long message puts the bottom a screen away in a single step,
/// which looks the same as the reader having left; and a long reply the reader opened there also pushes the bottom
/// away, and must not be scrolled past. What tells them apart is whether something new had just come in.
public struct FollowNewest: Equatable, Sendable {
    /// The reader is at the newest message: what comes next is scrolled to.
    public private(set) var following = true
    private var nearBottom = true
    /// The last content the list has been brought to, or that the reader was away for.
    private var seen: Int

    public init(version: Int = 0) { seen = version }

    /// The bottom came into reach, or went out of it.
    public mutating func reached(bottom: Bool, version: Int) {
        nearBottom = bottom
        if bottom {
            following = true
        } else if version == seen {
            following = false
        }
    }

    /// New content. True: scroll to it, then `settled`.
    public mutating func arrived(version: Int) -> Bool {
        if !following { seen = version }
        return following
    }

    /// The list has been brought to the newest message, as measured by then.
    public mutating func settled(version: Int) { seen = version }

    /// A finger moves the list: where it is now is where the reader wants it.
    public mutating func moved(version: Int) {
        seen = version
        following = nearBottom
    }

    /// The list was sent to the newest message on purpose: opened there, or the owner just wrote.
    public mutating func landed(version: Int) {
        seen = version
        following = true
    }
}

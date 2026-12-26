/// Whether an open conversation keeps its newest message in view as more arrive.
///
/// Being near the bottom is not enough to go by. One long message puts the bottom a screen away in a single step,
/// which looks the same as the reader having left; and a long reply the reader opened there also pushes the bottom
/// away, and must not be scrolled past. What tells them apart is whether something new had just come in, and whether
/// the reader's finger has the list.
public struct FollowNewest: Equatable, Sendable {
    /// The reader is at the newest message: what comes next is scrolled to.
    public private(set) var following = true
    /// The end of the newest message is in reach, as last heard.
    public private(set) var nearBottom = true
    /// The last content the list has been brought to, or that the reader was away for.
    private var seen: Int
    /// A finger has the list, or threw it and it still glides.
    private var held = false

    public init(version: Int = 0) { seen = version }

    /// The bottom came into reach, or went out of it.
    public mutating func reached(bottom: Bool, version: Int) {
        nearBottom = bottom
        if bottom {
            following = true
        } else if held || version == seen {
            following = false
        }
    }

    /// New content. True: scroll to it, then `settled`.
    public mutating func arrived(version: Int) -> Bool {
        if held { return false }
        if !following { seen = version }
        return following
    }

    /// The list has been brought to the newest message, as measured by then.
    public mutating func settled(version: Int) { seen = version }

    /// A finger takes the list: nothing scrolls it until `released`.
    public mutating func grabbed(version: Int) {
        rest(version: version, nearBottom: nearBottom)
        held = true
    }

    /// The finger is off and the list has stopped, `nearBottom` or not. True: it is still at the bottom and something
    /// came meanwhile, so scroll to it, then `settled`.
    public mutating func released(version: Int, nearBottom: Bool) -> Bool {
        guard held else { return false }
        if nearBottom, version != seen {
            self.nearBottom = true
            held = false
            following = true
            return true
        }
        rest(version: version, nearBottom: nearBottom)
        return false
    }

    /// An older page goes in above. True: the list belongs at the newest message, else at the message on top. A finger
    /// that is off counts first, though its `released` is yet to come: which of the two is first must not matter.
    public mutating func olderPageGoesIn(version: Int, nearBottom: Bool) -> Bool {
        _ = released(version: version, nearBottom: nearBottom)
        return following
    }

    /// Where the list is now is where the reader wants it.
    public mutating func rest(version: Int, nearBottom: Bool) {
        self.nearBottom = nearBottom
        held = false
        seen = version
        following = nearBottom
    }

    /// The conversation was opened at its newest message.
    public mutating func landed(version: Int) {
        held = false
        seen = version
        following = true
    }

    /// The owner just wrote: go to it from wherever the list was. It counts as new until `settled`, as it can be long.
    public mutating func wrote() {
        held = false
        following = true
    }
}

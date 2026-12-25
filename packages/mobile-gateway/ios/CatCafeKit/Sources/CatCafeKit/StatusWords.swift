import Foundation

/// What a cat is at, for the phone and the watch: English for the gateway's own phrases, by their key. It sends the Chinese
/// itself (`src/model/status.ts`); `test/phone-words.test.ts` checks that none of its keys is missing here.
private let english: [String: String] = [
    "idle": "Quiet",
    "thinking": "Thinking…",
    "working": "Working",
    "replying": "Replying",
    "replied": "Just replied",
    "error": "Hit an error",
    "tool.memory": "Searching memory",
    "tool.readFile": "Reading files",
    "tool.searchCode": "Searching code",
    "tool.editCode": "Editing code",
    "tool.runCommand": "Running a command",
    "tool.web": "Browsing",
    "tool.delegate": "Handing out work",
    "tool.message": "Sending a message",
    "tool.plan": "Planning",
    "tool.waitExternal": "Waiting on something",
    "tool.image": "Drawing",
]

public extension ConversationStatus {
    /// The line under a conversation. A cat's own words stay as written, and so does what this build does not know.
    func words(in language: ShellLanguage) -> String {
        guard language == .en, let key else { return text }
        if key == "handoff", let arg { return "Handing over to \(arg)" }
        return english[key] ?? text
    }
}

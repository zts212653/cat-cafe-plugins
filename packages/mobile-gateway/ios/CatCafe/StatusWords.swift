import CatCafeKit

extension ConversationStatus {
    var displayText: String { words(in: AppLanguage.shared.current) }
}

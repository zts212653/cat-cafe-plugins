import SwiftUI

struct HomeHeader: View {
    @Environment(AppModel.self) private var app
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        HStack(alignment: .center, spacing: 12) {
            HeaderCircleButton(systemName: "line.3.horizontal", accessibilityLabel: String(ui: "打开抽屉"), identifier: "drawerButton") {
                withAnimation(reduceMotion ? nil : .easeOut(duration: 0.22)) {
                    app.drawerOpen = true
                }
            }
            Text("Cat Café")
                .font(Fonts.brand)
                .foregroundStyle(Palette.ink)
                .barTextSize()
            Spacer()
            InboxButton()

            HeaderCircleButton(systemName: "square.and.pencil", accessibilityLabel: String(ui: "新对话"), identifier: "newConversationButton") {
                app.openNewConversation()
            }
        }
        .padding(.top, 6)
        .padding(.bottom, 4)
        .padding(.horizontal, 18)
    }
}

import SwiftUI
import WidgetKit

// The extension's entry point. It holds one thing: the Live Activity.
@main
struct KGCWidgets: WidgetBundle {
  var body: some Widget {
    KGCLiveActivityWidget()
  }
}

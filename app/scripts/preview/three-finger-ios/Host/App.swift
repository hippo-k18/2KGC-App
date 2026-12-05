import UIKit

final class TouchView: UIView {
  override init(frame: CGRect) { super.init(frame: frame); isMultipleTouchEnabled = true; backgroundColor = .white }
  required init?(coder: NSCoder) { fatalError() }
  func report(_ phase: String, _ event: UIEvent?) {
    let down = event?.allTouches?.filter { $0.phase != .ended && $0.phase != .cancelled }.count ?? 0
    NSLog("HOSTTOUCH %@ active=%d all=%d", phase, down, event?.allTouches?.count ?? 0)
  }
  override func touchesBegan(_ t: Set<UITouch>, with e: UIEvent?) { report("began+\(t.count)", e) }
  override func touchesMoved(_ t: Set<UITouch>, with e: UIEvent?) { report("moved", e) }
  override func touchesEnded(_ t: Set<UITouch>, with e: UIEvent?) { report("ended-\(t.count)", e) }
  override func touchesCancelled(_ t: Set<UITouch>, with e: UIEvent?) { report("cancelled", e) }
}

import SwiftUI
struct TouchRep: UIViewRepresentable {
  func makeUIView(context: Context) -> TouchView { TouchView(frame: .zero) }
  func updateUIView(_ v: TouchView, context: Context) {}
}
@main struct HostApp: App { var body: some Scene { WindowGroup { TouchRep().ignoresSafeArea() } } }

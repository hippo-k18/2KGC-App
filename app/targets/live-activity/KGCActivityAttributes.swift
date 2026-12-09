// The "Today at KGC" Live Activity's data (T528).
//
// KEEP IN STEP: this file exists twice, byte for byte, because the widget
// extension and the app's native module are separate Swift modules and
// ActivityKit matches an activity to its widget by the attributes type's name
// and Codable shape. The copies are
//   app/targets/live-activity/KGCActivityAttributes.swift   (the widget)
//   app/modules/kgc-live-activity/ios/KGCActivityAttributes.swift (the app)
// and app/src/lib/live-activity/native-files.test.ts fails if they differ.
//
// The fields mirror `Phase` in app/src/lib/live-activity/timeline-core.ts.
// Instants are epoch seconds (Double), not Date, so a push-to-update payload
// (phase 2) can carry them as plain JSON numbers.

import ActivityKit
import Foundation

public struct KGCPhase: Codable, Hashable {
  /// "now" (a session is running), "next" (counting down to one) or "done".
  public var kind: String
  public var sessionId: String
  public var title: String
  public var room: String
  /// Sponsor name, or "" when the session is not sponsored.
  public var sponsor: String
  public var startsAt: Double
  public var endsAt: Double
  /// "Up next": empty title and 0 when there is nothing after.
  public var nextTitle: String
  public var nextRoom: String
  public var nextStartsAt: Double

  public init(kind: String, sessionId: String, title: String, room: String, sponsor: String,
              startsAt: Double, endsAt: Double, nextTitle: String, nextRoom: String, nextStartsAt: Double) {
    self.kind = kind
    self.sessionId = sessionId
    self.title = title
    self.room = room
    self.sponsor = sponsor
    self.startsAt = startsAt
    self.endsAt = endsAt
    self.nextTitle = nextTitle
    self.nextRoom = nextRoom
    self.nextStartsAt = nextStartsAt
  }
}

@available(iOS 16.1, *)
public struct KGCActivityAttributes: ActivityAttributes {
  public struct ContentState: Codable, Hashable {
    /// What is true now.
    public var phase: KGCPhase
    /// What the widget shows once the activity goes stale (its staleDate is
    /// when `phase` stops being true) and the app has not sent anything newer.
    public var fallback: KGCPhase?

    public init(phase: KGCPhase, fallback: KGCPhase?) {
      self.phase = phase
      self.fallback = fallback
    }
  }

  /// Which conference the activity belongs to ("kgc-2027" or "demo"), so
  /// switching conference replaces it rather than updating it in place.
  public var conference: String

  public init(conference: String) {
    self.conference = conference
  }
}

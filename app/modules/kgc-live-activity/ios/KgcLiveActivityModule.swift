// The app side of the "Today at KGC" Live Activity (T528).
//
// Three calls from JS (app/src/lib/live-activity/native.ts): show, end and
// current. Everything about WHAT to show is decided in JS
// (timeline-core.ts); this file only hands it to ActivityKit. Live
// Activities need iOS 16.2 for ActivityContent and staleDate, so every call
// is a quiet no-op below that, and on a phone where the person has turned
// Live Activities off for KGC in Settings.

import ActivityKit
import ExpoModulesCore
import Foundation

struct PhaseRecord: Record {
  @Field var kind: String = "done"
  @Field var sessionId: String = ""
  @Field var title: String = ""
  @Field var room: String = ""
  @Field var sponsor: String = ""
  @Field var startsAt: Double = 0
  @Field var endsAt: Double = 0
  @Field var nextTitle: String = ""
  @Field var nextRoom: String = ""
  @Field var nextStartsAt: Double = 0

  var phase: KGCPhase {
    KGCPhase(kind: kind, sessionId: sessionId, title: title, room: room, sponsor: sponsor,
             startsAt: startsAt, endsAt: endsAt, nextTitle: nextTitle, nextRoom: nextRoom,
             nextStartsAt: nextStartsAt)
  }
}

struct ShowOptions: Record {
  @Field var conference: String = "kgc-2027"
  @Field var phase: PhaseRecord = PhaseRecord()
  @Field var fallback: PhaseRecord? = nil
  /// Epoch seconds; 0 for none.
  @Field var staleAt: Double = 0
  /// Replace a running activity with a new one (iOS's 8 hour limit).
  @Field var restart: Bool = false
  /// False from a background refresh: iOS only lets a foreground app start one.
  @Field var allowStart: Bool = true
}

/// When each activity was started, so JS can restart one before iOS stops it.
private let startedKey = "kgc.liveActivity.startedAt"

/// Phase 2 (T562): the ActivityKit push token of the running activity, so the
/// server can update the Lock Screen when a saved session moves. Kept per
/// process; JS reads it with `pushToken()` and hears changes on `onPushToken`.
nonisolated(unsafe) private var latestPushToken: [String: String]? = nil
nonisolated(unsafe) private var observedActivities = Set<String>()

public class KgcLiveActivityModule: Module {
  public func definition() -> ModuleDefinition {
    Name("KgcLiveActivity")

    Events("onPushToken")

    /// { activityId, token (hex) } of the running activity, or nil.
    Function("pushToken") { () -> [String: String]? in
      guard #available(iOS 16.2, *) else { return nil }
      guard let token = latestPushToken, Self.running().contains(where: { $0.id == token["activityId"] }) else {
        return nil
      }
      return token
    }

    /// Listen for token changes of activities started before this launch.
    Function("observePushTokens") { () -> Void in
      guard #available(iOS 16.2, *) else { return }
      for a in Self.running() { self.observe(a) }
    }

    Function("isSupported") { () -> Bool in
      if #available(iOS 16.2, *) {
        return ActivityAuthorizationInfo().areActivitiesEnabled
      }
      return false
    }

    /// The running activity: { id, conference, startedAt (epoch ms) }, or nil.
    Function("current") { () -> [String: Any]? in
      guard #available(iOS 16.2, *) else { return nil }
      guard let a = Self.running().first else { return nil }
      var out: [String: Any] = ["id": a.id, "conference": a.attributes.conference]
      if let started = (UserDefaults.standard.dictionary(forKey: startedKey) as? [String: Double])?[a.id] {
        out["startedAt"] = started
      }
      return out
    }

    /// Update the running activity, or start one. Returns its id, or nil when
    /// nothing is on screen (unsupported, turned off, or not allowed to start).
    AsyncFunction("show") { (options: ShowOptions) -> String? in
      guard #available(iOS 16.2, *) else { return nil }
      let state = KGCActivityAttributes.ContentState(
        phase: options.phase.phase, fallback: options.fallback?.phase)
      let content = ActivityContent(
        state: state,
        staleDate: options.staleAt > 0 ? Date(timeIntervalSince1970: options.staleAt) : nil,
        relevanceScore: 100)

      var running = Self.running()
      if let first = running.first, options.restart || first.attributes.conference != options.conference {
        if options.allowStart {
          for a in running { await a.end(nil, dismissalPolicy: .immediate) }
          running = []
        }
      }
      if let first = running.first {
        self.observe(first)
        await first.update(content)
        // Only one KGC activity at a time.
        for extra in running.dropFirst() { await extra.end(nil, dismissalPolicy: .immediate) }
        return first.id
      }
      guard options.allowStart, ActivityAuthorizationInfo().areActivitiesEnabled else { return nil }
      let attributes = KGCActivityAttributes(conference: options.conference)
      // With a push token when the build has the push entitlement; without it
      // (a simulator build, or one signed without push) ActivityKit refuses
      // `.token`, and the activity is started as before, updated by the app.
      let activity: Activity<KGCActivityAttributes>
      do {
        activity = try Activity.request(attributes: attributes, content: content, pushType: .token)
      } catch {
        activity = try Activity.request(attributes: attributes, content: content, pushType: nil)
      }
      Self.recordStart(activity.id)
      self.observe(activity)
      return activity.id
    }

    /// End every KGC activity. With a final phase it is shown until the system
    /// removes it; `immediate` removes it now.
    AsyncFunction("end") { (finalPhase: PhaseRecord?, immediate: Bool) in
      guard #available(iOS 16.2, *) else { return }
      for a in Self.running() {
        let content = finalPhase.map {
          ActivityContent(
            state: KGCActivityAttributes.ContentState(phase: $0.phase, fallback: nil),
            staleDate: nil)
        }
        await a.end(content, dismissalPolicy: immediate ? .immediate : .default)
      }
      UserDefaults.standard.removeObject(forKey: startedKey)
      latestPushToken = nil
    }
  }

  /// Forward each push token the activity is given to JS. Once per activity.
  @available(iOS 16.2, *)
  private func observe(_ activity: Activity<KGCActivityAttributes>) {
    let id = activity.id
    guard !observedActivities.contains(id) else { return }
    observedActivities.insert(id)
    Task { [weak self] in
      for await data in activity.pushTokenUpdates {
        let hex = data.map { String(format: "%02x", $0) }.joined()
        let token = ["activityId": id, "token": hex]
        latestPushToken = token
        self?.sendEvent("onPushToken", token)
      }
    }
  }

  @available(iOS 16.2, *)
  private static func running() -> [Activity<KGCActivityAttributes>] {
    Activity<KGCActivityAttributes>.activities.filter {
      $0.activityState == .active || $0.activityState == .stale
    }
  }

  private static func recordStart(_ id: String) {
    // Only the newest matters; older ids are of ended activities.
    UserDefaults.standard.set([id: Date().timeIntervalSince1970 * 1000], forKey: startedKey)
  }
}

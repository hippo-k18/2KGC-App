// The "Today at KGC" Live Activity (T528): the Lock Screen banner and the
// Dynamic Island.
//
// The views cannot run code after they are drawn, so all the deciding is done
// by the app (app/src/lib/live-activity/timeline-core.ts). What keeps moving on
// its own is Text(timerInterval:), which counts down to a session's end or
// start with no updates at all; and when the state's staleDate passes, the
// system redraws with `isStale`, and the view switches to the precomputed
// fallback phase.

import ActivityKit
import SwiftUI
import WidgetKit

private let navy = Color("KGCNavy")
private let blue = Color("KGCBlue")
private let sky = Color("KGCSky")

/// The phase to draw: the current one, or the fallback once it has gone stale.
@available(iOS 16.2, *)
private func shown(_ context: ActivityViewContext<KGCActivityAttributes>) -> KGCPhase {
  let state = context.state
  guard context.isStale else { return state.phase }
  if let fallback = state.fallback { return fallback }
  // Stale with nothing precomputed: the phase's moment has passed. A running
  // session past its end, or a countdown past its start, would show 0:00, so
  // say the plain thing instead.
  return KGCPhase(kind: "done", sessionId: "", title: "", room: "", sponsor: "",
                  startsAt: 0, endsAt: 0, nextTitle: "", nextRoom: "", nextStartsAt: 0)
}

private func date(_ seconds: Double) -> Date { Date(timeIntervalSince1970: seconds) }

/// kgc://agenda/<id>, the session in the app; the agenda when there is none.
private func link(_ phase: KGCPhase) -> URL? {
  guard !phase.sessionId.isEmpty,
        let id = phase.sessionId.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed)
  else { return URL(string: "kgc://agenda") }
  return URL(string: "kgc://agenda/\(id)")
}

/// When the countdown ends: a running session's end, or the next one's start.
private func target(_ phase: KGCPhase) -> Date {
  date(phase.kind == "now" ? phase.endsAt : phase.startsAt)
}

private func statusLabel(_ phase: KGCPhase) -> String {
  phase.kind == "now" ? "Now" : "Next"
}

private func countdownLabel(_ phase: KGCPhase) -> String {
  phase.kind == "now" ? "Ends in" : "Starts in"
}

/// The countdown. Counts by itself; the range's lower end only has to be in the past.
private struct Countdown: View {
  let to: Date
  var body: some View {
    Text(timerInterval: to.addingTimeInterval(-2 * 86_400)...to, countsDown: true, showsHours: true)
      .monospacedDigit()
  }
}

/// The KGC mark: the letters on the logo's blue, as small as the Island allows.
private struct KGCMark: View {
  var height: CGFloat = 18
  var body: some View {
    Text("KGC")
      .font(.system(size: height * 0.5, weight: .heavy, design: .rounded))
      .foregroundStyle(.white)
      .padding(.horizontal, height * 0.25)
      .frame(height: height)
      .background(RoundedRectangle(cornerRadius: height * 0.28, style: .continuous).fill(blue))
      .accessibilityLabel("KGC")
  }
}

private struct SponsorChip: View {
  let name: String
  var body: some View {
    Text("Sponsored by \(name)")
      .font(.caption2.weight(.semibold))
      .foregroundStyle(sky)
      .lineLimit(1)
      .padding(.horizontal, 7)
      .padding(.vertical, 2)
      .background(Capsule().fill(.white.opacity(0.14)))
  }
}

/// "Room · Sponsored by X", either part optional.
private struct WhereLine: View {
  let phase: KGCPhase
  var body: some View {
    HStack(spacing: 6) {
      if !phase.room.isEmpty {
        Label(phase.room, systemImage: "mappin.and.ellipse")
          .labelStyle(.titleAndIcon)
          .font(.footnote)
          .foregroundStyle(sky)
          .lineLimit(1)
      }
      if !phase.sponsor.isEmpty { SponsorChip(name: phase.sponsor) }
    }
  }
}

/// "Up next 11:00 AM  Title · Room", one line.
private struct UpNextLine: View {
  let phase: KGCPhase
  var body: some View {
    if phase.nextTitle.isEmpty {
      Text(phase.kind == "now" ? "Last session today" : " ")
        .font(.footnote)
        .foregroundStyle(sky.opacity(0.8))
    } else {
      HStack(spacing: 6) {
        Text("Up next").font(.footnote.weight(.semibold)).foregroundStyle(sky)
        Text(date(phase.nextStartsAt), style: .time).font(.footnote).foregroundStyle(sky).monospacedDigit()
        Text(phase.nextRoom.isEmpty ? phase.nextTitle : "\(phase.nextTitle) · \(phase.nextRoom)")
          .font(.footnote)
          .foregroundStyle(.white)
          .lineLimit(1)
      }
    }
  }
}

@available(iOS 16.2, *)
private struct LockScreenView: View {
  let context: ActivityViewContext<KGCActivityAttributes>

  var body: some View {
    let phase = shown(context)
    VStack(alignment: .leading, spacing: 8) {
      HStack(alignment: .center, spacing: 8) {
        KGCMark()
        Text(phase.kind == "done" ? "Today at KGC" : statusLabel(phase))
          .font(.subheadline.weight(.semibold))
          .foregroundStyle(sky)
        Spacer(minLength: 8)
        if phase.kind != "done" {
          Text(countdownLabel(phase)).font(.footnote).foregroundStyle(sky)
          Countdown(to: target(phase))
            .font(.title3.weight(.semibold))
            .foregroundStyle(.white)
            .multilineTextAlignment(.trailing)
            .frame(maxWidth: 86, alignment: .trailing)
        }
      }
      if phase.kind == "done" {
        Text("Today's sessions are over")
          .font(.headline)
          .foregroundStyle(.white)
      } else {
        VStack(alignment: .leading, spacing: 4) {
          Text(phase.title)
            .font(.headline)
            .foregroundStyle(.white)
            .lineLimit(2)
          WhereLine(phase: phase)
        }
        Rectangle().fill(.white.opacity(0.16)).frame(height: 0.5)
        UpNextLine(phase: phase)
      }
    }
    .padding(16)
    .widgetURL(link(phase))
  }
}

@available(iOS 16.2, *)
struct KGCLiveActivityWidget: Widget {
  var body: some WidgetConfiguration {
    ActivityConfiguration(for: KGCActivityAttributes.self) { context in
      LockScreenView(context: context)
        .activityBackgroundTint(navy)
        .activitySystemActionForegroundColor(.white)
    } dynamicIsland: { context in
      let phase = shown(context)
      return DynamicIsland {
        DynamicIslandExpandedRegion(.leading) {
          HStack(spacing: 6) {
            KGCMark(height: 20)
            Text(phase.kind == "done" ? "Today" : statusLabel(phase))
              .font(.subheadline.weight(.semibold))
              .foregroundStyle(sky)
          }
          .padding(.leading, 4)
        }
        DynamicIslandExpandedRegion(.trailing) {
          if phase.kind != "done" {
            Countdown(to: target(phase))
              .font(.title3.weight(.semibold))
              .foregroundStyle(.white)
              .multilineTextAlignment(.trailing)
              .frame(maxWidth: 80, alignment: .trailing)
              .padding(.trailing, 4)
          }
        }
        DynamicIslandExpandedRegion(.bottom) {
          VStack(alignment: .leading, spacing: 6) {
            if phase.kind == "done" {
              Text("Today's sessions are over").font(.headline).foregroundStyle(.white)
            } else {
              Text(phase.title)
                .font(.headline)
                .foregroundStyle(.white)
                .lineLimit(1)
              WhereLine(phase: phase)
              UpNextLine(phase: phase)
            }
          }
          .frame(maxWidth: .infinity, alignment: .leading)
          .padding(.horizontal, 4)
        }
      } compactLeading: {
        KGCMark(height: 16)
      } compactTrailing: {
        if phase.kind == "done" {
          Image(systemName: "checkmark").foregroundStyle(sky)
        } else {
          Countdown(to: target(phase))
            .font(.caption.weight(.semibold))
            .foregroundStyle(sky)
            .multilineTextAlignment(.trailing)
            .frame(maxWidth: 46)
        }
      } minimal: {
        KGCMark(height: 14)
      }
      .widgetURL(link(phase))
      .keylineTint(blue)
    }
  }
}

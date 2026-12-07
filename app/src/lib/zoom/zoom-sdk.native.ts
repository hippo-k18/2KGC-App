import { NativeModules } from 'react-native';

import { meetingIsOver, sdkSucceeded, type JoinPlan } from './join-core';

/**
 * The Zoom Meeting SDK on iOS and Android (T540).
 *
 * `@zoom/meetingsdk-react-native` is driven through its native module and its
 * event helper rather than its `ZoomSDKProvider`. The provider initialises once,
 * on mount, with a token it must already have; here the token is fetched per
 * session, when somebody presses "Join in app", and expires after two hours.
 *
 * Absent in Expo Go, which ships a fixed set of native modules: then
 * `zoomSdkAvailable()` is false and the caller opens Zoom instead.
 *
 * ── Joining quietly ─────────────────────────────────────────────────────────
 *
 * Attendees join with the camera off (`noVideo`) and are muted as soon as the
 * join is confirmed. Audio is connected so they can hear the session; iOS may
 * ask for the microphone at that moment, and saying no leaves them listening.
 * Nothing here asks for the camera: Zoom asks only if they tap Start Video.
 *
 * Leaving is Zoom's own Leave button. The meeting screen is Zoom's, drawn over
 * the app, so when it closes the attendee is back on the session page they
 * started from; `onLeft` lets that page clear its busy state.
 */
export type SdkJoinResult = { ok: true } | { ok: false; message: string };

type Sub = { remove: () => void };

function native(): any {
  return NativeModules.RNZoomSDK ?? null;
}

export function zoomSdkAvailable(): boolean {
  return native() !== null;
}

function listen(event: string, handler: (payload: any) => void): Sub {
  // Required lazily so a build without the module never evaluates it.
  const { addZoomEventListener } = require('@zoom/meetingsdk-react-native');
  return addZoomEventListener(event, handler);
}

/** The token the SDK was last authorised with, and until when. */
let authorised: { signature: string; untilMs: number } | null = null;

async function authorise(signature: string): Promise<boolean> {
  const rn = native();
  if (authorised?.signature === signature && (await rn.isInitialized().catch(() => false))) return true;

  return new Promise<boolean>((resolve) => {
    let settled = false;
    const done = (ok: boolean) => {
      if (settled) return;
      settled = true;
      sub.remove();
      clearTimeout(timer);
      if (ok) authorised = { signature, untilMs: Date.now() + 60 * 60_000 };
      resolve(ok);
    };
    const sub = listen('onAuthReturn', (e) => done(sdkSucceeded(e?.error)));
    const timer = setTimeout(() => done(false), 20_000);
    Promise.resolve(
      rn.initSDK({ jwtToken: signature, domain: 'zoom.us', enableLog: false, logSize: 5 }),
    ).catch(() => done(false));
  });
}

export async function joinWithSdk(
  plan: Extract<JoinPlan, { kind: 'sdk' }>,
  onLeft: () => void,
): Promise<SdkJoinResult> {
  const rn = native();
  if (!rn) return { ok: false, message: 'Zoom is not part of this build.' };

  if (!(await authorise(plan.signature))) {
    return { ok: false, message: 'Zoom did not accept the app. Open it in Zoom instead.' };
  }

  const subs: Sub[] = [];
  const cleanUp = () => {
    while (subs.length) subs.pop()!.remove();
  };
  subs.push(
    listen('onJoinMeetingConfirmed', () => {
      // Muted on entry, whatever the meeting's own setting says.
      rn.muteMyAudio(true).catch(() => {});
      rn.muteMyVideo(true).catch(() => {});
    }),
    listen('onMeetingStateChange', (e) => {
      if (meetingIsOver(e?.state)) {
        cleanUp();
        onLeft();
      }
    }),
  );

  try {
    const result = await rn.joinMeeting({
      userName: plan.userName,
      meetingNumber: plan.meetingNumber,
      password: plan.passcode,
      noVideo: true,
      noAudio: false,
      // Android-only switches: no invite, no dial-out, no recording button.
      noInvite: true,
      noPhoneDialOut: true,
      noRecord: true,
    });
    if (!sdkSucceeded(result)) {
      cleanUp();
      return { ok: false, message: 'Zoom could not join this session. Open it in Zoom instead.' };
    }
    return { ok: true };
  } catch {
    cleanUp();
    return { ok: false, message: 'Zoom could not join this session. Open it in Zoom instead.' };
  }
}

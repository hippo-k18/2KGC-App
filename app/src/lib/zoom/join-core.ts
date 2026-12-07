import { playableUrl } from '@/lib/data/watch-core';

/**
 * What "Join in app" does with the website's answer (T540). Pure, so every
 * branch is tested without a phone, a network or Zoom.
 *
 * `POST /api/zoom/signature` answers one of:
 *
 *   200  a Meeting SDK signature and the passcode → join inside the app, or,
 *        where the SDK is not in this build (Expo Go, the web), open the
 *        join link it sent, which carries the passcode
 *   503  no Zoom keys on the server yet, with the join link → open Zoom
 *   409  a Zoom link with no meeting number (a personal or registration
 *        link), with the join link → open Zoom
 *   401, 403, 404, 429 → say why, open nothing
 *   anything else, or no answer at all → open the stream's own link, which
 *        has no passcode in it, so Zoom asks for it: worse, but not a dead end
 */

export interface SignatureAnswer {
  /** 0 when the request never got an answer. */
  status: number;
  body: Record<string, unknown>;
}

export type JoinPlan =
  | {
      kind: 'sdk';
      sdkKey: string;
      signature: string;
      meetingNumber: string;
      passcode: string;
      userName: string;
      webinar: boolean;
      /** Where "Open in Zoom" goes if Zoom turns the in-app join down. */
      openUrl: string | null;
    }
  | { kind: 'open'; url: string }
  | { kind: 'refused'; message: string };

const str = (v: unknown) => (typeof v === 'string' ? v : '');

export function planZoomJoin(
  answer: SignatureAnswer,
  ctx: {
    /** The native Meeting SDK is linked into this build. */
    sdkAvailable: boolean;
    /** The stream document's link, no passcode in it. */
    fallbackUrl: string | null | undefined;
    /** The name on the attendee's own profile, if the phone has one. */
    profileName?: string | null;
  },
): JoinPlan {
  const { status, body } = answer;
  const joinUrl = playableUrl(str(body.joinUrl));
  const fallback = playableUrl(ctx.fallbackUrl);
  const message = str(body.message);

  if (status === 200) {
    const signature = str(body.signature);
    const sdkKey = str(body.sdkKey);
    const meetingNumber = str(body.meetingNumber);
    if (ctx.sdkAvailable && signature && sdkKey && /^[0-9]{9,11}$/.test(meetingNumber)) {
      const userName = (ctx.profileName ?? '').trim() || str(body.displayName).trim() || 'KGC attendee';
      return {
        kind: 'sdk',
        sdkKey,
        signature,
        meetingNumber,
        passcode: str(body.passcode),
        userName: userName.slice(0, 64),
        webinar: body.kind === 'webinar',
        openUrl: joinUrl ?? fallback,
      };
    }
    const url = joinUrl ?? fallback;
    return url ? { kind: 'open', url } : { kind: 'refused', message: 'The link to this session is missing.' };
  }

  if ((status === 503 || status === 409) && joinUrl) return { kind: 'open', url: joinUrl };

  if (status === 401 || status === 403 || status === 404 || status === 409 || status === 429) {
    return { kind: 'refused', message: message || 'You cannot join this session.' };
  }

  // No answer, a 500, or a 503 from a server with the demo switched off.
  return fallback
    ? { kind: 'open', url: fallback }
    : { kind: 'refused', message: 'Could not reach the server. Try again in a moment.' };
}

/** The SDK's auth and join results, on both platforms' spellings. */
export function sdkSucceeded(code: unknown): boolean {
  return typeof code === 'string' && /(_Success|SUCCESS)$/.test(code);
}

/** The meeting is over for this attendee, whoever ended it. */
export function meetingIsOver(state: unknown): boolean {
  return typeof state === 'string' && /(Idle|Ended|Failed|IDLE|ENDED|FAILED)$/.test(state);
}

/** The path on www, per conference: the demo has its own project and its own route. */
export function signaturePath(isDemo: boolean): string {
  return isDemo ? '/api/demo/zoom/signature' : '/api/zoom/signature';
}

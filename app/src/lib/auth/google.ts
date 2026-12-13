import { Platform } from 'react-native';
import { signInWithCustomToken } from 'firebase/auth';

import { activeConference } from '@/lib/conference/conference';
import { getFirebaseAuth } from '@/lib/firebase/client';
import { post } from '@/lib/auth/otp';

/**
 * Sign in with Google (T477).
 *
 * Tap the button, Google's own account sheet appears (Google Sign-In SDK on
 * iOS, Google Play services on Android), and the app gets a Google ID token.
 * That token goes to the website at `/api/auth/google`, which verifies it with
 * Google's keys and our client ids, finds or makes the account for that
 * address (the same account a ticket purchase made) and answers with a
 * Firebase custom token. Nothing about who the caller is, or what they may do,
 * is decided on the phone.
 *
 * ── Where the module is missing ────────────────────────────────────────────
 *
 * `@react-native-google-signin/google-signin` is a native module. Expo Go and
 * the web build do not have it, and importing it there throws, so it is
 * required lazily and only when the button is shown.
 *
 * ── Client ids ─────────────────────────────────────────────────────────────
 *
 * `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID` is the OAuth "Web application" client id:
 * both platforms ask Google for an ID token addressed to it, which is what the
 * server checks. iOS also needs its own `EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID`, and
 * `app.config.js` turns it into the URL scheme Google's sheet returns through.
 * Android needs no id in the app, only its signing key's SHA-1 registered on an
 * Android client in the same project. Client ids are not secrets. With the ids
 * unset the button is not shown at all, so a build made before the console
 * steps is never left with a primary button that cannot work.
 *
 * ── The emulator stand-in ──────────────────────────────────────────────────
 *
 * Simulators have no Google account to pick. A build pointed at the emulator
 * with `EXPO_PUBLIC_GOOGLE_STAND_IN=1` replaces the sheet with a box asking for
 * an address, and sends an unsigned stand-in token that only a `next dev`
 * server talking to the Auth emulator, with its own switch on, will accept
 * (`scripts/src/lib/google-id-token.ts`). Every other build ignores it.
 */

const WEB_CLIENT_ID = process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID ?? '';
const IOS_CLIENT_ID = process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID ?? '';
const USE_EMULATOR = process.env.EXPO_PUBLIC_USE_EMULATOR === '1';
const STAND_IN = USE_EMULATOR && process.env.EXPO_PUBLIC_GOOGLE_STAND_IN === '1';

const isSet = (id: string) => id.length > 0 && !id.startsWith('REPLACE_');

export type GoogleMode = 'native' | 'stand-in' | 'off';

export function googleMode(): GoogleMode {
  if (Platform.OS === 'web') return 'off';
  if (STAND_IN) return 'stand-in';
  if (!isSet(WEB_CLIENT_ID)) return 'off';
  if (Platform.OS === 'ios' && !isSet(IOS_CLIENT_ID)) return 'off';
  return nativeModule() ? 'native' : 'off';
}

type GoogleSigninModule = typeof import('@react-native-google-signin/google-signin');
let loaded: GoogleSigninModule | null | undefined;

function nativeModule(): GoogleSigninModule | null {
  if (loaded !== undefined) return loaded;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    loaded = require('@react-native-google-signin/google-signin') as GoogleSigninModule;
  } catch {
    loaded = null;
  }
  return loaded;
}

export type GoogleResult = { ok: true } | { ok: false; cancelled?: true; message: string };

/**
 * The Google account's photo URL from the last sign-in on this launch (T496),
 * handed over once. The session is a Firebase custom token, so the Firebase
 * user carries no photo; this is the only place the app sees it. Used by
 * `lib/photo/prompt.ts` as the default photo for a profile that has none.
 */
let googlePhoto: string | null = null;

export function takeGooglePhoto(): string | null {
  const url = googlePhoto;
  googlePhoto = null;
  return url;
}

const NOT_REACHED = 'Could not reach the sign-in service. You are not signed in.';

/** Exchange a Google ID token for a session. */
async function redeem(idToken: string): Promise<GoogleResult> {
  const res = await post<{ token?: string }>(`${activeConference().authPath}/google`, { idToken });
  if (res.ok) {
    if (!res.data?.token) return { ok: false, message: NOT_REACHED };
    await signInWithCustomToken(getFirebaseAuth(), res.data.token);
    return { ok: true };
  }
  switch (res.tag) {
    case 'email-unverified':
      return { ok: false, message: 'This Google account has no verified email address. Use an emailed code instead.' };
    case 'not-configured':
      return { ok: false, message: 'Google sign-in is not available yet. Use an emailed code instead.' };
    case 'resource-exhausted':
      return { ok: false, message: 'Too many attempts. Try again in a few minutes.' };
    case 'use-code':
      return { ok: false, message: 'This account signs in with an emailed code. Use Email me a code instead.' };
    case 'invalid-token':
      return { ok: false, message: 'Google sign-in did not work. Try again, or use an emailed code.' };
    default:
      return { ok: false, message: NOT_REACHED };
  }
}

/** The native sheet. Resolves `cancelled` when the person closes it. */
export async function signInWithGoogle(): Promise<GoogleResult> {
  const mod = nativeModule();
  if (!mod) return { ok: false, message: 'Google sign-in is not available in this build.' };
  const { GoogleSignin, isErrorWithCode, statusCodes } = mod;

  let idToken: string | null = null;
  try {
    GoogleSignin.configure({
      webClientId: WEB_CLIENT_ID,
      ...(Platform.OS === 'ios' ? { iosClientId: IOS_CLIENT_ID } : {}),
    });
    if (Platform.OS === 'android') {
      await GoogleSignin.hasPlayServices({ showPlayServicesUpdateDialog: true });
    }
    const res = await GoogleSignin.signIn();
    if (res.type === 'cancelled') return { ok: false, cancelled: true, message: '' };
    idToken = res.data.idToken;
    googlePhoto = res.data.user.photo ?? null;
  } catch (e) {
    if (isErrorWithCode(e)) {
      if (e.code === statusCodes.SIGN_IN_CANCELLED) return { ok: false, cancelled: true, message: '' };
      if (e.code === statusCodes.IN_PROGRESS) return { ok: false, cancelled: true, message: '' };
      if (e.code === statusCodes.PLAY_SERVICES_NOT_AVAILABLE) {
        return { ok: false, message: 'Google Play services is needed for this. Use an emailed code instead.' };
      }
      // TestFlight keeps no console, so the SDK's code is the only trace of
      // what went wrong on a tester's phone (T571).
      return {
        ok: false,
        message: `Google sign-in did not work (${String(e.code)}). Try again, or use an emailed code.`,
      };
    }
    return { ok: false, message: 'Google sign-in did not work. Try again, or use an emailed code.' };
  } finally {
    // The app keeps its own session. Leaving Google's signed in would skip the
    // account sheet next time, so a shared phone could not switch accounts.
    void GoogleSignin.signOut().catch(() => {});
  }

  if (!idToken) {
    googlePhoto = null;
    return { ok: false, message: 'Google sign-in did not work. Try again, or use an emailed code.' };
  }
  const result = await redeem(idToken);
  // A refused sign-in must not leave this photo for whoever signs in next.
  if (!result.ok) googlePhoto = null;
  return result;
}

/** The emulator stand-in: an unsigned token naming `email`. */
export async function signInWithGoogleStandIn(email: string): Promise<GoogleResult> {
  if (!STAND_IN) return { ok: false, message: 'Not available in this build.' };
  const address = email.trim().toLowerCase();
  const claims = JSON.stringify({
    sub: `stand-in-${address}`,
    email: address,
    email_verified: true,
    name: address.split('@')[0],
  });
  const b64url = btoa(claims)
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
  return redeem(`emulator-google.${b64url}`);
}

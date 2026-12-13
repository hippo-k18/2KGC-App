import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useState } from 'react';
import { Platform } from 'react-native';
import { signInWithCustomToken, type User } from 'firebase/auth';

import { SITE_ORIGIN } from '@/config/event';
import { activeConference, isDemoConference } from '@/lib/conference/conference';
import { clearSignedOutUserData } from '@/lib/auth/sign-out-cleanup';
import { getFirebaseAuth } from '@/lib/firebase/client';
import { post } from '@/lib/auth/otp';

/**
 * Sign in with Apple (T553), iPhone only.
 *
 * Tap the button, Apple's sheet appears, and the app gets an identity token
 * whose `nonce` is the SHA-256 of a random value made here. The token, the raw
 * value and Apple's one-time authorization code go to the website at
 * `/api/auth/apple`, which checks them against Apple's keys and our bundle id,
 * finds or makes the account and answers with a Firebase custom token. As for
 * Google, nothing about who the caller is is decided on the phone.
 *
 * Android has no Apple button: the emailed code and Google cover it.
 *
 * ── Hide My Email ──────────────────────────────────────────────────────────
 *
 * Apple may give a relay address that matches no ticket. The server says
 * `hasTicket: false`, and the app then offers "Have a ticket under another
 * email? Link it" (Home, once, and on My badge): a code to the ticket's
 * address, then `/api/auth/apple/link`, and the session switches to the
 * ticket holder's account.
 *
 * ── The name ───────────────────────────────────────────────────────────────
 *
 * Apple sends the name only the first time somebody signs in to this app. It
 * is kept on the phone until a sign-in succeeds, so a first attempt that fails
 * on the network does not lose it for good.
 */

type AppleModule = typeof import('expo-apple-authentication');
type CryptoModule = typeof import('expo-crypto');
let loaded: { apple: AppleModule; crypto: CryptoModule } | null | undefined;

function modules(): { apple: AppleModule; crypto: CryptoModule } | null {
  if (loaded !== undefined) return loaded;
  try {
    // Native modules: required lazily so Expo Go and the web build still open.
    /* eslint-disable @typescript-eslint/no-require-imports */
    loaded = {
      apple: require('expo-apple-authentication') as AppleModule,
      crypto: require('expo-crypto') as CryptoModule,
    };
    /* eslint-enable @typescript-eslint/no-require-imports */
  } catch {
    loaded = null;
  }
  return loaded;
}

/** Whether to show the button: iOS, with the module and Apple's support present. */
export async function appleSignInAvailable(): Promise<boolean> {
  if (Platform.OS !== 'ios') return false;
  const mod = modules();
  if (!mod) return false;
  try {
    return await mod.apple.isAvailableAsync();
  } catch {
    return false;
  }
}

export type AppleResult =
  | { ok: true; hasTicket: boolean }
  | { ok: false; cancelled?: true; message: string };

const NOT_REACHED = 'Could not reach the sign-in service. You are not signed in.';
const DID_NOT_WORK = 'Sign in with Apple did not work. Try again, or use an emailed code.';
const nameKey = (appleUser: string) => `kgc.appleName.${appleUser}`;
const offerKey = (uid: string) => `kgc.ticketLinkOffer.${uid}`;

function hex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export async function signInWithApple(): Promise<AppleResult> {
  const mod = modules();
  if (!mod || Platform.OS !== 'ios') return { ok: false, message: 'Sign in with Apple is not available here.' };
  const { apple, crypto } = mod;

  const rawNonce = hex(crypto.getRandomBytes(32));
  const hashedNonce = await crypto.digestStringAsync(crypto.CryptoDigestAlgorithm.SHA256, rawNonce, {
    encoding: crypto.CryptoEncoding.HEX,
  });

  let credential: Awaited<ReturnType<AppleModule['signInAsync']>>;
  try {
    credential = await apple.signInAsync({
      requestedScopes: [apple.AppleAuthenticationScope.FULL_NAME, apple.AppleAuthenticationScope.EMAIL],
      nonce: hashedNonce,
    });
  } catch (e) {
    if ((e as { code?: string }).code === 'ERR_REQUEST_CANCELED') return { ok: false, cancelled: true, message: '' };
    return { ok: false, message: DID_NOT_WORK };
  }
  if (!credential.identityToken) return { ok: false, message: DID_NOT_WORK };

  const given = [credential.fullName?.givenName, credential.fullName?.middleName, credential.fullName?.familyName]
    .filter((p): p is string => Boolean(p && p.trim()))
    .join(' ');
  if (given) await AsyncStorage.setItem(nameKey(credential.user), given).catch(() => {});
  const fullName = given || (await AsyncStorage.getItem(nameKey(credential.user)).catch(() => null)) || '';

  const res = await post<{ token?: string; hasTicket?: boolean }>(`${activeConference().authPath}/apple`, {
    identityToken: credential.identityToken,
    nonce: rawNonce,
    ...(credential.authorizationCode ? { authorizationCode: credential.authorizationCode } : {}),
    ...(fullName ? { fullName } : {}),
  });
  if (!res.ok) {
    switch (res.tag) {
      case 'email-unverified':
        return { ok: false, message: 'Apple did not share a verified email address. Use an emailed code instead.' };
      case 'resource-exhausted':
        return { ok: false, message: 'Too many attempts. Try again in a few minutes.' };
      case 'use-code':
        return { ok: false, message: 'This account signs in with an emailed code. Use Email me a code instead.' };
      case 'invalid-token':
        return { ok: false, message: DID_NOT_WORK };
      default:
        return { ok: false, message: NOT_REACHED };
    }
  }
  if (!res.data?.token) return { ok: false, message: NOT_REACHED };

  const session = await signInWithCustomToken(getFirebaseAuth(), res.data.token);
  await AsyncStorage.removeItem(nameKey(credential.user)).catch(() => {});
  const hasTicket = res.data.hasTicket !== false;
  if (!hasTicket && !isDemoConference()) {
    await AsyncStorage.setItem(offerKey(session.user.uid), '1').catch(() => {});
  }
  return { ok: true, hasTicket };
}

/** Whether this session came from Sign in with Apple (the server marks the token). */
export async function isAppleSession(user: User | null): Promise<boolean> {
  if (!user) return false;
  try {
    return (await user.getIdTokenResult()).claims.apple === true;
  } catch {
    return false;
  }
}

/**
 * Whether "Link a ticket" applies to this session: signed in with Apple, in
 * KGC 2027 (everyone in the Demo Conference holds a Demo pass).
 */
export function useCanLinkTicket(user: User | null): boolean {
  // Keyed by the user it was worked out for, so a change of user reads false
  // until its own answer arrives, with no reset inside the effect.
  const [answer, setAnswer] = useState<{ user: User; can: boolean } | null>(null);
  useEffect(() => {
    let live = true;
    if (user && !isDemoConference()) void isAppleSession(user).then((can) => live && setAnswer({ user, can }));
    return () => {
      live = false;
    };
  }, [user]);
  return Boolean(user && answer?.user === user && answer.can);
}

/** The one-time "Link a ticket" offer after an Apple sign-in with no ticket. */
export async function ticketLinkOfferPending(uid: string): Promise<boolean> {
  return (await AsyncStorage.getItem(offerKey(uid)).catch(() => null)) === '1';
}

export async function dismissTicketLinkOffer(uid: string): Promise<void> {
  await AsyncStorage.removeItem(offerKey(uid)).catch(() => {});
}

export type LinkResult = { ok: true; hasTicket: boolean } | { ok: false; message: string };

/**
 * Prove the ticket's address with the code just mailed to it, move this Apple
 * ID to the account for that address, and switch the session to it.
 */
export async function linkTicket(user: User, email: string, code: string): Promise<LinkResult> {
  let res: Response;
  try {
    const idToken = await user.getIdToken();
    res = await fetch(`${SITE_ORIGIN}/api/auth/apple/link`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${idToken}` },
      body: JSON.stringify({ email: email.trim().toLowerCase(), code }),
    });
  } catch {
    return { ok: false, message: 'Could not reach the server. Nothing was linked.' };
  }
  const body = (await res.json().catch(() => ({}))) as { token?: unknown; hasTicket?: unknown; message?: unknown };
  if (!res.ok || typeof body.token !== 'string') {
    return {
      ok: false,
      message: typeof body.message === 'string' ? body.message : 'Could not link the ticket. Try again.',
    };
  }
  const oldUid = user.uid;
  // The same hand-over as a sign-out: nothing cached for the relay account
  // (stamps, a "no ticket" badge) may carry over to the ticket holder's.
  await clearSignedOutUserData();
  await signInWithCustomToken(getFirebaseAuth(), body.token);
  await dismissTicketLinkOffer(oldUid);
  return { ok: true, hasTicket: body.hasTicket === true };
}

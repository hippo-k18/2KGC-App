import {
  EVENT_ID,
  isDeviceId,
  isPushToken,
  safeHref,
  type ApnsEnv,
  type PushPlatform,
  type PushService,
} from '@kgc/shared';

/**
 * Push on the phone (T562), the decisions only: no React, no Firebase, no
 * native module, so each is unit tested.
 */

/** AsyncStorage key of this install's id. Not per account: Sign out keeps it. */
export const DEVICE_ID_KEY = 'kgc.push.deviceId';
/** Set once the system permission prompt has been shown on this phone. */
export const ASKED_KEY = 'kgc.push.asked';

/** A fresh install id from 16 random bytes (any source), as 32 hex characters. */
export function deviceIdFrom(bytes: ArrayLike<number>): string {
  return Array.from(bytes, (b) => (b & 0xff).toString(16).padStart(2, '0')).join('');
}

export type PermissionState = 'granted' | 'denied' | 'undetermined';

/**
 * Whether to show the system prompt now. Only when iOS has never asked and
 * this phone has not either, so it appears once, after the first-run profile,
 * and never again on its own. Me › Notifications can still ask.
 */
export function shouldAsk(state: PermissionState, askedHere: boolean): boolean {
  return state === 'undetermined' && !askedHere;
}

/** What to write to `users/{uid}/pushTokens/{deviceId}`, or null if the token is not usable. */
export function tokenFields(input: {
  uid: string;
  deviceId: string;
  platform: string;
  token: unknown;
  dev: boolean;
  appVersion?: string;
}): {
  eventId: string;
  uid: string;
  deviceId: string;
  platform: PushPlatform;
  service: PushService;
  token: string;
  apnsEnv?: ApnsEnv;
  appVersion?: string;
} | null {
  if (!isDeviceId(input.deviceId)) return null;
  const platform: PushPlatform | null =
    input.platform === 'ios' ? 'ios' : input.platform === 'android' ? 'android' : null;
  if (!platform) return null;
  const service: PushService = platform === 'ios' ? 'apns' : 'fcm';
  const token = typeof input.token === 'string' ? input.token.toLowerCase() : input.token;
  const value = platform === 'ios' ? token : input.token;
  if (!isPushToken(service, value)) return null;
  return {
    eventId: EVENT_ID,
    uid: input.uid,
    deviceId: input.deviceId,
    platform,
    service,
    token: value as string,
    // A debug build is signed for the sandbox gateway; TestFlight and the
    // App Store for production. The server corrects a wrong guess.
    ...(platform === 'ios' ? { apnsEnv: input.dev ? ('sandbox' as const) : ('production' as const) } : {}),
    ...(input.appVersion ? { appVersion: input.appVersion.slice(0, 40) } : {}),
  };
}

/** Where a tapped notification goes: its `href`, if it is one of ours. */
export function hrefFromNotificationData(data: unknown): string | null {
  if (!data || typeof data !== 'object') return null;
  return safeHref((data as { href?: unknown }).href);
}

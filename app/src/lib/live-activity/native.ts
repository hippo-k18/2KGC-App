import { Platform } from 'react-native';
import { requireOptionalNativeModule } from 'expo';

import type { ActivityContent, Phase } from './timeline-core';

/**
 * The native side of the Live Activity (T528):
 * app/modules/kgc-live-activity/ios/KgcLiveActivityModule.swift.
 *
 * Optional on purpose. Android, web and store Expo Go have no such module, so
 * this is null there and every call below is a no-op, rather than the import
 * itself throwing and taking the app down with it.
 */
interface NativeModule {
  isSupported(): boolean;
  current(): { id: string; conference: string; startedAt?: number } | null;
  show(options: {
    conference: string;
    phase: Phase;
    fallback: Phase | null;
    staleAt: number;
    restart: boolean;
    allowStart: boolean;
  }): Promise<string | null>;
  end(finalPhase: Phase | null, immediate: boolean): Promise<void>;
  /** Phase 2 (T562). Absent in a build made before it. */
  pushToken?(): { activityId: string; token: string } | null;
  observePushTokens?(): void;
  addListener?(
    event: 'onPushToken',
    listener: (e: { activityId: string; token: string }) => void,
  ): { remove(): void };
}

const native: NativeModule | null =
  Platform.OS === 'ios' ? requireOptionalNativeModule<NativeModule>('KgcLiveActivity') : null;

/** Whether this phone can show the activity now (iOS 16.2+, and allowed in Settings). */
export function liveActivitiesSupported(): boolean {
  try {
    return native?.isSupported() ?? false;
  } catch {
    return false;
  }
}

/** Whether this build has the native module at all (false on Android, web and Expo Go). */
export const LIVE_ACTIVITY_MODULE = native !== null;

export function currentActivity(): { conference: string; startedAt: number | null } | null {
  try {
    const a = native?.current();
    return a ? { conference: a.conference, startedAt: a.startedAt ?? null } : null;
  } catch {
    return null;
  }
}

export async function showActivity(
  conference: string,
  content: ActivityContent,
  opts: { restart?: boolean; allowStart?: boolean } = {},
): Promise<boolean> {
  if (!native) return false;
  const id = await native.show({
    conference,
    phase: content.phase,
    fallback: content.fallback,
    staleAt: content.staleAt,
    restart: opts.restart ?? false,
    allowStart: opts.allowStart ?? true,
  });
  return id !== null;
}

export async function endActivity(finalPhase: Phase | null = null, immediate = true): Promise<void> {
  if (!native) return;
  await native.end(finalPhase, immediate);
}

/**
 * The running activity's ActivityKit push token (T562), for the server's
 * push-to-update. Null when none is running, or in a build without the
 * push entitlement (the activity then has no token and updates from the app).
 */
export function activityPushToken(): string | null {
  try {
    return native?.pushToken?.()?.token ?? null;
  } catch {
    return null;
  }
}

/** Calls back with each new token. Returns the unsubscribe. */
export function onActivityPushToken(cb: (token: string) => void): () => void {
  if (!native?.addListener) return () => {};
  try {
    native.observePushTokens?.();
    const sub = native.addListener('onPushToken', (e) => cb(e.token));
    return () => sub.remove();
  } catch {
    return () => {};
  }
}

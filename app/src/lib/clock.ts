import { useEffect, useState } from 'react';

/**
 * The app's idea of "now".
 *
 * `new Date()`, unless `EXPO_PUBLIC_FAKE_NOW` holds an ISO time, in which case
 * the clock starts there when the bundle loads and runs forward in real time.
 * That is for screenshots and rehearsals: it lets Home show a live conference
 * day months before the event, with countdowns that still tick.
 *
 * Set it on the command line only, never in `app/.env*` or `eas.json`: Expo
 * compiles `EXPO_PUBLIC_*` into the bundle, and a build carrying it would tell
 * every attendee the wrong time.
 *
 *   EXPO_PUBLIC_FAKE_NOW=2027-05-04T10:20:00-04:00 npx expo start -c
 *
 * Read with a literal `process.env.EXPO_PUBLIC_FAKE_NOW`, because Expo only
 * inlines the variable when it is spelled out in full.
 */
const FAKE_NOW = process.env.EXPO_PUBLIC_FAKE_NOW;
const LOADED_AT = Date.now();

/** A fake start time, advanced by how long the app has been running. */
export function fakeClock(iso: string | undefined, loadedAtMs: number, realNowMs: number): Date | null {
  if (!iso) return null;
  const start = Date.parse(iso);
  if (!Number.isFinite(start)) return null;
  return new Date(start + (realNowMs - loadedAtMs));
}

export function now(): Date {
  return fakeClock(FAKE_NOW, LOADED_AT, Date.now()) ?? new Date();
}

/** True when the clock is not the device's: used to keep a label honest. */
export const CLOCK_IS_FAKE = fakeClock(FAKE_NOW, LOADED_AT, LOADED_AT) !== null;

/**
 * `now()`, re-read every `intervalMs` (30 s by default). Countdowns are shown
 * in whole minutes, so a faster tick would only spend battery.
 */
export function useNow(intervalMs = 30_000): Date {
  const [value, setValue] = useState(now);
  useEffect(() => {
    const id = setInterval(() => setValue(now()), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs]);
  return value;
}

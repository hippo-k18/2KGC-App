import { interceptSystemPath } from '@/lib/live-activity/pending-link';

/**
 * Every link the system hands the app passes through here (expo-router).
 *
 * Only the Live Activity's `kgc://agenda/<id>` is touched: on a cold start or
 * while the sign-in, tutorial or picker is showing it is held and opened after
 * them (T529). Everything else is returned unchanged.
 */
export function redirectSystemPath({ path, initial }: { path: string; initial: boolean }): string | null {
  try {
    return interceptSystemPath({ path, initial });
  } catch {
    return path;
  }
}

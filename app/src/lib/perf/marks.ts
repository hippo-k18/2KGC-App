/**
 * Startup timing marks for local preview builds only (T539). Never set in
 * `.env*` or on EAS. With EXPO_PUBLIC_PERF_LOG set to a URL, each mark is
 * posted there once, with the device clock, so a harness on the Mac can time
 * cold start to first content and the picker to Home in a Release build,
 * where console output is not kept.
 */
const URL = process.env.EXPO_PUBLIC_PERF_LOG ?? '';
const seen = new Set<string>();

export function perfMark(name: string): void {
  if (!URL || seen.has(name)) return;
  seen.add(name);
  const body = JSON.stringify({ mark: name, t: Date.now() });
  void fetch(URL, { method: 'POST', body }).catch(() => undefined);
}

/** Lets a later mark of the same name post again (each pick of a conference). */
export function perfReset(name: string): void {
  seen.delete(name);
}

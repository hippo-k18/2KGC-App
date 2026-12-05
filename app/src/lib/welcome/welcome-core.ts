/**
 * The first-run welcome (T498): whether to show it, and its timeline.
 *
 * Shown once per account: the profile's `welcomedAt` says this account has
 * seen it (on any phone), and a per-account flag on this phone covers the
 * moment between dismissing it and that write landing, a write the rules
 * refuse (the shared demo login), and the time before the rules that allow
 * the field are published.
 */

export const welcomeStorageKey = (uid: string) => `kgc.welcome.seen.${uid}`;

/**
 * True to show it, false not to, undefined while either answer is still
 * loading (so it never flashes up and away again).
 */
export function welcomeNeeded(input: {
  profileLoaded: boolean;
  welcomedAt: unknown;
  /** The flag on this phone; undefined until read. */
  seenHere: boolean | undefined;
}): boolean | undefined {
  if (input.seenHere === true) return false;
  if (input.profileLoaded && input.welcomedAt != null) return false;
  if (!input.profileLoaded || input.seenHere === undefined) return undefined;
  return true;
}

/**
 * The animation, in milliseconds. About two seconds before the profile sheet
 * rises, and every beat can be skipped with a tap.
 */
export const WELCOME_TIMELINE = {
  /** The app icon springs in and the graph fades up behind it. */
  logoIn: 0,
  /** "Welcome to KGC" rises under it. */
  titleIn: 450,
  /** The event line follows. */
  subtitleIn: 750,
  /** The logo lifts and the sheet rises. */
  sheetAt: 2000,
  /** Under Reduce Motion: one fade in, a pause, then the sheet. */
  reducedSheetAt: 1400,
} as const;

/** When the sheet should appear, given Reduce Motion. */
export function sheetDelay(reduce: boolean): number {
  return reduce ? WELCOME_TIMELINE.reducedSheetAt : WELCOME_TIMELINE.sheetAt;
}

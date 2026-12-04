/**
 * The line at the foot of Me that tells a tester which build they are holding
 * (T480 round 4). Pure, so it is tested without a native module.
 *
 * `build` is the native binary's own number where the platform hands it over
 * (`CFBundleVersion` on iOS), else the number the build was configured with.
 * A missing piece is left out rather than printed as "undefined".
 */
export function versionLabel(version: string | null | undefined, build: string | number | null | undefined): string {
  const v = (version ?? '').trim();
  const b = build === null || build === undefined ? '' : String(build).trim();
  if (!v && !b) return '';
  if (!b) return `Version ${v}`;
  if (!v) return `Build ${b}`;
  return `Version ${v} (build ${b})`;
}

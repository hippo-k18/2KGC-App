/**
 * Passport Contest, the parts with no Firestore in them (T566, B5).
 *
 * The contest itself (who has stamped what, who finished, the draw) is in
 * `@kgc/shared/passport`, shared with the website route that writes stamps.
 * This file arranges it for the dashboard: which booths take part, the tiles,
 * the completion list and its CSV. `passport-contest.ts` does the reads and
 * writes around it.
 */

import {
  mergeSponsorList,
  passportEntrants,
  toCsv,
  type ExhibitorListingLike,
  type PassportEntrant,
  type SponsorLike,
  type StampSource,
} from '@kgc/shared';

/** A stand in the contest: every exhibitor on the one sponsor list, sponsor or not. */
export interface ContestBooth {
  /** Sponsor or exhibitor id. The stamp is a visit to a company, not to a square of carpet. */
  id: string;
  name: string;
  booth?: string;
  kind: 'sponsor' | 'exhibitor';
}

/**
 * Floor order: numbered booths first in number order (2 before 10), then the
 * rest by booth label, then those with no booth yet, by name. The order somebody walks the hall in,
 * and the order the app lists them.
 */
export function sortContestBooths<T extends { booth?: string; name: string }>(booths: readonly T[]): T[] {
  return [...booths].sort((a, b) => {
    const na = Number(a.booth);
    const nb = Number(b.booth);
    const ha = a.booth != null && a.booth !== '' && Number.isFinite(na);
    const hb = b.booth != null && b.booth !== '' && Number.isFinite(nb);
    if (ha && hb && na !== nb) return na - nb;
    if (ha !== hb) return ha ? -1 : 1;
    if (Boolean(a.booth) !== Boolean(b.booth)) return a.booth ? -1 : 1;
    return (a.booth ?? '').localeCompare(b.booth ?? '', undefined, { numeric: true }) || a.name.localeCompare(b.name);
  });
}

/**
 * The booths in the contest, the same list the app's passport counts
 * (`entryBooths` in the app): hidden and archived sponsors are out, a listing
 * that shares a sponsor's id is that sponsor's booth, not a second one.
 */
export function contestBooths(
  sponsors: readonly SponsorLike[],
  listings: readonly ExhibitorListingLike[],
): ContestBooth[] {
  return sortContestBooths(
    mergeSponsorList(sponsors, listings)
      .filter((e) => e.exhibitor)
      .map((e) => ({ id: e.id, name: e.name, booth: e.booth, kind: e.kind })),
  );
}

/** One live code per booth. Should two exist (a crash between create and delete), the newest wins. */
export function codesByBooth(
  codes: readonly { code: string; boothId: string; createdAt?: number }[],
): Map<string, string> {
  const best = new Map<string, { code: string; at: number }>();
  for (const c of codes) {
    const at = c.createdAt ?? 0;
    const have = best.get(c.boothId);
    if (!have || at > have.at || (at === have.at && c.code > have.code)) best.set(c.boothId, { code: c.code, at });
  }
  return new Map([...best].map(([id, v]) => [id, v.code]));
}

export interface StampLite {
  uid: string;
  boothId: string;
  source: StampSource;
  day?: string;
  /** Epoch ms. */
  at?: number;
}

export interface ContestTotals {
  booths: number;
  boothsWithCode: number;
  /** People with at least one stamp at a listed booth, scanned or carried over. */
  entrants: number;
  finishers: number;
  /** Scanned stamps at listed booths. Each is one person at one booth. */
  scanned: number;
  /** Carried over from a phone and not scanned since. Never counted for the draw. */
  carried: number;
}

export function contestTotals(
  booths: readonly ContestBooth[],
  codes: ReadonlyMap<string, string>,
  entrants: readonly PassportEntrant[],
): ContestTotals {
  return {
    booths: booths.length,
    boothsWithCode: booths.filter((b) => codes.has(b.id)).length,
    entrants: entrants.length,
    finishers: entrants.filter((e) => e.finished).length,
    scanned: entrants.reduce((n, e) => n + e.stamped, 0),
    carried: entrants.reduce((n, e) => n + e.device, 0),
  };
}

/** Everyone with a stamp, against the booths listed now. */
export function contestEntrants(stamps: readonly StampLite[], booths: readonly ContestBooth[]): PassportEntrant[] {
  return passportEntrants(stamps, new Set(booths.map((b) => b.id)));
}

export interface CompletionRow {
  uid: string;
  name: string;
  email: string;
  stamped: number;
  of: number;
  finished: boolean;
  carried: number;
  /** Epoch ms of the last scan. */
  lastAt?: number;
}

/** "Wed 5 May, 14:03" in the event's zone, or a dash. */
export function scanTime(at: number | undefined, timeZone: string): string {
  if (at == null) return '–';
  return new Intl.DateTimeFormat('en-US', {
    timeZone,
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(new Date(at));
}

export function completionCsv(rows: readonly CompletionRow[], timeZone: string): string {
  return toCsv([...rows], [
    { header: 'Name', value: (r) => r.name },
    { header: 'Email', value: (r) => r.email },
    { header: 'Booths scanned', value: (r) => r.stamped },
    { header: 'Booths in contest', value: (r) => r.of },
    { header: 'Finished', value: (r) => (r.finished ? 'Yes' : 'No') },
    { header: 'Carried over from phone', value: (r) => r.carried },
    { header: 'Last scan', value: (r) => (r.lastAt != null ? scanTime(r.lastAt, timeZone) : '') },
  ]);
}

/** The draw form's number, whole and at least 1. Null for nonsense. */
export function parseWinnerCount(raw: unknown): number | null {
  const s = typeof raw === 'string' ? raw.trim() : '';
  if (!/^\d{1,3}$/.test(s)) return null;
  const n = Number(s);
  return n >= 1 ? n : null;
}


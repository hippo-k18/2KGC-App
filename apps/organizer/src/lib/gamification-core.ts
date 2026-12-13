import {
  ENGAGEMENT_ACTIONS,
  ENGAGEMENT_MAX_CAP,
  ENGAGEMENT_MAX_POINTS,
  ENGAGEMENT_PRIZES_MAX,
  type EngagementAction,
  type EngagementScoreDoc,
  type GamificationSettings,
} from '@kgc/shared';
import { toCsv } from './csv';

/**
 * Engagement › Gamification (T555), the pure half: the settings form read
 * back into `GamificationSettings`, and the score documents turned into the
 * organizer's full leaderboard and its CSV. `gamification.ts` reads and
 * writes; `gamification-core.test.ts` pins this file.
 */

/** What the organizer types to reset every score. */
export const RESET_PHRASE = 'reset scores';

export interface FormLike {
  get(name: string): unknown;
}

export type ParsedGamification =
  | { ok: true; values: GamificationSettings }
  | { ok: false; error: string; fieldErrors: Record<string, string> };

/**
 * The form to settings. A point value or cap left empty, or equal to the
 * default, is not stored, so "missing means the default" holds and a later
 * change of default reaches events that never chose their own. `resetAtMs` is
 * not on the form and is carried over from `prev`. So is `startsAtMs`, which
 * is set to `nowMs` the first time the form switches gamification on: the
 * scoring window opens then (T564).
 */
export function parseGamificationForm(
  form: FormLike,
  prev: GamificationSettings,
  nowMs: number = Date.now(),
): ParsedGamification {
  const fieldErrors: Record<string, string> = {};
  const points: Partial<Record<EngagementAction, number>> = {};
  const caps: Partial<Record<EngagementAction, number>> = {};

  const num = (name: string, max: number): number | undefined | null => {
    const raw = String(form.get(name) ?? '').trim();
    if (!raw) return undefined;
    if (!/^\d+$/.test(raw)) return null;
    const n = Number(raw);
    return n <= max ? n : null;
  };

  for (const a of ENGAGEMENT_ACTIONS) {
    const p = num(`points.${a.key}`, ENGAGEMENT_MAX_POINTS);
    if (p === null) fieldErrors[`points.${a.key}`] = `Use a whole number from 0 to ${ENGAGEMENT_MAX_POINTS}.`;
    else if (p !== undefined && p !== a.points) points[a.key] = p;
    if (a.capKind === 'once') continue;
    const c = num(`caps.${a.key}`, ENGAGEMENT_MAX_CAP);
    if (c === null) fieldErrors[`caps.${a.key}`] = `Use a whole number from 0 to ${ENGAGEMENT_MAX_CAP}.`;
    else if (c !== undefined && c !== a.cap) caps[a.key] = c;
  }

  const prizes = String(form.get('prizes') ?? '').replace(/\r\n/g, '\n').trim();
  if (prizes.length > ENGAGEMENT_PRIZES_MAX) {
    fieldErrors.prizes = `Keep it under ${ENGAGEMENT_PRIZES_MAX} characters.`;
  }

  if (Object.keys(fieldErrors).length > 0) {
    return { ok: false, error: 'Some values need fixing. Nothing was saved.', fieldErrors };
  }

  const on = (name: string) => {
    const v = form.get(name);
    return v === 'on' || v === 'true';
  };
  return {
    ok: true,
    values: {
      enabled: on('enabled'),
      points,
      caps,
      prizes,
      excludeStaff: on('excludeStaff'),
      excludeSpeakers: on('excludeSpeakers'),
      resetAtMs: prev.resetAtMs,
      startsAtMs: prev.startsAtMs || (on('enabled') ? nowMs : 0),
    },
  };
}

export const UNLISTED_LABEL: Record<NonNullable<EngagementScoreDoc['unlistedReason']>, string> = {
  optedOut: 'Opted out of the leaderboard',
  hidden: 'Hidden from the attendee list',
  staff: 'Staff (excluded)',
  speaker: 'Speaker (excluded)',
};

export interface PersonInfo {
  name: string;
  email?: string;
  title?: string;
  company?: string;
}

export interface LeaderRow {
  uid: string;
  rank: number | null;
  points: number;
  name: string;
  email: string;
  title: string;
  company: string;
  listed: boolean;
  /** "On the leaderboard", or why not. */
  shown: string;
  breakdown: Partial<Record<EngagementAction, number>>;
}

/**
 * Every score as one list: ranked people by rank, then the rest (excluded
 * staff and speakers) by points. Names come from `users`; a score whose
 * person is gone shows the uid.
 */
export function leaderboardRows(
  scores: readonly (Pick<EngagementScoreDoc, 'points' | 'rank' | 'listed' | 'unlistedReason' | 'breakdown'> & {
    uid: string;
  })[],
  people: ReadonlyMap<string, PersonInfo>,
): LeaderRow[] {
  return scores
    .map((s) => {
      const p = people.get(s.uid);
      const breakdown: Partial<Record<EngagementAction, number>> = {};
      for (const a of ENGAGEMENT_ACTIONS) {
        const n = s.breakdown?.[a.key]?.counted;
        if (typeof n === 'number' && n > 0) breakdown[a.key] = n;
      }
      return {
        uid: s.uid,
        rank: typeof s.rank === 'number' ? s.rank : null,
        points: typeof s.points === 'number' ? s.points : 0,
        name: p?.name || s.uid,
        email: p?.email ?? '',
        title: p?.title ?? '',
        company: p?.company ?? '',
        listed: s.listed === true,
        shown:
          s.listed === true
            ? 'On the leaderboard'
            : s.unlistedReason
              ? UNLISTED_LABEL[s.unlistedReason]
              : 'Not ranked',
        breakdown,
      } satisfies LeaderRow;
    })
    .sort((a, b) => {
      if (a.rank !== null && b.rank !== null) return a.rank - b.rank || a.name.localeCompare(b.name);
      if (a.rank !== null) return -1;
      if (b.rank !== null) return 1;
      return b.points - a.points || a.name.localeCompare(b.name);
    });
}

export function leaderboardCsv(rows: readonly LeaderRow[]): string {
  return toCsv(
    [...rows],
    [
      { header: 'Rank', value: (r) => r.rank ?? '' },
      { header: 'Name', value: (r) => r.name },
      { header: 'Email', value: (r) => r.email },
      { header: 'Title', value: (r) => r.title },
      { header: 'Company', value: (r) => r.company },
      { header: 'Points', value: (r) => r.points },
      { header: 'On the public leaderboard', value: (r) => (r.listed ? 'Yes' : 'No') },
      { header: 'Why not', value: (r) => (r.listed ? '' : r.shown) },
      ...ENGAGEMENT_ACTIONS.map((a) => ({ header: a.label, value: (r: LeaderRow) => r.breakdown[a.key] ?? 0 })),
    ],
  );
}

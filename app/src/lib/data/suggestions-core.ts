import type { DirectoryDoc, WithId } from '@kgc/shared';

/**
 * "People you might want to meet": who to suggest, and the one line saying why.
 *
 * Pure, so the ranking is pinned by `suggestions-core.test.ts` rather than by
 * reading a hook. It holds no Firestore import and no React.
 *
 * ── What it may read ─────────────────────────────────────────────────────────
 *
 * Candidates are `directory` rows and nothing else. A hidden attendee has no
 * directory document, so they can never be suggested, and nothing here reads
 * another person's `users/{uid}`. A real person's saved sessions are unknown
 * (they are private to them) and are treated as unknown, not as empty; only the
 * sample attendees carry saved sessions, from the bundle.
 *
 * ── The weights, strongest first ─────────────────────────────────────────────
 *
 *   · a shared interest: 10 each. The attendee chose these words themselves.
 *   · a session both of you saved: 6 each. Real overlap, but only known for
 *     sample people.
 *   · a track you follow through your saves that they list as an interest, or
 *     also save into: 3 each.
 *   · a session tag you both saved into: 1 each, at most 3.
 *   · a title keyword in common ("engineer", "ontologist"): 2 each, at most 4.
 *   · the same company: minus 3. You already know your colleagues, and a list
 *     of the people you sat next to on the train is a list nobody opens twice.
 *     A penalty rather than an exclusion, so a colleague with five shared
 *     interests can still appear, just below a stranger with the same five.
 *
 * Anyone at zero or below is left out: a suggestion with no reason is noise.
 *
 * ── When there is nothing to go on ───────────────────────────────────────────
 *
 * Someone with no interests and no saved sessions gets the people whose
 * interests the most other attendees share, and the line says "Popular with
 * attendees" rather than inventing a reason that is about them.
 */

export type Candidate = WithId<DirectoryDoc>;

/** The parts of a session the ranking uses. */
export interface SessionFacts {
  id: string;
  trackNames: string[];
  tags: string[];
}

export interface Me {
  uid: string | null;
  interests: string[];
  title?: string;
  /** Session ids the signed-in attendee saved. */
  saved: ReadonlySet<string> | string[];
}

export interface Suggestion {
  person: Candidate;
  score: number;
  /** One short line: "3 shared interests: RAG, ontologies, Graph Analytics". */
  reason: string;
}

export const WEIGHTS = {
  interest: 10,
  session: 6,
  track: 3,
  tag: 1,
  tagCap: 3,
  keyword: 2,
  keywordCap: 4,
  sameCompany: -3,
} as const;

/** The line for a ranking that is about the crowd rather than about you. */
export const POPULAR_REASON = 'Popular with attendees';

/** How many interests to name in a reason before stopping. */
const NAMED_INTERESTS = 3;

/** Below this many real candidates the sample attendees top the pool up. */
export const MIN_REAL_CANDIDATES = 8;

/** Title words too general to mean two people do similar work. */
const STOP_WORDS = new Set([
  'and',
  'of',
  'the',
  'for',
  'at',
  'in',
  'a',
  'senior',
  'junior',
  'lead',
  'head',
  'chief',
  'staff',
  'principal',
  'vp',
  'director',
  'manager',
  'officer',
  'associate',
  'assistant',
]);

function norm(s: string): string {
  return s.trim().toLowerCase();
}

function titleWords(title: string | undefined): Set<string> {
  return new Set(
    (title ?? '')
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((w) => w.length > 2 && !STOP_WORDS.has(w)),
  );
}

/**
 * The candidate pool: real directory rows, topped up with the sample
 * attendees when there are too few real ones and the directory switch allows
 * samples at all.
 *
 * `realIsFixture` is true when `useDirectory` already fell back to the sample,
 * in which case the rows are the sample and nothing is added twice.
 */
export function candidatePool(
  rows: Candidate[] | null,
  realIsFixture: boolean,
  mode: 'auto' | 'real' | 'fixture',
  fixtures: Candidate[],
  exclude: (uid: string) => boolean,
  minReal = MIN_REAL_CANDIDATES,
): Candidate[] {
  const base = (rows ?? []).filter((p) => !exclude(p.uid));
  if (realIsFixture || mode === 'real' || base.length >= minReal) return base;
  const have = new Set(base.map((p) => p.uid));
  return [...base, ...fixtures.filter((p) => !have.has(p.uid) && !exclude(p.uid))];
}

/** Interests shared, in the candidate's own spelling and order. */
function sharedInterests(mine: Set<string>, theirs: string[]): string[] {
  return theirs.filter((i) => mine.has(norm(i)));
}

function countLabel(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

/**
 * Rank everyone in `pool` for `me`.
 *
 * `theirSaved` returns a candidate's saved session ids when they are known
 * (sample people) and `null` when they are not (everyone real).
 */
export function rankSuggestions(input: {
  me: Me;
  pool: Candidate[];
  sessions: SessionFacts[];
  theirSaved: (uid: string) => string[] | null;
  /** Your company, for the colleague penalty. */
  myCompany?: string;
  blocked?: ReadonlySet<string>;
  limit?: number;
}): Suggestion[] {
  const { me, pool, sessions, theirSaved, myCompany, blocked, limit } = input;
  const byId = new Map(sessions.map((s) => [s.id, s]));
  const mySaved = new Set(me.saved);
  const myInterests = new Set(me.interests.map(norm));

  const myTracks = new Map<string, string>();
  const myTags = new Set<string>();
  for (const id of mySaved) {
    const s = byId.get(id);
    if (!s) continue;
    for (const t of s.trackNames) myTracks.set(norm(t), t);
    for (const t of s.tags) myTags.add(norm(t));
  }
  const myWords = titleWords(me.title);
  const company = norm(myCompany ?? '');

  const eligible = pool.filter(
    (p) => p.uid !== me.uid && !(blocked?.has(p.uid) ?? false),
  );

  if (myInterests.size === 0 && mySaved.size === 0) {
    return popular(eligible, limit);
  }

  const out: Suggestion[] = [];
  for (const p of eligible) {
    const interests = sharedInterests(myInterests, p.interests ?? []);
    const saved = theirSaved(p.uid);
    const bothSaved = saved ? saved.filter((id) => mySaved.has(id)) : [];

    // Tracks they follow: their interests, plus the tracks of what they saved.
    const theirTracks = new Set((p.interests ?? []).map(norm));
    const theirTags = new Set<string>();
    for (const id of saved ?? []) {
      const s = byId.get(id);
      if (!s) continue;
      for (const t of s.trackNames) theirTracks.add(norm(t));
      for (const t of s.tags) theirTags.add(norm(t));
    }
    const sharedInterestKeys = new Set(interests.map(norm));
    const tracks = [...myTracks.entries()]
      .filter(([key]) => theirTracks.has(key) && !sharedInterestKeys.has(key))
      .map(([, name]) => name);
    const tags = [...myTags].filter((t) => theirTags.has(t)).length;
    const words = [...titleWords(p.title)].filter((w) => myWords.has(w)).length;

    let score =
      interests.length * WEIGHTS.interest +
      bothSaved.length * WEIGHTS.session +
      tracks.length * WEIGHTS.track +
      Math.min(tags * WEIGHTS.tag, WEIGHTS.tagCap) +
      Math.min(words * WEIGHTS.keyword, WEIGHTS.keywordCap);
    if (company && norm(p.company ?? '') === company) score += WEIGHTS.sameCompany;
    if (score <= 0) continue;

    out.push({ person: p, score, reason: reasonLine(interests, bothSaved.length, tracks, words > 0) });
  }

  out.sort(compare);
  return limit === undefined ? out : out.slice(0, limit);
}

/**
 * The line under a suggestion. The strongest single fact, said once.
 */
export function reasonLine(
  interests: string[],
  bothSaved: number,
  tracks: string[],
  similarRole: boolean,
): string {
  if (interests.length >= 2) {
    const named = interests.slice(0, NAMED_INTERESTS).join(', ');
    return `${countLabel(interests.length, 'shared interest', 'shared interests')}: ${named}`;
  }
  if (bothSaved >= 2) return `Both saved ${bothSaved} sessions`;
  if (interests.length === 1) {
    return bothSaved === 1
      ? `Also into ${interests[0]}, and saved a session you saved`
      : `Also into ${interests[0]}`;
  }
  if (bothSaved === 1) return 'Saved a session you saved';
  if (tracks.length) return `Also in ${tracks[0]}`;
  if (similarRole) return 'Similar role';
  return 'Similar sessions';
}

function popular(eligible: Candidate[], limit?: number): Suggestion[] {
  const counts = new Map<string, number>();
  for (const p of eligible) {
    for (const i of new Set((p.interests ?? []).map(norm))) counts.set(i, (counts.get(i) ?? 0) + 1);
  }
  const out = eligible.map((p) => {
    let score = 0;
    for (const i of new Set((p.interests ?? []).map(norm))) score += (counts.get(i) ?? 1) - 1;
    return { person: p, score, reason: POPULAR_REASON };
  });
  out.sort(compare);
  return limit === undefined ? out : out.slice(0, limit);
}

/** Highest score first; ties by name, then uid, so the order never shuffles. */
function compare(a: Suggestion, b: Suggestion): number {
  return (
    b.score - a.score ||
    a.person.name.localeCompare(b.person.name) ||
    (a.person.uid < b.person.uid ? -1 : a.person.uid > b.person.uid ? 1 : 0)
  );
}

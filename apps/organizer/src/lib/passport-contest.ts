import 'server-only';

import { randomBytes, randomInt } from 'node:crypto';
import { FieldValue, type Firestore } from 'firebase-admin/firestore';
import {
  COLLECTIONS,
  EVENT_ID,
  boothCodeFromBytes,
  drawWinners,
  type BoothCodeDoc,
  type ExhibitorListingLike,
  type PassportDrawDoc,
  type PassportEntrant,
  type SponsorLike,
} from '@kgc/shared';
import { db } from './firestore';
import {
  codesByBooth,
  contestBooths,
  contestEntrants,
  contestTotals,
  type CompletionRow,
  type ContestBooth,
  type ContestTotals,
  type StampLite,
} from './passport-contest-core';

/**
 * Content › Exhibitor Center › Passport Contest, on Firestore (T566, B5).
 *
 * `boothCodes/{code}` is the printed card: the code is the document id, so a
 * scan is one `get` on the website and two booths can never share a code
 * (the second `create()` fails). One live code per booth; "New code" makes a
 * fresh one and deletes the old, which stops a photographed card from
 * stamping anyone afterwards.
 *
 * `passportStamps` are written only by the website. This file reads them and
 * writes `passportDraws`, the record of each prize draw.
 */

function millis(v: unknown): number | undefined {
  if (v && typeof (v as { toMillis?: unknown }).toMillis === 'function') {
    return (v as { toMillis(): number }).toMillis();
  }
  if (v instanceof Date) return v.getTime();
  return undefined;
}

/** The booths in the contest, from the one sponsor list. */
export async function loadContestBooths(store: Firestore = db()): Promise<ContestBooth[]> {
  const [sponsors, listings] = await Promise.all([
    store.collection(COLLECTIONS.sponsors).where('eventId', '==', EVENT_ID).get(),
    store.collection(COLLECTIONS.exhibitorListings).where('eventId', '==', EVENT_ID).get(),
  ]);
  return contestBooths(
    sponsors.docs.map((d) => ({ ...(d.data() as Omit<SponsorLike, 'id'>), id: d.id })),
    listings.docs.map((d) => ({ ...(d.data() as Omit<ExhibitorListingLike, 'id'>), id: d.id })),
  );
}

/** Every live code, by booth id. */
export async function loadBoothCodes(store: Firestore = db()): Promise<Map<string, string>> {
  const snap = await store.collection(COLLECTIONS.boothCodes).get();
  return codesByBooth(
    snap.docs.map((d) => {
      const c = d.data() as Partial<BoothCodeDoc>;
      return { code: d.id, boothId: String(c.boothId ?? ''), createdAt: millis(c.createdAt) };
    }),
  );
}

export async function loadStamps(store: Firestore = db()): Promise<StampLite[]> {
  const snap = await store.collection(COLLECTIONS.passportStamps).where('eventId', '==', EVENT_ID).get();
  return snap.docs.flatMap((d) => {
    const s = d.data();
    if (typeof s.uid !== 'string' || typeof s.boothId !== 'string') return [];
    return [
      {
        uid: s.uid,
        boothId: s.boothId,
        source: s.source === 'scan' ? ('scan' as const) : ('device' as const),
        day: typeof s.day === 'string' ? s.day : undefined,
        at: millis(s.createdAt),
      },
    ];
  });
}

/** Name and email for each uid: the profile first, then the directory entry. */
export async function peopleFor(
  uids: readonly string[],
  store: Firestore = db(),
): Promise<Map<string, { name: string; email: string }>> {
  const out = new Map<string, { name: string; email: string }>();
  if (uids.length === 0) return out;
  const users = await store.getAll(...uids.map((u) => store.collection(COLLECTIONS.users).doc(u)));
  const missing: string[] = [];
  for (const d of users) {
    const u = d.data() as { name?: string; email?: string } | undefined;
    if (u && (u.name || u.email)) out.set(d.id, { name: u.name?.trim() ?? '', email: u.email ?? '' });
    else missing.push(d.id);
  }
  if (missing.length > 0) {
    const dir = await store.getAll(...missing.map((u) => store.collection(COLLECTIONS.directory).doc(u)));
    for (const d of dir) {
      const e = d.data() as { name?: string } | undefined;
      out.set(d.id, { name: e?.name?.trim() ?? '', email: '' });
    }
  }
  return out;
}

export interface PastDraw {
  id: string;
  at?: number;
  by: string;
  finishers: number;
  winners: PassportDrawDoc['winners'];
}

export async function loadDraws(store: Firestore = db()): Promise<PastDraw[]> {
  const snap = await store.collection(COLLECTIONS.passportDraws).where('eventId', '==', EVENT_ID).get();
  return snap.docs
    .map((d) => {
      const x = d.data() as Partial<PassportDrawDoc>;
      return {
        id: d.id,
        at: millis(x.at),
        by: String(x.by ?? ''),
        finishers: Number(x.finishers ?? 0),
        winners: Array.isArray(x.winners) ? x.winners : [],
      };
    })
    .sort((a, b) => (b.at ?? 0) - (a.at ?? 0));
}

export interface ContestView {
  booths: (ContestBooth & { code?: string; visitors: number })[];
  totals: ContestTotals;
  completion: CompletionRow[];
  draws: PastDraw[];
}

/** Everything the page shows, in one go. */
export async function loadContest(store: Firestore = db()): Promise<ContestView> {
  const [booths, codes, stamps, draws] = await Promise.all([
    loadContestBooths(store),
    loadBoothCodes(store),
    loadStamps(store),
    loadDraws(store),
  ]);
  const entrants = contestEntrants(stamps, booths);
  const visitors = new Map<string, Set<string>>();
  for (const s of stamps) {
    if (s.source !== 'scan') continue;
    let v = visitors.get(s.boothId);
    if (!v) visitors.set(s.boothId, (v = new Set()));
    v.add(s.uid);
  }
  const people = await peopleFor(entrants.map((e) => e.uid), store);
  return {
    booths: booths.map((b) => ({ ...b, code: codes.get(b.id), visitors: visitors.get(b.id)?.size ?? 0 })),
    totals: contestTotals(booths, codes, entrants),
    completion: entrants.map((e) => completionRow(e, booths.length, people.get(e.uid))),
    draws,
  };
}

function completionRow(e: PassportEntrant, of: number, p?: { name: string; email: string }): CompletionRow {
  return {
    uid: e.uid,
    name: p?.name ?? '',
    email: p?.email ?? '',
    stamped: e.stamped,
    of,
    finished: e.finished,
    carried: e.device,
    ...(e.lastAt != null ? { lastAt: e.lastAt } : {}),
  };
}

const CREATE_TRIES = 6;

/**
 * A new code for one booth: create first (so the booth is never left without
 * one), then delete every other code the booth had. `create()` fails on an
 * existing id, which is the collision check; at 31^8 it practically never
 * retries.
 */
export async function issueBoothCode(
  booth: Pick<ContestBooth, 'id' | 'name' | 'kind'>,
  store: Firestore = db(),
  bytes: (n: number) => ArrayLike<number> = randomBytes,
): Promise<{ code: string; retired: string[] }> {
  let code = '';
  for (let i = 0; ; i++) {
    code = boothCodeFromBytes(bytes(8));
    try {
      const doc: BoothCodeDoc = {
        boothId: booth.id,
        boothName: booth.name,
        kind: booth.kind,
        createdAt: FieldValue.serverTimestamp(),
      };
      await store.collection(COLLECTIONS.boothCodes).doc(code).create(doc);
      break;
    } catch (err) {
      const already = (err as { code?: unknown })?.code === 6 || /already exists/i.test(String(err));
      if (!already || i + 1 >= CREATE_TRIES) throw err;
    }
  }
  const old = await store.collection(COLLECTIONS.boothCodes).where('boothId', '==', booth.id).get();
  const retired = old.docs.map((d) => d.id).filter((id) => id !== code);
  if (retired.length > 0) {
    const batch = store.batch();
    for (const id of retired) batch.delete(store.collection(COLLECTIONS.boothCodes).doc(id));
    await batch.commit();
  }
  return { code, retired };
}

/** A code for every booth that has none. Returns how many were made. */
export async function issueMissingCodes(store: Firestore = db()): Promise<number> {
  const [booths, codes] = await Promise.all([loadContestBooths(store), loadBoothCodes(store)]);
  let made = 0;
  for (const b of booths) {
    if (codes.has(b.id)) continue;
    await issueBoothCode(b, store);
    made += 1;
  }
  return made;
}

/**
 * Draw `n` winners among the finishers (scanned stamps only) and record it.
 * Returns null when nobody has finished, and records nothing.
 */
export async function runPassportDraw(
  n: number,
  by: string,
  store: Firestore = db(),
  pick: (max: number) => number = (max) => randomInt(max),
): Promise<{ id: string; draw: PassportDrawDoc } | null> {
  const [booths, stamps] = await Promise.all([loadContestBooths(store), loadStamps(store)]);
  const finishers = contestEntrants(stamps, booths).filter((e) => e.finished);
  if (finishers.length === 0) return null;
  const chosen = drawWinners(finishers, n, pick);
  const people = await peopleFor(chosen.map((w) => w.uid), store);
  const draw: PassportDrawDoc = {
    eventId: EVENT_ID,
    at: new Date(),
    by,
    finishers: finishers.length,
    winners: chosen.map((w) => {
      const p = people.get(w.uid);
      return { uid: w.uid, name: p?.name || 'Name not on file', ...(p?.email ? { email: p.email } : {}) };
    }),
  };
  const ref = await store.collection(COLLECTIONS.passportDraws).add(draw);
  return { id: ref.id, draw };
}

import 'server-only';

import {
  COLLECTIONS,
  ENGAGEMENT_BOARD_DOC,
  EVENT_ID,
  parseGamification,
  type EngagementBoardDoc,
  type EngagementScoreDoc,
  type GamificationSettings,
  type UserDoc,
} from '@kgc/shared';
import { GAMIFICATION_SETTINGS_KEY, recomputeEngagement } from '@kgc/scripts/src/lib/engagement';
import { appendAudit } from './audit';
import { db } from './firestore';
import { leaderboardRows, type LeaderRow, type PersonInfo } from './gamification-core';

/**
 * Engagement › Gamification (T555): the settings document, the leaderboard
 * and the recompute. Scores are never written here; `recomputeEngagement()`
 * in `@kgc/scripts` works them out from what people did, on the droplet timer
 * (`/api/cron/engagement`) and when an organizer presses Recompute now.
 *
 * `settings/gamification` is `{ eventId, key, values, updatedBy, updatedAt }`,
 * the shape `saveSettings()` writes for the other settings documents.
 * `values` is written whole, without merge, so a point value taken back to
 * the default really disappears (AGENTS.md gotcha 9 on nested maps).
 */

function settingsRef() {
  return db().collection(COLLECTIONS.settings).doc(GAMIFICATION_SETTINGS_KEY);
}

export async function readGamification(): Promise<{
  values: GamificationSettings;
  updatedBy?: string;
  updatedAt?: string;
}> {
  const snap = await settingsRef().get();
  const data = snap.data() ?? {};
  let updatedAt: string | undefined;
  try {
    updatedAt = data.updatedAt?.toDate().toISOString();
  } catch {
    updatedAt = undefined;
  }
  return { values: parseGamification(data.values), updatedBy: data.updatedBy, updatedAt };
}

/** Writes the settings and audits what changed. */
export async function saveGamification(
  values: GamificationSettings,
  actor: string,
  action: 'gamification.save' | 'gamification.reset' = 'gamification.save',
): Promise<void> {
  const ref = settingsRef();
  const snap = await ref.get();
  const before = parseGamification(snap.data()?.values);
  await ref.set({
    eventId: EVENT_ID,
    key: GAMIFICATION_SETTINGS_KEY,
    values,
    updatedBy: actor,
    updatedAt: new Date(),
    createdAt: snap.data()?.createdAt ?? new Date(),
  });
  const prev: Record<string, unknown> = {};
  const next: Record<string, unknown> = {};
  for (const k of Object.keys(values) as (keyof GamificationSettings)[]) {
    if (JSON.stringify(before[k]) === JSON.stringify(values[k])) continue;
    prev[k] = before[k];
    next[k] = values[k];
  }
  if (Object.keys(next).length > 0) {
    await appendAudit({
      actor,
      action,
      targetPath: ref.path,
      targetId: GAMIFICATION_SETTINGS_KEY,
      before: prev,
      after: next,
    });
  }
}

export async function runRecompute(actor: string | null) {
  const result = await recomputeEngagement(db());
  if (actor) {
    await appendAudit({
      actor,
      action: 'gamification.recompute',
      targetPath: `${COLLECTIONS.engagementBoard}/${ENGAGEMENT_BOARD_DOC}`,
      targetId: ENGAGEMENT_BOARD_DOC,
      before: {},
      after: { ...result },
    });
  }
  return result;
}

export type BoardView = Omit<EngagementBoardDoc, 'updatedAt'> & { updatedAt: string };

export async function readBoard(): Promise<BoardView | null> {
  const snap = await db().collection(COLLECTIONS.engagementBoard).doc(ENGAGEMENT_BOARD_DOC).get();
  if (!snap.exists) return null;
  const d = snap.data() as EngagementBoardDoc;
  let updatedAt = '';
  try {
    updatedAt = (d.updatedAt as { toDate(): Date }).toDate().toISOString();
  } catch {
    updatedAt = d.updatedAt instanceof Date ? d.updatedAt.toISOString() : '';
  }
  return {
    eventId: d.eventId,
    enabled: d.enabled === true,
    entries: Array.isArray(d.entries) ? d.entries : [],
    rankedCount: d.rankedCount ?? 0,
    prizes: d.prizes ?? '',
    updatedAt,
  };
}

async function people(): Promise<Map<string, PersonInfo>> {
  const snap = await db().collection(COLLECTIONS.users).where('eventId', '==', EVENT_ID).get();
  return new Map(
    snap.docs.map((d) => {
      const u = d.data() as UserDoc;
      return [d.id, { name: u.name || '', email: u.email, title: u.title, company: u.company }];
    }),
  );
}

/**
 * Every score, ranked or not. Ordered by points on a single field, which
 * needs no composite index; the event is checked in memory.
 */
export async function listLeaderboard(): Promise<LeaderRow[]> {
  const [snap, names] = await Promise.all([
    db().collection(COLLECTIONS.engagementScores).orderBy('points', 'desc').get(),
    people(),
  ]);
  const scores = snap.docs
    .map((d) => ({ ...(d.data() as EngagementScoreDoc), uid: d.id }))
    .filter((s) => !s.eventId || s.eventId === EVENT_ID);
  return leaderboardRows(scores, names);
}

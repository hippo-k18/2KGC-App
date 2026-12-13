import type { Firestore } from 'firebase-admin/firestore';

import {
  COLLECTIONS,
  SUBCOLLECTIONS,
  TIME_ZONE,
  activityContent,
  buildDayPlan,
  isPushToken,
  runDecision,
  sessionSponsor,
  type ApnsEnv,
  type DevicePushTokenDoc,
  type SessionDoc,
  type SessionLike,
  type SponsorDoc,
} from '@kgc/shared';

import { tickWindow, toMillis, type WindowCounterDoc } from '../rate-limit.js';
import { apnsConfigFromEnv, createApnsClient, type ApnsClient } from './apns.js';
import { sendPush, type PushOutcome } from './send.js';

/**
 * The room / time / cancellation push for a saved session (T562), ported from
 * `functions/src/triggers/on-session-agenda-change.ts`, which was never
 * deployed. The dashboard's session save calls `agendaChangePush` after it
 * writes the in-app notice.
 *
 * The trigger's two guards come with it, unchanged in meaning:
 *
 *  - **Coalescing.** A second change to the same session inside two minutes is
 *    dropped if it says nothing the first did not ("room moved", then "room
 *    moved again"), and sent if it adds a fact ("room moved", then "time
 *    moved").
 *  - **A circuit breaker.** More than 20 sessions pushed in ten minutes is a
 *    bulk edit, and the answer to a bulk edit is one announcement, not one
 *    push per attendee per session. Past it, nothing is pushed and the log
 *    says why. The window rolls, so it resets itself.
 *
 * Both live in `rateLimits` (server-only) under `agendaPush_*` ids, separate
 * from the trigger's `agendaNotice_*` so the two can never share a budget.
 */

export const COALESCE_WINDOW_MS = 2 * 60_000;
export const FANOUT_WINDOW_MS = 10 * 60_000;
export const FANOUT_MAX_SESSIONS = 20;
const BUDGET_ID = 'agendaPush_fanout';
const stateId = (sessionId: string) => `agendaPush_${sessionId}`;

interface StateDoc {
  kind: 'agenda-push';
  sessionId: string;
  changed: string[];
  cancelled: boolean;
  lastAt: Date | { toMillis(): number };
  expiresAt: Date;
}

export type AgendaDecision = 'send' | 'coalesced' | 'suppressed';

/** Pure: has this change already been said inside the window? */
export function alreadySaid(
  state: Pick<StateDoc, 'changed' | 'cancelled' | 'lastAt'> | undefined,
  changed: string[],
  cancelled: boolean,
  nowMs: number,
): boolean {
  if (!state || nowMs - toMillis(state.lastAt as Date) >= COALESCE_WINDOW_MS) return false;
  return changed.every((c) => state.changed.includes(c)) && (!cancelled || state.cancelled);
}

export async function decideAgendaPush(
  db: Firestore,
  sessionId: string,
  changed: string[],
  cancelled: boolean,
  now = new Date(),
): Promise<AgendaDecision> {
  const stateRef = db.collection(COLLECTIONS.rateLimits).doc(stateId(sessionId));
  const budgetRef = db.collection(COLLECTIONS.rateLimits).doc(BUDGET_ID);
  return db.runTransaction(async (tx) => {
    const [s, b] = await Promise.all([tx.get(stateRef), tx.get(budgetRef)]);
    const state = s.data() as StateDoc | undefined;
    if (alreadySaid(state, changed, cancelled, now.getTime())) return 'coalesced';

    const budget = b.data() as (WindowCounterDoc & { suppressed?: number }) | undefined;
    const next = tickWindow(budget, 'agenda-push', now, FANOUT_WINDOW_MS, FANOUT_MAX_SESSIONS);
    if (!next) {
      // Not FieldValue.increment: this module builds no sentinels.
      tx.set(budgetRef, { suppressed: (budget?.suppressed ?? 0) + 1 }, { merge: true });
      return 'suppressed';
    }
    const within = Boolean(state) && now.getTime() - toMillis(state!.lastAt as Date) < COALESCE_WINDOW_MS;
    tx.set(budgetRef, next, { merge: true });
    tx.set(stateRef, {
      kind: 'agenda-push',
      sessionId,
      changed: within ? [...new Set([...state!.changed, ...changed])] : changed,
      cancelled: cancelled || (within ? state!.cancelled : false),
      lastAt: now,
      expiresAt: new Date(now.getTime() + COALESCE_WINDOW_MS),
    } satisfies StateDoc);
    return 'send';
  });
}

function joinWithAnd(items: string[]): string {
  if (items.length <= 1) return items[0] ?? '';
  if (items.length === 2) return `${items[0]} and ${items[1]}`;
  return `${items.slice(0, -1).join(', ')}, and ${items[items.length - 1]}`;
}

/** The lock-screen line, in the same words as the in-app notice. */
export function agendaPushBody(input: { title: string; changed: string[]; cancelled: boolean; roomName?: string | null }): string {
  if (input.cancelled) return `${input.title} has been cancelled.`;
  if (input.changed.length === 1 && input.changed[0] === 'room' && input.roomName) {
    return `${input.title} is now in ${input.roomName}.`;
  }
  return `${input.title}: the ${joinWithAnd(input.changed)} changed.`;
}

export interface AgendaPushInput {
  eventId: string;
  sessionId: string;
  title: string;
  changed: string[];
  cancelled: boolean;
  roomName?: string | null;
  /** Everyone who saved it. The push half honours "Schedule changes". */
  saverUids: string[];
  env?: Record<string, string | undefined>;
  apns?: ApnsClient | null;
  now?: () => Date;
}

export interface AgendaPushOutcome {
  decision: AgendaDecision;
  push: PushOutcome | null;
  liveActivities: number;
  detail: string;
}

export async function agendaChangePush(db: Firestore, input: AgendaPushInput): Promise<AgendaPushOutcome> {
  const now = input.now ?? (() => new Date());
  if (input.saverUids.length === 0) {
    return { decision: 'send', push: null, liveActivities: 0, detail: '' };
  }
  let decision: AgendaDecision;
  try {
    decision = await decideAgendaPush(db, input.sessionId, input.changed, input.cancelled, now());
  } catch (e) {
    return { decision: 'send', push: null, liveActivities: 0, detail: `Push failed: ${(e as Error).message}` };
  }
  if (decision === 'coalesced') {
    return { decision, push: null, liveActivities: 0, detail: 'Push skipped: the same change went out in the last two minutes.' };
  }
  if (decision === 'suppressed') {
    console.error(
      `[push] agenda push SUPPRESSED for ${input.sessionId}: more than ${FANOUT_MAX_SESSIONS} sessions in ` +
        `${FANOUT_WINDOW_MS / 60_000} minutes. Post one announcement instead.`,
    );
    return {
      decision,
      push: null,
      liveActivities: 0,
      detail: `Push held back: more than ${FANOUT_MAX_SESSIONS} sessions changed in ten minutes. Post one announcement instead.`,
    };
  }

  const push = await sendPush(db, {
    eventId: input.eventId,
    kind: 'agenda-change',
    refId: input.sessionId,
    audience: { uids: input.saverUids },
    message: {
      category: 'schedule',
      title: input.cancelled ? 'Session cancelled' : 'Schedule change',
      body: agendaPushBody(input),
      href: `/agenda/${input.sessionId}`,
      group: 'agenda',
      collapseId: `agenda-${input.sessionId}`.slice(0, 64),
    },
    apns: input.apns,
    env: input.env,
    now: input.now,
  });

  let liveActivities = 0;
  try {
    liveActivities = await refreshLiveActivities(db, {
      eventId: input.eventId,
      uids: input.saverUids,
      env: input.env,
      apns: input.apns,
      nowMs: now().getTime(),
    });
  } catch (e) {
    console.warn('[push] live activity refresh failed:', (e as Error).message);
  }
  const la = liveActivities ? ` ${liveActivities} Live ${liveActivities === 1 ? 'Activity' : 'Activities'} updated.` : '';
  return { decision, push, liveActivities, detail: push.detail + la };
}

// ---------------------------------------------------------------------------
// Live Activities, phase 2 (T528): push-to-update
// ---------------------------------------------------------------------------

/**
 * The APNs body that replaces a running "Today at KGC" activity's state. The
 * content-state keys are the Swift `ContentState`'s (`phase`, `fallback`),
 * which decodes with the default Codable keys, so the names in `Phase` are the
 * names on the wire.
 */
export function liveActivityPayload(
  content: ReturnType<typeof activityContent>,
  nowSec: number,
): Record<string, unknown> {
  return {
    aps: {
      timestamp: nowSec,
      event: 'update',
      'content-state': { phase: content.phase, ...(content.fallback ? { fallback: content.fallback } : {}) },
      ...(content.staleAt ? { 'stale-date': content.staleAt } : {}),
    },
  };
}

/**
 * Rebuild the activity of each of these people who has one running, from the
 * programme as it is now and their own saved sessions, and push it. The same
 * `buildDayPlan` the phone runs, so the Lock Screen shows what the app would.
 * Returns how many were sent.
 */
export async function refreshLiveActivities(
  db: Firestore,
  input: { eventId: string; uids: string[]; env?: Record<string, string | undefined>; apns?: ApnsClient | null; nowMs: number },
): Promise<number> {
  let apns = input.apns;
  let own = false;
  let defaultEnv: ApnsEnv = 'production';
  if (apns === undefined) {
    const read = apnsConfigFromEnv(input.env ?? process.env);
    if (!read.config) return 0;
    apns = createApnsClient(read.config);
    own = true;
    defaultEnv = read.config.env;
  }
  if (!apns) return 0;

  try {
    const uids = [...new Set(input.uids)];
    const withTokens: { uid: string; token: string; env: ApnsEnv }[] = [];
    const tokenSnaps = await Promise.all(
      uids.map((u) => db.collection(COLLECTIONS.users).doc(u).collection(SUBCOLLECTIONS.pushTokens).get()),
    );
    tokenSnaps.forEach((s, i) => {
      for (const d of s.docs) {
        const t = d.data() as DevicePushTokenDoc;
        if (t.eventId === input.eventId && t.service === 'apns' && isPushToken('apns', t.liveActivityToken)) {
          withTokens.push({ uid: uids[i], token: t.liveActivityToken!, env: t.apnsEnv ?? defaultEnv });
        }
      }
    });
    if (withTokens.length === 0) return 0;

    const [sessionsSnap, sponsorsSnap] = await Promise.all([
      db.collection(COLLECTIONS.sessions).where('eventId', '==', input.eventId).get(),
      db.collection(COLLECTIONS.sponsors).where('eventId', '==', input.eventId).get(),
    ]);
    const sessions = sessionsSnap.docs
      .map((d) => ({ id: d.id, ...(d.data() as SessionDoc) }))
      .filter((s) => s.status === 'published');
    const sponsorsById = new Map(sponsorsSnap.docs.map((d) => [d.id, { id: d.id, ...(d.data() as SponsorDoc) }]));

    let sent = 0;
    for (const w of withTokens) {
      const saved = await db.collection(COLLECTIONS.users).doc(w.uid).collection(SUBCOLLECTIONS.savedSessions).get();
      const plan = buildDayPlan({
        sessions: sessions as unknown as readonly SessionLike[],
        savedIds: new Set(saved.docs.map((d) => (d.data() as { sessionId?: string }).sessionId ?? d.id)),
        nowMs: input.nowMs,
        timeZone: TIME_ZONE,
        sponsorName: (s) => sessionSponsor(s, sponsorsById)?.name ?? '',
        continueLive: true,
      });
      if (runDecision(plan, input.nowMs) !== 'show' || !plan) continue;
      const r = await apns.send({
        token: w.token,
        env: w.env,
        pushType: 'liveactivity',
        priority: 10,
        payload: liveActivityPayload(activityContent(plan, input.nowMs), Math.floor(input.nowMs / 1000)),
      });
      if (r.verdict === 'sent') sent += 1;
    }
    return sent;
  } finally {
    if (own) apns.close();
  }
}

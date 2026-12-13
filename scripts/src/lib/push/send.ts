import type { DocumentReference, Firestore } from 'firebase-admin/firestore';

import {
  COLLECTIONS,
  SUBCOLLECTIONS,
  apnsAlertPayload,
  fcmVerdict,
  isPushToken,
  wantsPush,
  type ApnsEnv,
  type DeliveryVerdict,
  type DevicePushTokenDoc,
  type NotificationPrefs,
  type PushCategory,
  type PushLogDoc,
  type PushMessage,
  type UserDoc,
} from '@kgc/shared';

import { apnsConfigFromEnv, createApnsClient, type ApnsClient } from './apns.js';

/**
 * Who gets a push, sending it, cleaning up after it, and writing it down
 * (T562). Shared by the dashboard and www, which each pass their own
 * Firestore: nothing here builds a Firestore sentinel (AGENTS.md gotcha 8),
 * timestamps are plain `Date`s and every write goes through a reference the
 * caller's store made.
 */

/** One device to send to. `ref` is its `users/{uid}/pushTokens/{deviceId}` document. */
export interface PushTarget {
  ref: DocumentReference;
  data: DevicePushTokenDoc<{ toMillis?: () => number } | Date | undefined>;
}

export interface Audience {
  targets: PushTarget[];
  /** People considered, before preferences. */
  users: number;
  /** People who switched this category off. */
  optedOut: number;
}

/**
 * FCM, for Android, behind `PUSH_FCM=1`. Passed in by the caller because the
 * caller owns the firebase-admin app; returns one error code (or undefined for
 * success) per token, in order.
 */
export type FcmSender = (tokens: string[], msg: PushMessage) => Promise<(string | undefined)[]>;

const GETALL_CHUNK = 100;

function millisOf(v: unknown): number {
  if (v instanceof Date) return v.getTime();
  if (v && typeof (v as { toMillis?: unknown }).toMillis === 'function') return (v as { toMillis(): number }).toMillis();
  return 0;
}

/**
 * One target per token: the same phone can only show up twice if two
 * accounts registered it, and then the newest registration is the person
 * holding it now.
 */
export function dedupeTargets(targets: PushTarget[]): PushTarget[] {
  const best = new Map<string, PushTarget>();
  for (const t of targets) {
    const prior = best.get(t.data.token);
    if (!prior || millisOf(t.data.updatedAt) > millisOf(prior.data.updatedAt)) best.set(t.data.token, t);
  }
  return [...best.values()];
}

function usable(t: PushTarget, eventId: string): boolean {
  const d = t.data;
  return d.eventId === eventId && (d.service === 'apns' || d.service === 'fcm') && isPushToken(d.service, d.token);
}

async function prefsFor(db: Firestore, uids: string[]): Promise<Map<string, NotificationPrefs | undefined>> {
  const out = new Map<string, NotificationPrefs | undefined>();
  for (let i = 0; i < uids.length; i += GETALL_CHUNK) {
    const refs = uids.slice(i, i + GETALL_CHUNK).map((u) => db.collection(COLLECTIONS.users).doc(u));
    const snaps = await db.getAll(...refs);
    snaps.forEach((s, j) => out.set(refs[j].id, (s.data() as UserDoc | undefined)?.notificationPrefs));
  }
  return out;
}

/** The devices of these people who want this category. */
export async function audienceForUsers(
  db: Firestore,
  uids: string[],
  category: PushCategory,
  eventId: string,
): Promise<Audience> {
  const unique = [...new Set(uids)];
  if (unique.length === 0) return { targets: [], users: 0, optedOut: 0 };
  const prefs = await prefsFor(db, unique);
  const wanting = unique.filter((u) => wantsPush(prefs.get(u), category));
  const snaps = await Promise.all(
    wanting.map((u) => db.collection(COLLECTIONS.users).doc(u).collection(SUBCOLLECTIONS.pushTokens).get()),
  );
  const targets = snaps
    .flatMap((s) => s.docs.map((d) => ({ ref: d.ref, data: d.data() as PushTarget['data'] })))
    .filter((t) => usable(t, eventId));
  return { targets: dedupeTargets(targets), users: unique.length, optedOut: unique.length - wanting.length };
}

/**
 * Every device at the event that wants this category. One collection-group
 * read with no filter, which needs no index; the event is checked in code.
 */
export async function audienceForEveryone(db: Firestore, category: PushCategory, eventId: string): Promise<Audience> {
  const snap = await db.collectionGroup(SUBCOLLECTIONS.pushTokens).get();
  const all = snap.docs
    .map((d) => ({ ref: d.ref, data: d.data() as PushTarget['data'] }))
    .filter((t) => usable(t, eventId));
  const uids = [...new Set(all.map((t) => t.data.uid ?? t.ref.parent.parent?.id ?? ''))].filter(Boolean);
  const prefs = await prefsFor(db, uids);
  const wanting = new Set(uids.filter((u) => wantsPush(prefs.get(u), category)));
  return {
    targets: dedupeTargets(all.filter((t) => wanting.has(t.data.uid))),
    users: uids.length,
    optedOut: uids.length - wanting.size,
  };
}

export interface DeliveryReport {
  devices: number;
  sent: number;
  failed: number;
  pruned: number;
  /** Android devices left alone because `PUSH_FCM` is off. */
  skipped: number;
}

const other = (env: ApnsEnv): ApnsEnv => (env === 'production' ? 'sandbox' : 'production');

/** At most this many requests in flight on the HTTP/2 connection. */
const CONCURRENCY = 50;

async function pool<T>(items: T[], n: number, fn: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  const workers = Array.from({ length: Math.min(n, items.length) }, async () => {
    while (next < items.length) await fn(items[next++]);
  });
  await Promise.all(workers);
}

/**
 * Send one message to these devices and tidy up:
 *  - a token Apple calls gone (410) is deleted;
 *  - `BadDeviceToken` is tried once on the other gateway, and on success the
 *    document's `apnsEnv` is corrected; refused by both, it is deleted;
 *  - a 429 or 5xx is retried once after a second.
 */
export async function deliver(
  targets: PushTarget[],
  msg: PushMessage,
  opts: { apns: ApnsClient | null; defaultEnv: ApnsEnv; fcm?: FcmSender | null; retryDelayMs?: number },
): Promise<DeliveryReport> {
  const report: DeliveryReport = { devices: targets.length, sent: 0, failed: 0, pruned: 0, skipped: 0 };
  const payload = apnsAlertPayload(msg);
  const apnsTargets = targets.filter((t) => t.data.service === 'apns');
  const fcmTargets = targets.filter((t) => t.data.service === 'fcm');

  const prune = async (t: PushTarget) => {
    report.pruned += 1;
    await t.ref.delete().catch(() => undefined);
  };

  if (opts.apns) {
    const apns = opts.apns;
    await pool(apnsTargets, CONCURRENCY, async (t) => {
      const env = t.data.apnsEnv ?? opts.defaultEnv;
      const once = (e: ApnsEnv) =>
        apns.send({ token: t.data.token, env: e, payload, pushType: 'alert', collapseId: msg.collapseId });
      let r = await once(env);
      if (r.verdict === 'retry') {
        await new Promise((res) => setTimeout(res, opts.retryDelayMs ?? 1000));
        r = await once(env);
      }
      let verdict: DeliveryVerdict = r.verdict;
      if (verdict === 'wrong-env') {
        const second = await once(other(env));
        if (second.verdict === 'sent') {
          verdict = 'sent';
          await t.ref.update({ apnsEnv: other(env) }).catch(() => undefined);
        } else {
          verdict = second.verdict === 'wrong-env' ? 'dead' : second.verdict;
        }
      }
      if (verdict === 'sent') report.sent += 1;
      else if (verdict === 'dead') await prune(t);
      else report.failed += 1;
    });
  } else {
    report.skipped += apnsTargets.length;
  }

  if (opts.fcm && fcmTargets.length > 0) {
    for (let i = 0; i < fcmTargets.length; i += 500) {
      const page = fcmTargets.slice(i, i + 500);
      let codes: (string | undefined)[];
      try {
        codes = await opts.fcm(page.map((t) => t.data.token), msg);
      } catch {
        report.failed += page.length;
        continue;
      }
      for (let j = 0; j < page.length; j++) {
        const v = fcmVerdict(codes[j]);
        if (v === 'sent') report.sent += 1;
        else if (v === 'dead') await prune(page[j]);
        else report.failed += 1;
      }
    }
  } else {
    report.skipped += fcmTargets.length;
  }
  return report;
}

export type PushKind = PushLogDoc['kind'];

export interface PushOutcome extends DeliveryReport {
  /** False when no APNs key is set: nothing left the server. */
  configured: boolean;
  users: number;
  optedOut: number;
  /** A send with this log id already happened, so this one did nothing. */
  duplicate?: boolean;
  logId: string | null;
  /** One plain line for an organizer or a log. */
  detail: string;
}

export interface SendOptions {
  eventId: string;
  kind: PushKind;
  refId: string;
  message: PushMessage;
  audience: { uids: string[] } | 'everyone';
  /**
   * Claim this `pushLog` id before sending. A second call with the same id
   * finds it taken and sends nothing, which is what makes a retried "message
   * sent" ping one notification.
   */
  logId?: string;
  /** Injected in tests; otherwise read from the environment. */
  apns?: ApnsClient | null;
  defaultEnv?: ApnsEnv;
  fcm?: FcmSender | null;
  env?: Record<string, string | undefined>;
  now?: () => Date;
}

function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

/**
 * The whole send: audience, delivery, pruning and the `pushLog` entry.
 * Never throws: a push is always a side effect of something that already
 * happened, and its failure is reported, not raised.
 */
export async function sendPush(db: Firestore, opts: SendOptions): Promise<PushOutcome> {
  const now = opts.now ?? (() => new Date());
  const env = opts.env ?? process.env;
  const logCol = db.collection(COLLECTIONS.pushLog);
  const logRef = opts.logId ? logCol.doc(opts.logId) : logCol.doc();
  const base = {
    eventId: opts.eventId,
    kind: opts.kind,
    refId: opts.refId,
    title: opts.message.title.slice(0, 200),
  };

  if (opts.logId) {
    try {
      await logRef.create({ ...base, detail: 'sending', createdAt: now() });
    } catch {
      return {
        configured: true, users: 0, optedOut: 0, devices: 0, sent: 0, failed: 0, pruned: 0, skipped: 0,
        duplicate: true, logId: logRef.id, detail: 'Already sent.',
      };
    }
  }

  let apns = opts.apns;
  let ownClient = false;
  let why = '';
  let defaultEnv: ApnsEnv = opts.defaultEnv ?? 'production';
  if (apns === undefined) {
    const read = apnsConfigFromEnv(env);
    why = read.why;
    if (read.config) {
      apns = createApnsClient(read.config);
      ownClient = true;
      defaultEnv = read.config.env;
    } else {
      apns = null;
    }
  }
  const fcm = env.PUSH_FCM === '1' ? (opts.fcm ?? null) : null;
  const configured = apns !== null || fcm !== null;

  try {
    const audience =
      opts.audience === 'everyone'
        ? await audienceForEveryone(db, opts.message.category, opts.eventId)
        : await audienceForUsers(db, opts.audience.uids, opts.message.category, opts.eventId);

    const report = configured
      ? await deliver(audience.targets, opts.message, { apns, defaultEnv, fcm })
      : { devices: audience.targets.length, sent: 0, failed: 0, pruned: 0, skipped: audience.targets.length };

    const reached = `${plural(report.sent, 'phone')} of ${report.devices}`;
    const detail = configured
      ? `Push sent to ${reached}.` +
        (report.pruned ? ` ${plural(report.pruned, 'old device')} removed.` : '') +
        (audience.optedOut ? ` ${plural(audience.optedOut, 'person', 'people')} turned this off.` : '')
      : `Push not sent: ${why || 'no push key is configured'}. It would have gone to ${plural(report.devices, 'phone')}.`;
    if (!configured) console.info(`[push] ${opts.kind} ${opts.refId}: ${detail}`);

    const log: PushLogDoc<Date> = {
      ...base,
      configured,
      users: audience.users,
      optedOut: audience.optedOut,
      devices: report.devices,
      sent: report.sent,
      failed: report.failed,
      pruned: report.pruned,
      detail,
      createdAt: now(),
    };
    await logRef.set(log).catch((e: unknown) => console.warn('[push] could not write the log:', (e as Error).message));
    return { ...report, configured, users: audience.users, optedOut: audience.optedOut, logId: logRef.id, detail };
  } catch (e) {
    const detail = `Push failed: ${(e as Error).message}`;
    console.warn(`[push] ${opts.kind} ${opts.refId}: ${detail}`);
    await logRef.set({ ...base, configured, detail, createdAt: now() }, { merge: true }).catch(() => undefined);
    return {
      configured, users: 0, optedOut: 0, devices: 0, sent: 0, failed: 0, pruned: 0, skipped: 0,
      logId: logRef.id, detail,
    };
  } finally {
    if (ownClient) apns?.close();
  }
}

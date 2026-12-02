import { randomInt } from 'node:crypto';

import { COLLECTIONS, EVENT_ID } from '@kgc/shared';
import type { OtpCodeDoc, RateLimitDoc } from '@kgc/shared';
import type { Auth } from 'firebase-admin/auth';
import type { Firestore } from 'firebase-admin/firestore';

import { ensureAppAccount } from './app-sign-in.js';
import { emailEnabled, sendSignInCode } from './email.js';
import { normaliseEmail, otpDocId } from './otp-ids.js';
import { ipCounterId, tickWindow, toMillis, type WindowCounterDoc } from './rate-limit.js';

/**
 * The six-digit sign-in code, as domain logic with no transport attached.
 *
 * ── Why this exists ────────────────────────────────────────────────────────
 *
 * This was `functions/src/callable/request-otp.ts` and `verify-otp.ts`, and
 * every rule it enforces was argued out there. Nothing about the rules has
 * changed. What changed is that the callables **cannot be deployed**:
 * `firebase deploy` for functions needs `iam.serviceAccounts.ActAs` on the
 * App Engine default service account, only `roles/owner` can grant it, and the
 * owner has not (OWNER-ACTIONS.md §3). An attendee cannot sign in to an app
 * whose sign-in endpoint 404s, so the endpoints move to somewhere that does
 * deploy — `apps/web`, which already carries the Admin SDK, the Resend key and
 * the account-provisioning path.
 *
 * The logic did NOT move. It came here, to the one place AGENTS.md nominates
 * for server-side domain logic with more than one caller, and both hosts now
 * delegate to it: the callables in `functions/` for the day the grant lands,
 * and the route handlers in `apps/web/src/app/api/auth/` for today. A fork
 * would be the `ensureRegistration` hazard again — two copies of an auth
 * decision, disagreeing quietly.
 *
 * ── The property this file must not break ──────────────────────────────────
 *
 * `requestSignInCode` behaves identically for **every syntactically valid
 * address** — ticket holder or stranger, real mailbox or typo. It does not
 * read `registrations` at all. That is an anti-enumeration property with a test
 * pinning it, and it is worth what it costs: an endpoint whose answer varies
 * with whether an address is on the guest list turns "send me a code" into a
 * query against a $1,199-a-seat delegate list. A code is generated, stored and
 * mailed in every case, and there is deliberately no branch on whether the send
 * succeeded.
 *
 * The ticket check happens exactly once, in `verifySignInCode`, **after** the
 * caller has proved they read the mailbox.
 *
 * ── Outcomes, not exceptions ───────────────────────────────────────────────
 *
 * Both functions return a tagged outcome rather than throwing a transport's
 * error type. `HttpsError` belongs to Cloud Functions and an HTTP status
 * belongs to a route handler; a shared core that threw either would force one
 * host to catch and translate the other's vocabulary. The two callers map these
 * tags to their own errors, and the tag names are the ones the app's
 * `lib/auth/otp.ts` already knows.
 */

export const CODE_TTL_MINUTES = 10;
const RATE_LIMIT_WINDOW_MINUTES = 60;
export const RATE_LIMIT_MAX_REQUESTS = 5;

/**
 * The per-IP limit, which exists because the per-email one is trivially
 * defeated by cycling addresses — a script asking for a code for a thousand
 * made-up addresses never trips a limit keyed on the address, and every one of
 * those requests costs an invocation plus two Firestore writes.
 *
 * The numbers are set by one uncomfortable constraint: a conference venue is
 * behind NAT. Several hundred attendees on the same wifi share one public IP,
 * and the registration desk on day-one morning is precisely when they all sign
 * in at once. A tight cap would not stop an attacker — who has other addresses
 * — and would lock the room out of its own conference. The limit exists to
 * bound a runaway, not to price an attacker out.
 *
 * If the venue trips this, raise the cap. Do not remove the limit, and do not
 * lengthen the window.
 */
export const IP_RATE_LIMIT_WINDOW_MINUTES = 15;
/**
 * Code REQUESTS per IP per 15 minutes: 10 by default since T478, down from
 * 600 (T459). Each request is an email, and one IP sending 600 used up the
 * 100-a-day Resend plan in two seconds, which also stops ticket receipts.
 * Sign in with Google is now the first way in, so the code is the fallback and
 * the venue-wifi argument for 600 is weaker. If a room behind one IP does trip
 * it, raise `SIGN_IN_CODE_IP_MAX` on the server; do not remove the limit.
 * Verifying (below) keeps 600: it sends nothing.
 */
export const IP_REQUEST_MAX = 10;
export function ipRequestMax(env: NodeJS.ProcessEnv = process.env): number {
  const n = Number(env.SIGN_IN_CODE_IP_MAX);
  return Number.isInteger(n) && n > 0 ? n : IP_REQUEST_MAX;
}

/**
 * Sign-in code EMAILS per day across everybody, 40 by default (T478). The
 * Resend plan sends 100 a day and ticket confirmations share it; this leaves
 * 60 for receipts whatever happens to the code endpoint. Only this function
 * counts against it, so a receipt is never refused by it. When it is reached a
 * request gets the same "too many" answer as any other limit, which says
 * nothing about the address. Raise `SIGN_IN_CODE_DAILY_MAX` with the plan.
 */
export const SIGN_IN_CODE_DAILY_MAX = 40;
export function signInCodeDailyMax(env: NodeJS.ProcessEnv = process.env): number {
  const n = Number(env.SIGN_IN_CODE_DAILY_MAX);
  return Number.isInteger(n) && n > 0 ? n : SIGN_IN_CODE_DAILY_MAX;
}
/** The one document counting every code email, in `rateLimits`. */
export const GLOBAL_CODE_COUNTER_ID = 'global_signInCodeEmails';
/** Raised with the request cap: every sign-in in the room is also a verify. */
export const IP_VERIFY_MAX = 600;

/**
 * Codes per address per day, on top of the five an hour (T263 P2, T264). Five
 * an hour with five tries each is 600 guesses a day, about a 20% chance a year
 * of guessing a code that can delete somebody's account. Fifteen a day is 75.
 */
const DAILY_MAX_REQUESTS = 15;

const MAX_ATTEMPTS = 5;

export const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const CODE_SHAPE = /^\d{6}$/;

function generateCode(): string {
  return randomInt(0, 1_000_000).toString().padStart(6, '0');
}

export type RequestOutcome =
  | { ok: true }
  | { ok: false; reason: 'invalid-argument' | 'resource-exhausted' };

export type VerifyOutcome =
  | { ok: true; token: string }
  | {
      ok: false;
      reason:
        | 'invalid-argument'
        | 'wrong-code'
        | 'no-code'
        | 'expired'
        | 'exhausted'
        | 'resource-exhausted';
    };

/**
 * Generate, store and mail a code.
 *
 * The rate-limit tick and the code write happen in ONE transaction: without it,
 * two concurrent requests could each read `count: 4`, both decide they are
 * under the cap of 5, and both proceed. Both counters are read before either is
 * written, as a transaction requires.
 *
 * ── Where the send sits, and why ───────────────────────────────────────────
 *
 * After the transaction commits, never inside it. Three reasons, worst first:
 *
 * 1. A Firestore transaction is *retried* on contention. Its body must be a
 *    pure function of what it read, and a send inside one would mail a fresh
 *    code on every attempt — the attendee gets three emails, two of which name
 *    a code the database never kept, and picks the wrong one.
 * 2. The code must be durable before it is delivered. Committing first means
 *    the only reachable failure is "stored but not delivered", which the
 *    attendee fixes by asking again. Sending first would allow "delivered but
 *    not stored" — a correct code that `verifySignInCode` rejects, unfixable
 *    from the attendee's side and indistinguishable from a broken product.
 * 3. A transaction holds locks on `rateLimits/{id}` for its whole duration.
 *    An HTTP round-trip to a third party inside that window turns a provider's
 *    bad afternoon into contention for every caller behind the same NAT.
 *
 * A failed send does not refund the rate-limit tick. The tick counts
 * *requests*, because that is what costs money; counting deliveries would make
 * any address the provider rejects an unmetered channel for running this for
 * free.
 *
 * ⚠️ **Nothing here may print the code** — not at debug level, not behind an
 * environment flag. Logs are not a delivery channel for a credential, and
 * anyone with Logs Viewer would be able to read every attendee's code. To see a
 * code while developing, read `otpCodes` in the emulator UI.
 */
export async function requestSignInCode(
  db: Firestore,
  rawEmail: string,
  ip: string | undefined,
): Promise<RequestOutcome> {
  const email = normaliseEmail(rawEmail);
  if (!EMAIL_SHAPE.test(email)) return { ok: false, reason: 'invalid-argument' };

  const id = otpDocId(email);
  /**
   * ⚠️ A native `Date`, never `Timestamp.now()` — AGENTS.md gotcha 8. This
   * module is imported by `apps/web`, which resolves its **own** copy of
   * `firebase-admin`; a `Timestamp` constructed here resolves the root copy and
   * fails the store's `instanceof` check, taking the entire write down with
   * "Value for argument data is not a valid Firestore document". A `Date` is a
   * global and converts on write under every copy.
   */
  const now = new Date();
  const code = generateCode();

  let limited = false;
  let globalCapHit = false;

  await db.runTransaction(async (tx) => {
    limited = false;
    globalCapHit = false;
    const globalRef = db.collection(COLLECTIONS.rateLimits).doc(GLOBAL_CODE_COUNTER_ID);
    const rateLimitRef = db.collection(COLLECTIONS.rateLimits).doc(id);
    const ipRef = ip
      ? db.collection(COLLECTIONS.rateLimits).doc(ipCounterId('requestOtp', ip))
      : undefined;
    const dayRef = db.collection(COLLECTIONS.rateLimits).doc(`day_${id}`);

    // Every read first, then every write — Firestore rejects a transaction
    // that reads after it has queued a write.
    const rateSnap = await tx.get(rateLimitRef);
    const ipSnap = ipRef ? await tx.get(ipRef) : undefined;
    const daySnap = await tx.get(dayRef);
    const globalSnap = await tx.get(globalRef);

    const rateData = rateSnap.data() as RateLimitDoc | undefined;
    const windowMs = RATE_LIMIT_WINDOW_MINUTES * 60_000;
    const withinWindow =
      Boolean(rateData) && now.getTime() - toMillis(rateData!.windowStart) < windowMs;

    if (withinWindow && rateData!.count >= RATE_LIMIT_MAX_REQUESTS) {
      limited = true;
      return;
    }

    const nextDay = tickWindow(
      daySnap.data() as WindowCounterDoc | undefined,
      'requestOtp-day',
      now,
      24 * 60 * 60_000,
      DAILY_MAX_REQUESTS,
    );
    if (!nextDay) {
      limited = true;
      return;
    }

    let nextIpWindow: ReturnType<typeof tickWindow> = null;
    if (ipRef) {
      nextIpWindow = tickWindow(
        ipSnap!.data() as WindowCounterDoc | undefined,
        'requestOtp-ip',
        now,
        IP_RATE_LIMIT_WINDOW_MINUTES * 60_000,
        ipRequestMax(),
      );
      if (!nextIpWindow) {
        // Same reason tag as the per-email cap. A caller learns "too many",
        // never which of the two limits it hit — the second would tell an
        // attacker exactly how to shape the next attempt.
        limited = true;
        return;
      }
    }

    // Last, so a request refused above does not use up the day's emails. No
    // write is queued before this point: returning from a transaction commits
    // whatever was queued.
    const nextGlobal = tickWindow(
      globalSnap.data() as WindowCounterDoc | undefined,
      'requestOtp-global',
      now,
      24 * 60 * 60_000,
      signInCodeDailyMax(),
    );
    if (!nextGlobal) {
      limited = true;
      globalCapHit = true;
      return;
    }
    if (ipRef && nextIpWindow) tx.set(ipRef, nextIpWindow);
    tx.set(globalRef, nextGlobal);
    tx.set(dayRef, nextDay);

    /*
     * No `satisfies RateLimitDoc` / `satisfies OtpCodeDoc` on these two, and
     * that is the cost of the `Date` rule above rather than an oversight: both
     * interfaces type their time fields as `Timestamp`, which is the shape they
     * have when *read*. Asserting the write against the read shape would force
     * a `Timestamp` back in here and reintroduce the bug.
     */
    tx.set(rateLimitRef, {
      eventId: EVENT_ID,
      email,
      count: withinWindow ? rateData!.count + 1 : 1,
      windowStart: withinWindow ? rateData!.windowStart : now,
      updatedAt: now,
      expiresAt: new Date(now.getTime() + windowMs),
    });

    tx.set(db.collection(COLLECTIONS.otpCodes).doc(id), {
      eventId: EVENT_ID,
      email,
      code,
      expiresAt: new Date(now.getTime() + CODE_TTL_MINUTES * 60_000),
      attempts: 0,
      createdAt: now,
    });
  });

  if (globalCapHit) {
    // Loud: every code request is being refused until the window rolls over.
    console.error(
      `[requestSignInCode] daily cap of ${signInCodeDailyMax()} sign-in code emails reached; ` +
        'refusing code requests until the window resets. Ticket emails are not affected.',
    );
  }
  if (limited) return { ok: false, reason: 'resource-exhausted' };

  // Loud, because this is the one skip in the project that breaks a flow rather
  // than a courtesy. A receipt that does not go out is an annoyance; a sign-in
  // code that does not go out means no attendee can get into the app at all.
  // It carries the address, not the code, and it fires on configuration rather
  // than on any property of the caller, so it observes nothing about who asked.
  if (!emailEnabled()) {
    console.error(
      '[requestSignInCode] RESEND_API_KEY is not set — no sign-in code was delivered to',
      email,
    );
  }

  // Awaited, not fired and forgotten: a serverless instance may be frozen the
  // moment the response is returned, so a floating promise here is a send that
  // sometimes happens. `sendSignInCode` never throws, so awaiting it cannot add
  // a failure path — and therefore cannot add one that varies with the address.
  await sendSignInCode(db, { to: email, code, ttlMinutes: CODE_TTL_MINUTES });

  return { ok: true };
}


/**
 * One fixed-window counter keyed on the caller's IP, consumed before anything
 * else `verifySignInCode` does.
 *
 * Its own transaction rather than a share of the OTP one, because the two must
 * not be atomic with each other: a wrong guess has to increment the IP counter
 * *and* increment `attempts` on the code, and folding them into one transaction
 * would mean a rejected guess discards its own IP tick. Free guesses is exactly
 * what this limit exists to prevent.
 */
async function ipLimitExceeded(db: Firestore, ip: string): Promise<boolean> {
  const ref = db.collection(COLLECTIONS.rateLimits).doc(ipCounterId('verifyOtp', ip));
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const next = tickWindow(
      snap.data() as WindowCounterDoc | undefined,
      'verifyOtp-ip',
      new Date(),
      IP_RATE_LIMIT_WINDOW_MINUTES * 60_000,
      IP_VERIFY_MAX,
    );
    if (!next) return true;
    tx.set(ref, next);
    return false;
  });
}

type CodeOutcome = 'ok' | 'no-code' | 'expired' | 'exhausted' | 'wrong-code';

export type ConsumeOutcome =
  | { ok: true; email: string }
  | { ok: false; reason: 'invalid-argument' | 'resource-exhausted' | Exclude<CodeOutcome, 'ok'> };

/**
 * Check a code and use it up, and nothing else: no account, no claim, no token.
 *
 * `verifySignInCode` is this plus signing in. Deleting an account from the
 * website (`/account/delete`) needs only the first half, the proof that the
 * person holds the inbox; running the second half there would create the very
 * account it is about to delete. Same limits, same single use, so a code that
 * signs you in and a code that deletes you are equally hard to guess.
 */
export async function consumeSignInCode(
  db: Firestore,
  rawEmail: string,
  rawCode: string,
  ip: string | undefined,
): Promise<ConsumeOutcome> {
  const email = normaliseEmail(rawEmail);
  const code = String(rawCode ?? '');
  if (!EMAIL_SHAPE.test(email) || !CODE_SHAPE.test(code)) {
    return { ok: false, reason: 'invalid-argument' };
  }

  if (ip && (await ipLimitExceeded(db, ip))) {
    return { ok: false, reason: 'resource-exhausted' };
  }

  const otpRef = db.collection(COLLECTIONS.otpCodes).doc(otpDocId(email));

  const outcome = await db.runTransaction<CodeOutcome>(async (tx) => {
    const snap = await tx.get(otpRef);
    if (!snap.exists) return 'no-code';

    const data = snap.data() as OtpCodeDoc;
    const now = Date.now();

    if (toMillis(data.expiresAt) <= now) {
      tx.delete(otpRef);
      return 'expired';
    }
    if (data.attempts >= MAX_ATTEMPTS) {
      tx.delete(otpRef);
      return 'exhausted';
    }
    if (data.code !== code) {
      tx.update(otpRef, { attempts: data.attempts + 1 });
      return 'wrong-code';
    }

    tx.delete(otpRef);
    return 'ok';
  });

  return outcome === 'ok' ? { ok: true, email } : { ok: false, reason: outcome };
}

/**
 * Redeem a code and mint a custom token.
 *
 * BRUTE-FORCE PROTECTION: up to `MAX_ATTEMPTS` (5) wrong guesses are tolerated
 * — `otpCodes/{id}.attempts` increments on each — and the call *after* the
 * fifth, whatever code it submits, finds `attempts` already at the cap and
 * invalidates the document rather than checking it: a code cannot be redeemed
 * by guessing right on attempt six just because six is when the cap check runs.
 * That is a separate question from expiry — attempts exhausted kills the code
 * with eight minutes still on its TTL.
 *
 * The transaction can only READ its own failure. Firestore discards every
 * queued write the moment a transaction callback throws, so a wrong-code
 * attempt cannot both increment `attempts` and signal the error by throwing in
 * the same attempt. It returns an outcome tag instead, and the caller maps it
 * once the mutation has committed.
 *
 * ACCOUNTS (T477, owner 2026-12-01): a correct code signs anybody in, ticket
 * or not, into the one account for that address. The lookup, the claims and
 * the profile are `ensureAppAccount` in `app-sign-in.ts`, shared with Sign in
 * with Google. Claims are stamped only when `registered` is missing, and keep
 * any roles already granted by hand (`npm run claims`).
 */
export async function verifySignInCode(
  db: Firestore,
  auth: Auth,
  rawEmail: string,
  rawCode: string,
  ip: string | undefined,
): Promise<VerifyOutcome> {
  const consumed = await consumeSignInCode(db, rawEmail, rawCode, ip);
  if (!consumed.ok) return { ok: false, reason: consumed.reason };

  // Since T477 a correct code is enough: every app account is the same,
  // ticket or not. `ensureAppAccount` holds the lookup, the claims and the
  // profile, shared with Sign in with Google.
  const { uid } = await ensureAppAccount(db, auth, { email: consumed.email, method: 'code' });
  return { ok: true, token: await auth.createCustomToken(uid) };
}

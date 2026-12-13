import { COLLECTIONS } from '@kgc/shared';
import type { Auth, UserRecord } from 'firebase-admin/auth';
import type { Firestore } from 'firebase-admin/firestore';

import { ensureAppAccount, findAppAccount } from './app-sign-in.js';
import { verifyAppleIdToken, type AppleIdentity, type AppleKeyFetcher } from './apple-id-token.js';
import {
  appleRevocationConfig,
  exchangeAppleCode,
  revokeAppleToken,
  type AppleFetch,
  type AppleRevocationConfig,
} from './apple-revoke.js';
import { isPrivilegedAccount } from './google-sign-in.js';
import { normaliseEmail } from './ids.js';
import { consumeSignInCode, type ConsumeOutcome } from './otp-core.js';
import { ipCounterId, tickWindow, type WindowCounterDoc } from './rate-limit.js';

/**
 * Sign in with Apple (T553): an Apple identity token in, a Firebase custom
 * token out. The same shape as Sign in with Google (`google-sign-in.ts`), with
 * two differences that come from Apple:
 *
 * ── The account is found by Apple's `sub` first ────────────────────────────
 *
 * Apple may hand us a Hide My Email relay (`…@privaterelay.appleid.com`)
 * instead of the person's address. A relay matches no ticket, so the person can
 * prove the ticket's address with an emailed code and link it
 * (`linkAppleTicket`). From then on that Apple identity signs in to the ticket
 * holder's account, whatever address Apple sends. The link is
 * `appleSignIns/{sub}` → uid, server-only.
 *
 * With no link yet, the address decides, exactly as for Google: a real address
 * Apple has verified lands in the account for that address (the uid
 * `registrationId(email)` for a ticket holder), and a relay address gets its
 * own app account, like any other address with no ticket.
 *
 * ── Who may join an existing account by address ────────────────────────────
 *
 * The rule Google has (T478 advisory 1): an organizer's or the demo login's
 * account is not handed over on the word of an identity provider that only
 * verified the address once. For Apple's own mailboxes (iCloud) Apple's word is
 * current; for any other address those accounts need the emailed code, unless
 * this Apple identity is already linked to them.
 *
 * The session is marked: the custom token carries `apple: true`, which the app
 * reads to offer "Link a ticket". It grants nothing; the link route checks the
 * stored link, not the claim.
 */

export const APPLE_IP_WINDOW_MINUTES = 15;
/** Same budget as Google and the code paths: one venue NAT is one IP. */
export const APPLE_IP_MAX = 600;
/** Apple's own mailboxes, where Apple's "verified" means the mailbox today. */
const APPLE_MAILBOX_DOMAINS = ['@icloud.com', '@me.com', '@mac.com'];
const NAME_MAX = 120;

export interface AppleSignInInput {
  identityToken?: unknown;
  /** The raw nonce; Apple's token carries its SHA-256. */
  nonce?: unknown;
  /** Apple's one-time code, exchanged for a refresh token so deletion can revoke it. */
  authorizationCode?: unknown;
  /** Apple gives the name only on the first sign-in. */
  fullName?: unknown;
}

export interface AppleOptions {
  audiences?: string[];
  keys?: AppleKeyFetcher;
  now?: number;
  /** Null switches the token exchange off. Default: from the environment. */
  revocation?: AppleRevocationConfig | null;
  fetch?: AppleFetch;
}

export type AppleSignInOutcome =
  | {
      ok: true;
      token: string;
      uid: string;
      /** Only ever computed from `provenEmail`. */
      hasTicket: boolean;
      created: boolean;
      /**
       * The account's address, proven by this sign-in: Apple's verified email
       * now, or the address proven for the link and still on the account. A
       * linked account whose address is anything else is refused (`use-code`).
       * The only address a caller may treat as the person's.
       */
      provenEmail: string;
    }
  | {
      ok: false;
      reason: 'invalid-argument' | 'invalid-token' | 'email-unverified' | 'resource-exhausted' | 'use-code';
    };

export interface AppleSignInDoc {
  uid: string;
  /** The address Apple gave at the first sign-in (may be a relay). */
  appleEmail?: string;
  /** The bundle id the identity belongs to: the client id for revocation. */
  clientId: string;
  /** Kept only so deleting the account can revoke it. Server-only. */
  refreshToken?: string;
  /** Set when a ticket under another address was linked by emailed code. */
  linkedEmail?: string;
  /**
   * The account address proven for this link: Apple-verified when it was
   * made, or code-proven by a later link. The only address a later sign-in
   * through the link will trust (T560).
   */
  provenEmail?: string;
  createdAt: Date;
  updatedAt: Date;
}

async function ipLimited(db: Firestore, ip: string): Promise<boolean> {
  const ref = db.collection(COLLECTIONS.rateLimits).doc(ipCounterId('appleSignIn', ip));
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const next = tickWindow(
      snap.data() as WindowCounterDoc | undefined,
      'appleSignIn-ip',
      new Date(),
      APPLE_IP_WINDOW_MINUTES * 60_000,
      APPLE_IP_MAX,
    );
    if (!next) return true;
    tx.set(ref, next);
    return false;
  });
}

/** "Ada Lovelace" from Apple's name parts, or a plain string. Trimmed, capped. */
export function appleFullName(raw: unknown): string | undefined {
  let text = '';
  if (typeof raw === 'string') text = raw;
  else if (raw && typeof raw === 'object') {
    const r = raw as Record<string, unknown>;
    text = [r.givenName, r.middleName, r.familyName].filter((p) => typeof p === 'string' && p.trim()).join(' ');
  }
  const clean = text.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, NAME_MAX).trim();
  return clean || undefined;
}

/** Whether this Apple identity may sign in to an existing account found by address. */
export function appleMayJoin(user: UserRecord, email: string): boolean {
  if (!isPrivilegedAccount(user)) return true;
  return APPLE_MAILBOX_DOMAINS.some((d) => email.endsWith(d));
}

const notFound = (err: { code?: string }) => {
  if (err.code === 'auth/user-not-found') return null;
  throw err;
};

/**
 * The account an Apple identity is linked to, if the link and the account both
 * still exist, with the address that was PROVEN for this link: the one Apple
 * verified when the link was made, or the one a link code proved since.
 */
async function linkedAccount(
  db: Firestore,
  auth: Auth,
  sub: string,
): Promise<{ user: UserRecord; provenEmail?: string } | null> {
  const snap = await db.collection(COLLECTIONS.appleSignIns).doc(sub).get();
  const uid = snap.exists ? (snap.get('uid') as unknown) : null;
  if (typeof uid !== 'string' || !uid) return null;
  const user = await auth.getUser(uid).catch(notFound);
  if (!user) return null;
  const proven = [snap.get('provenEmail'), snap.get('linkedEmail')].find(
    (v): v is string => typeof v === 'string' && v.includes('@'),
  );
  return { user, ...(proven ? { provenEmail: normaliseEmail(proven) } : {}) };
}

/** Fill a profile whose name is still the placeholder (its address) with Apple's name. */
async function maybeName(db: Firestore, auth: Auth, user: UserRecord, name: string | undefined): Promise<void> {
  if (!name) return;
  const ref = db.collection(COLLECTIONS.users).doc(user.uid);
  const snap = await ref.get();
  const current = snap.exists ? (snap.get('name') as unknown) : undefined;
  if (snap.exists && (typeof current !== 'string' || !current.trim() || current === user.email)) {
    await ref.update({ name, updatedAt: new Date() });
  }
  if (!user.displayName) await auth.updateUser(user.uid, { displayName: name }).catch(() => undefined);
}

export async function signInWithApple(
  db: Firestore,
  auth: Auth,
  input: AppleSignInInput,
  ip: string | undefined,
  opts: AppleOptions = {},
): Promise<AppleSignInOutcome> {
  const { identityToken, nonce } = input;
  if (typeof identityToken !== 'string' || !identityToken || typeof nonce !== 'string' || !nonce) {
    return { ok: false, reason: 'invalid-argument' };
  }
  if (ip && (await ipLimited(db, ip))) return { ok: false, reason: 'resource-exhausted' };

  const verified = await verifyAppleIdToken(identityToken, nonce, opts);
  if (!verified.ok) return { ok: false, reason: 'invalid-token' };
  const identity = verified.identity;
  const name = appleFullName(input.fullName);

  // The address this request proves: Apple's own verified `email`, nothing else.
  const tokenEmail = identity.email && identity.emailVerified ? identity.email : undefined;

  let uid: string;
  let created = false;
  /** The account's address, proven by this sign-in. */
  let provenEmail: string;
  let hasTicket = false;
  const linked = await linkedAccount(db, auth, identity.sub);
  if (linked) {
    const { user } = linked;
    if (user.disabled) return { ok: false, reason: 'invalid-token' };
    uid = user.uid;
    // ⚠️ T560 must-fix. The account's CURRENT address is not evidence of
    // anything: its holder can change it to anybody's through the public Auth
    // API (`accounts:update`), unverified. Passing it to `ensureAppAccount`
    // marked it verified, and the demo exchange then handed over that
    // person's demo account. It is trusted only when it is still the address
    // proven for this link, or the one Apple verified in this very token.
    //
    // When it is not, the link is not honoured at all: signing in through it
    // would still put this Apple ID into an account that now carries somebody
    // else's address, and that person's own sign-in later (a code, Google)
    // proves the address into the same account. The holder signs in with the
    // code sent to the address the account has now, and can link Apple again.
    const current = normaliseEmail(user.email ?? '');
    const trusted = Boolean(current) && (current === linked.provenEmail || current === tokenEmail);
    if (!trusted) return { ok: false, reason: 'use-code' };
    const result = await ensureAppAccount(db, auth, { email: current, method: 'apple', ...(name ? { name } : {}) });
    if (result.uid !== uid) return { ok: false, reason: 'use-code' };
    provenEmail = current;
    hasTicket = result.hasTicket;
  } else {
    if (!identity.email || !identity.emailVerified) return { ok: false, reason: 'email-unverified' };
    const existing = await findAppAccount(auth, identity.email);
    if (existing && !appleMayJoin(existing, identity.email)) return { ok: false, reason: 'use-code' };
    const result = await ensureAppAccount(db, auth, {
      email: identity.email,
      method: 'apple',
      ...(name ? { name } : {}),
    });
    uid = result.uid;
    created = result.created;
    provenEmail = identity.email;
    hasTicket = result.hasTicket;
  }

  await recordLink(db, identity, uid, linked ? undefined : provenEmail);
  const user = await auth.getUser(uid);
  await maybeName(db, auth, user, name);
  await storeRefreshToken(db, identity, input.authorizationCode, opts);

  return {
    ok: true,
    uid,
    created,
    hasTicket,
    provenEmail,
    token: await auth.createCustomToken(uid, { apple: true }),
  };
}

async function recordLink(db: Firestore, identity: AppleIdentity, uid: string, provenEmail?: string): Promise<void> {
  const ref = db.collection(COLLECTIONS.appleSignIns).doc(identity.sub);
  const snap = await ref.get();
  const now = new Date();
  if (!snap.exists) {
    await ref.set({
      uid,
      clientId: identity.aud,
      ...(identity.email ? { appleEmail: identity.email } : {}),
      ...(provenEmail ? { provenEmail } : {}),
      createdAt: now,
      updatedAt: now,
    });
  } else if (snap.get('uid') !== uid || snap.get('clientId') !== identity.aud) {
    // A stale link (its account was deleted) is replaced by the account found now.
    await ref.update({ uid, clientId: identity.aud, ...(provenEmail ? { provenEmail } : {}), updatedAt: now });
  }
}

async function storeRefreshToken(
  db: Firestore,
  identity: AppleIdentity,
  code: unknown,
  opts: AppleOptions,
): Promise<void> {
  if (typeof code !== 'string' || !code || code.length > 2048) return;
  const config = opts.revocation === undefined ? appleRevocationConfig() : opts.revocation;
  if (!config) return;
  const refreshToken = await exchangeAppleCode(config, identity.aud, code, opts.fetch);
  if (!refreshToken) {
    console.error('[signInWithApple] could not exchange the authorization code; revocation on delete will be skipped');
    return;
  }
  await db.collection(COLLECTIONS.appleSignIns).doc(identity.sub).update({ refreshToken, updatedAt: new Date() });
}

// ── Linking a ticket under another address ───────────────────────────────────

export type LinkTicketOutcome =
  | { ok: true; token: string; uid: string; hasTicket: boolean }
  | { ok: false; reason: 'unauthenticated' | 'not-apple' | Extract<ConsumeOutcome, { ok: false }>['reason'] };

/**
 * "Have a ticket under another email? Link it." The caller is signed in with
 * Apple (proved by `callerUid`, taken from a verified Firebase ID token by the
 * route) and has just received a code at the ticket's address. A correct code
 * proves that mailbox, which is exactly what the emailed-code sign-in asks of
 * anybody; the Apple identity is then moved to the account for that address,
 * and a token for it is returned so the app switches to it.
 *
 * Without the code nothing moves: knowing somebody's address, or their uid, is
 * not enough to attach their ticket to your Apple ID.
 *
 * The relay account the person signed in to first is left as it was. It holds
 * no ticket and stays hidden from People; it can still be reached by a code
 * sent to the relay address, which only the Apple user receives.
 */
export async function linkAppleTicket(
  db: Firestore,
  auth: Auth,
  callerUid: string | null,
  rawEmail: unknown,
  rawCode: unknown,
  ip: string | undefined,
): Promise<LinkTicketOutcome> {
  if (!callerUid) return { ok: false, reason: 'unauthenticated' };
  const links = await db.collection(COLLECTIONS.appleSignIns).where('uid', '==', callerUid).get();
  if (links.empty) return { ok: false, reason: 'not-apple' };

  const consumed = await consumeSignInCode(db, String(rawEmail ?? ''), String(rawCode ?? ''), ip);
  if (!consumed.ok) return { ok: false, reason: consumed.reason };

  const { uid, hasTicket } = await ensureAppAccount(db, auth, { email: consumed.email, method: 'apple' });
  const now = new Date();
  await Promise.all(
    links.docs.map((d) =>
      d.ref.update({ uid, linkedEmail: consumed.email, provenEmail: consumed.email, updatedAt: now }),
    ),
  );
  return { ok: true, uid, hasTicket, token: await auth.createCustomToken(uid, { apple: true }) };
}

// ── Deletion ─────────────────────────────────────────────────────────────────

/**
 * Before an account is deleted: revoke every Apple token stored for it and
 * remove the links. Revocation needs the Sign in with Apple key; without it
 * the links still go and the count says nothing was revoked.
 */
export async function forgetAppleSignIns(
  db: Firestore,
  uid: string,
  opts: { revocation?: AppleRevocationConfig | null; fetch?: AppleFetch } = {},
): Promise<{ links: number; revoked: number }> {
  const links = await db.collection(COLLECTIONS.appleSignIns).where('uid', '==', uid).get();
  const config = opts.revocation === undefined ? appleRevocationConfig() : opts.revocation;
  let revoked = 0;
  for (const doc of links.docs) {
    const token = doc.get('refreshToken') as unknown;
    const clientId = doc.get('clientId') as unknown;
    if (config && typeof token === 'string' && typeof clientId === 'string') {
      if (await revokeAppleToken(config, clientId, token, opts.fetch)) revoked += 1;
      else console.error('[forgetAppleSignIns] Apple refused or did not answer the revocation for', uid);
    }
    await doc.ref.delete();
  }
  return { links: links.size, revoked };
}

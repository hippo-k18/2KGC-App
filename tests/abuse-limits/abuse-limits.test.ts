/**
 * The abuse holes from the 2026-10-14 audits (T257, T258, T261, T262, T263),
 * replayed the way the auditors ran them, and shown closed (T264). Each block
 * also shows that one honest use still works.
 *
 * Run with: npm run test:abuse-limits
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

/** The request every server action sees. `xff` is the header Apache passes on. */
const req = vi.hoisted(() => {
  const r = { xff: '203.0.113.9', jar: new Map<string, string>() };
  return {
    ...r,
    state: r,
    headers: async () => new Headers({ host: 'www.example.test', 'x-forwarded-for': r.xff }),
    cookies: async () => ({
      get: (k: string) => (r.jar.has(k) ? { name: k, value: r.jar.get(k)! } : undefined),
      set: (k: string, v: string) => void r.jar.set(k, v),
      delete: (k: string) => void r.jar.delete(k),
    }),
  };
});
vi.mock('../../apps/web/node_modules/next/headers.js', () => ({ headers: req.headers, cookies: req.cookies }));
vi.mock('../../apps/organizer/node_modules/next/headers.js', () => ({ headers: req.headers, cookies: req.cookies }));
vi.mock('../../apps/web/node_modules/next/navigation.js', () => ({
  redirect: (url: string) => {
    throw Object.assign(new Error('NEXT_REDIRECT'), { url });
  },
}));
vi.mock('../../apps/organizer/node_modules/next/navigation.js', () => ({
  redirect: (url: string) => {
    throw Object.assign(new Error('NEXT_REDIRECT'), { url });
  },
}));

// The invoice form's outside world: Stripe, the sales switch and the mail.
const inv = vi.hoisted(() => ({ raised: [] as { billingEmail: string }[] }));
vi.mock('@/lib/stripe', () => ({ stripeEnabled: () => true }));
vi.mock('@/lib/data', () => ({ ticketSalesOpen: async () => true }));
vi.mock('@/lib/invoicing', () => ({
  InvoiceError: class extends Error {},
  raiseInvoice: async (r: { billingEmail: string }) => {
    inv.raised.push(r);
    return { invoiceId: `in_${inv.raised.length}`, totalCents: 1, hostedInvoiceUrl: 'https://invoice.stripe.com/i/x' };
  },
}));
vi.mock('@/lib/registrations', () => ({ recordInvoiceOrder: async () => {} }));
vi.mock('@/lib/email', () => ({ sendInvoiceRaised: async () => {} }));

import type { Firestore } from 'firebase-admin/firestore';
import { COLLECTIONS, EVENT_ID } from '@kgc/shared';
import {
  consumeSignInCode,
  GLOBAL_CODE_COUNTER_ID,
  IP_RATE_LIMIT_WINDOW_MINUTES,
  IP_REQUEST_MAX,
  IP_VERIFY_MAX,
  SIGN_IN_CODE_DAILY_MAX,
  requestSignInCode as requestOtp,
} from '@kgc/scripts/src/lib/otp-core';
import { sendTicketWithdrawn } from '@kgc/scripts/src/lib/email';
import { ipCounterId } from '@kgc/scripts/src/lib/rate-limit';
import { db as webDb } from '../../apps/web/src/lib/firestore';
import * as dash from '../../apps/organizer/src/lib/auth';
import * as ticket from '../../apps/web/src/lib/ticket-pass';
import * as blog from '../../apps/web/src/lib/blog/auth';
import { submitAction } from '../../apps/web/src/app/submit/actions';
import { requestInvoice } from '../../apps/web/src/app/tickets/invoice/actions';

let db: Firestore;
const sent: { to: string; subject: string; text: string }[] = [];
const realFetch = globalThis.fetch;

/** The last code mailed to `to`. */
function lastCode(to: string): string {
  const mail = [...sent].reverse().find((m) => m.to === to);
  const m = mail && /\b(\d{6})\b/.exec(mail.text);
  if (!m) throw new Error(`no code was mailed to ${to}`);
  return m[1];
}
/** Any six digits that are not the real code. */
const wrongCode = (real: string) => String((Number(real) + 1) % 1_000_000).padStart(6, '0');

async function wipe(name: string) {
  await db.recursiveDelete(db.collection(name));
}

beforeAll(() => {
  if (!process.env.FIRESTORE_EMULATOR_HOST) throw new Error('FIRESTORE_EMULATOR_HOST is not set. Use: npm run test:abuse-limits');
  db = webDb() as unknown as Firestore;
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    if (String(url).startsWith('https://api.resend.com/')) {
      const body = JSON.parse(String(init?.body));
      sent.push({ to: [].concat(body.to)[0], subject: body.subject, text: body.text ?? '' });
      return new Response(JSON.stringify({ id: `re_${sent.length}` }), { status: 200 });
    }
    throw new Error(`Unexpected request in a test: ${String(url)}`);
  }) as typeof fetch;
});

afterAll(() => {
  globalThis.fetch = realFetch;
});

beforeEach(async () => {
  process.env.RESEND_API_KEY = 're_test_key';
  sent.length = 0;
  inv.raised.length = 0;
  req.state.xff = '203.0.113.9';
  req.state.jar.clear();
  await Promise.all(
    [
      COLLECTIONS.rateLimits,
      COLLECTIONS.consoleSignInCodes,
      COLLECTIONS.ticketSignInCodes,
      COLLECTIONS.blogSignInCodes,
      COLLECTIONS.blogMembers,
      COLLECTIONS.otpCodes,
      COLLECTIONS.registrations,
      COLLECTIONS.emailLog,
      COLLECTIONS.submissions,
      COLLECTIONS.calls,
      COLLECTIONS.ticketTypes,
    ].map(wipe),
  );
});

// ── Dashboard sign-in (T263 P1, T258 #13, T262) ─────────────────────────────

describe('dashboard sign-in code', () => {
  const OWNER = 'owner@example.com';

  it('one honest sign-in still works', async () => {
    expect(await dash.requestSignInCode(OWNER)).toEqual({ ok: true, email: OWNER });
    const r = await dash.signInWithCode(OWNER, lastCode(OWNER));
    expect(r.ok).toBe(true);
  });

  it('the auditors\' loop (request, 5 wrong, burn the code, request again) is stopped', async () => {
    // The old floor was skipped once the spent code was deleted. Here every
    // round waits out the 30 s floor by clearing `sentAt`, which is the most an
    // attacker could ever get, and the loop still stops.
    let guesses = 0;
    let refusedAt: string | undefined;
    for (let round = 0; round < 10 && !refusedAt; round += 1) {
      await db.collection(COLLECTIONS.consoleSignInCodes).doc(OWNER).update({ sentAt: new Date(0) }).catch(() => {});
      const asked = await dash.requestSignInCode(OWNER);
      if (!asked.ok) {
        refusedAt = asked.error;
        break;
      }
      const real = lastCode(OWNER);
      for (let i = 0; i < 6; i += 1) {
        const r = await dash.signInWithCode(OWNER, wrongCode(real));
        if (!r.ok && r.error.startsWith('Too many wrong codes')) {
          refusedAt = r.error;
          break;
        }
        guesses += 1;
      }
    }
    expect(refusedAt).toBeDefined();
    // Ten wrong codes against live codes, then the lock. (The sixth try on each
    // spent code is not a guess at all.)
    expect(guesses).toBeLessThanOrEqual(12);
    // Locked: even the right code is refused now.
    await db.collection(COLLECTIONS.consoleSignInCodes).doc(OWNER).delete();
    const again = await dash.requestSignInCode(OWNER);
    expect(again.ok).toBe(false);
  });

  it('caps codes per address at five an hour, whatever IP the requests claim', async () => {
    let ok = 0;
    for (let i = 0; i < 8; i += 1) {
      req.state.xff = `10.0.0.${i}, 198.51.100.${i}`; // a different real IP each time
      await db.collection(COLLECTIONS.consoleSignInCodes).doc(OWNER).update({ sentAt: new Date(0) }).catch(() => {});
      if ((await dash.requestSignInCode(OWNER)).ok) ok += 1;
    }
    expect(ok).toBe(5);
    expect(sent.filter((m) => m.to === OWNER)).toHaveLength(5);
  });

  it('a spoofed X-Forwarded-For does not reset the per-IP lookup cap', async () => {
    let answered = 0;
    for (let i = 0; i < 35; i += 1) {
      req.state.xff = `1.2.3.${i}, 203.0.113.9`; // attacker-chosen first hop, same real IP
      const r = await dash.requestSignInCode(`nobody${i}@example.com`);
      if (!r.ok && r.error.startsWith('Email not recognised')) answered += 1;
    }
    expect(answered).toBe(30);
  });
});

// ── www ticket pass (T263 P1) ───────────────────────────────────────────────

// ── Dashboard Google sign-in: a replayed cookie and token (T579 advisory 1, T595) ──

describe('dashboard Google sign-in', () => {
  const OWNER = 'owner@example.com';
  const saved = { ...process.env };
  beforeEach(() => {
    process.env.GOOGLE_WEB_CLIENT_ID = 'web-client.apps.googleusercontent.com';
    process.env.FIREBASE_AUTH_EMULATOR_HOST = '127.0.0.1:1';
    process.env.GOOGLE_SIGN_IN_ALLOW_FAKE = '1';
  });
  afterAll(() => {
    for (const k of ['GOOGLE_WEB_CLIENT_ID', 'FIREBASE_AUTH_EMULATOR_HOST', 'GOOGLE_SIGN_IN_ALLOW_FAKE']) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  });
  const fakeToken = (nonce: string) =>
    'emulator-google.' +
    Buffer.from(JSON.stringify({ email: OWNER, email_verified: true, hd: 'example.com', nonce, sub: '1' })).toString(
      'base64url',
    );

  it('signs in once, then refuses the same cookie and token sent again', async () => {
    const nonce = await dash.issueGoogleNonce();
    const cookie = req.state.jar.get('kgc_google_nonce')!;
    expect(cookie).toBeTruthy();
    const token = fakeToken(nonce);

    expect(await dash.signInWithGoogle(token)).toMatchObject({ ok: true });
    // The server deletes the cookie. A client that ignores the delete sends it again.
    req.state.jar.set('kgc_google_nonce', cookie);
    expect(await dash.signInWithGoogle(token)).toEqual({
      ok: false,
      error: 'Google sign-in did not work. Try again, or use an emailed code.',
    });

    const used = await db.collection(COLLECTIONS.rateLimits).where('kind', '==', 'dash-google-nonce').get();
    expect(used.size).toBe(1);
    expect(used.docs[0].id).not.toContain(nonce);
    const expires = used.docs[0].get('expiresAt').toMillis() - Date.now();
    expect(expires).toBeGreaterThan(9 * 60_000);
    expect(expires).toBeLessThanOrEqual(10 * 60_000);
  });

  it('a fresh nonce still works after a used one', async () => {
    const first = await dash.issueGoogleNonce();
    expect(await dash.signInWithGoogle(fakeToken(first))).toMatchObject({ ok: true });
    const second = await dash.issueGoogleNonce();
    expect(await dash.signInWithGoogle(fakeToken(second))).toMatchObject({ ok: true });
  });

  it('two tries with one nonce at the same moment: only one gets in', async () => {
    const results = await Promise.all([dash.claimGoogleNonce('same-nonce'), dash.claimGoogleNonce('same-nonce')]);
    expect(results.filter(Boolean)).toHaveLength(1);
  });
});

describe('ticket pass code', () => {
  const HOLDER = 'holder@example.com';
  beforeEach(async () => {
    await db.collection(COLLECTIONS.registrations).doc('reg_holder').set({
      eventId: EVENT_ID,
      email: HOLDER,
      name: 'Hol Der',
      status: 'active',
      ticketType: 'Main Conference',
    });
  });

  it('one honest sign-in still works and sets the cookie', async () => {
    expect(await ticket.requestTicketCode(HOLDER)).toEqual({ ok: true, email: HOLDER });
    expect(await ticket.verifyTicketCode(HOLDER, lastCode(HOLDER))).toEqual({ ok: true });
    expect(req.state.jar.has(ticket.TICKET_PASS_COOKIE)).toBe(true);
  });

  it('brute force locks the address after ten wrong codes across codes', async () => {
    let locked = false;
    let guesses = 0;
    for (let round = 0; round < 6 && !locked; round += 1) {
      await db.collection(COLLECTIONS.ticketSignInCodes).doc(HOLDER).update({ sentAt: new Date(0) }).catch(() => {});
      await ticket.requestTicketCode(HOLDER);
      const real = lastCode(HOLDER);
      for (let i = 0; i < 5; i += 1) {
        const r = await ticket.verifyTicketCode(HOLDER, wrongCode(real));
        if (!r.ok && r.error.startsWith('Too many wrong codes')) {
          locked = true;
          break;
        }
        guesses += 1;
      }
    }
    expect(locked).toBe(true);
    expect(guesses).toBe(10);
  });

  it('cannot mail-bomb a holder: five codes an hour', async () => {
    for (let i = 0; i < 8; i += 1) {
      await db.collection(COLLECTIONS.ticketSignInCodes).doc(HOLDER).update({ sentAt: new Date(0) }).catch(() => {});
      await ticket.requestTicketCode(HOLDER);
    }
    expect(sent.filter((m) => m.to === HOLDER)).toHaveLength(5);
  });

  it('the cap answers the same for a stranger, so it does not reveal who holds a ticket', async () => {
    const answers: string[] = [];
    for (const who of [HOLDER, 'stranger@example.com']) {
      for (let i = 0; i < 6; i += 1) {
        await db.collection(COLLECTIONS.ticketSignInCodes).doc(who).update({ sentAt: new Date(0) }).catch(() => {});
        const r = await ticket.requestTicketCode(who);
        if (i === 5) answers.push(JSON.stringify(r).replace(who, 'X'));
      }
    }
    expect(answers[0]).toBe(answers[1]);
  });
});

// ── Blog editor (T263 P1) ───────────────────────────────────────────────────

describe('blog sign-in code', () => {
  const EDITOR = 'editor@example.com';

  it('one honest sign-in still works', async () => {
    expect(await blog.requestCode(EDITOR)).toEqual({ ok: true, email: EDITOR });
    expect(await blog.verifyCode(EDITOR, lastCode(EDITOR))).toEqual({ ok: true });
  });

  it('brute force locks the address after ten wrong codes across codes', async () => {
    let locked = false;
    let guesses = 0;
    for (let round = 0; round < 6 && !locked; round += 1) {
      await db.collection(COLLECTIONS.blogSignInCodes).doc(EDITOR).update({ sentAt: new Date(0) }).catch(() => {});
      const asked = await blog.requestCode(EDITOR);
      if (!asked.ok) {
        locked = asked.error.startsWith('Too many wrong codes');
        break;
      }
      const real = lastCode(EDITOR);
      for (let i = 0; i < 6; i += 1) {
        const r = await blog.verifyCode(EDITOR, wrongCode(real));
        if (!r.ok && r.error.startsWith('Too many wrong codes')) {
          locked = true;
          break;
        }
        if (i < 5) guesses += 1;
      }
    }
    expect(locked).toBe(true);
    expect(guesses).toBe(10);
  });
});

// ── App OTP daily cap (T263 P2) ─────────────────────────────────────────────

describe('app sign-in code', () => {
  it('fifteen codes a day per address, even spread over the hours', async () => {
    const email = 'attendee@example.com';
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      let ok = 0;
      const start = Date.now();
      for (let i = 0; i < 20; i += 1) {
        vi.setSystemTime(start + i * 61 * 60_000); // a new hour each time
        if ((await requestOtp(db, email, '203.0.113.9')).ok) ok += 1;
      }
      // 20 hours: the hourly cap never binds, the daily one stops it at 15.
      expect(ok).toBe(15);
    } finally {
      vi.useRealTimers();
    }
  });

  it('one honest request still works', async () => {
    expect(await requestOtp(db, 'one@example.com', '203.0.113.9')).toEqual({ ok: true });
  });

  /** Puts an IP's counter at `count` in the current window, without the calls. */
  async function fillIp(kind: 'requestOtp' | 'verifyOtp', ip: string, count: number) {
    const now = new Date();
    await db.collection(COLLECTIONS.rateLimits).doc(ipCounterId(kind, ip)).set({
      kind: `${kind}-ip`,
      count,
      windowStart: now,
      updatedAt: now,
      expiresAt: new Date(now.getTime() + IP_RATE_LIMIT_WINDOW_MINUTES * 60_000),
    });
  }

  // T478: one IP sending 600 code emails used up the 100-a-day Resend plan.
  it('lets one IP ask for 10 codes per 15 minutes, then refuses the 11th', async () => {
    expect(IP_REQUEST_MAX).toBe(10);
    const ip = '198.51.100.7';
    await fillIp('requestOtp', ip, IP_REQUEST_MAX - 1);
    expect(await requestOtp(db, 'number10@example.com', ip)).toEqual({ ok: true });
    expect(await requestOtp(db, 'number11@example.com', ip)).toEqual({ ok: false, reason: 'resource-exhausted' });
    // Nothing stored for the refused address, and another IP is unaffected.
    expect((await db.collection(COLLECTIONS.otpCodes).get()).docs.map((d) => d.data().email)).toEqual([
      'number10@example.com',
    ]);
    expect(await requestOtp(db, 'elsewhere@example.com', '198.51.100.8')).toEqual({ ok: true });
  });

  it('a burst of distinct addresses from one IP sends at most 10 emails', async () => {
    let ok = 0;
    for (let i = 0; i < 30; i += 1) {
      if ((await requestOtp(db, `burst${i}@example.com`, '198.51.100.20')).ok) ok += 1;
    }
    expect(ok).toBe(10);
    expect(sent.filter((m) => m.to.startsWith('burst'))).toHaveLength(10);
  });

  it('SIGN_IN_CODE_IP_MAX raises the per-IP cap for a venue', async () => {
    process.env.SIGN_IN_CODE_IP_MAX = '600';
    try {
      await fillIp('requestOtp', '198.51.100.9', 120);
      expect(await requestOtp(db, 'attendee121@example.com', '198.51.100.9')).toEqual({ ok: true });
    } finally {
      delete process.env.SIGN_IN_CODE_IP_MAX;
    }
  });

  async function fillGlobal(count: number) {
    const now = new Date();
    await db.collection(COLLECTIONS.rateLimits).doc(GLOBAL_CODE_COUNTER_ID).set({
      kind: 'requestOtp-global',
      count,
      windowStart: now,
      updatedAt: now,
      expiresAt: new Date(now.getTime() + 24 * 60 * 60_000),
    });
  }

  it('stops sending code emails at 40 a day across all IPs, with the usual answer, and logs it', async () => {
    expect(SIGN_IN_CODE_DAILY_MAX).toBe(40);
    await fillGlobal(SIGN_IN_CODE_DAILY_MAX - 1);
    expect(await requestOtp(db, 'fortieth@example.com', '192.0.2.50')).toEqual({ ok: true });
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      expect(await requestOtp(db, 'fortyfirst@example.com', '192.0.2.51')).toEqual({
        ok: false,
        reason: 'resource-exhausted',
      });
      expect(log.mock.calls.some((c) => String(c[0]).includes('daily cap'))).toBe(true);
    } finally {
      log.mockRestore();
    }
    expect(sent.map((m) => m.to)).toEqual(['fortieth@example.com']);
    // The refusal used up nothing: neither the IP's nor the address's budget.
    const ipDoc = await db.collection(COLLECTIONS.rateLimits).doc(ipCounterId('requestOtp', '192.0.2.51')).get();
    expect(ipDoc.exists).toBe(false);
  });

  it('the daily code cap answers the same for a ticket holder and a stranger', async () => {
    await fillGlobal(SIGN_IN_CODE_DAILY_MAX);
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const a = await requestOtp(db, 'holder@example.com', '192.0.2.60');
      const b = await requestOtp(db, 'nobody-at-all@example.com', '192.0.2.61');
      expect(a).toEqual(b);
    } finally {
      log.mockRestore();
    }
  });

  it('never blocks a ticket email, even with the code cap used up', async () => {
    await fillGlobal(SIGN_IN_CODE_DAILY_MAX + 100);
    await sendTicketWithdrawn(db, { to: 'holder@example.com', name: 'Holder' });
    expect(sent.map((m) => m.to)).toContain('holder@example.com');
  });

  it('still caps codes per address at five an hour, from any number of IPs', async () => {
    let ok = 0;
    for (let i = 0; i < 8; i += 1) {
      if ((await requestOtp(db, 'one-inbox@example.com', `192.0.2.${i + 1}`)).ok) ok += 1;
    }
    expect(ok).toBe(5);
  });

  it('lets one IP verify 600 codes per 15 minutes, then refuses', async () => {
    expect(IP_VERIFY_MAX).toBe(600);
    const venue = '198.51.100.10';
    await requestOtp(db, 'verify-me@example.com', '192.0.2.200');
    const code = lastCode('verify-me@example.com');
    await fillIp('verifyOtp', venue, IP_VERIFY_MAX);
    expect(await consumeSignInCode(db, 'verify-me@example.com', code, venue)).toEqual({
      ok: false,
      reason: 'resource-exhausted',
    });
    await fillIp('verifyOtp', venue, IP_VERIFY_MAX - 1);
    expect(await consumeSignInCode(db, 'verify-me@example.com', code, venue)).toEqual({
      ok: true,
      email: 'verify-me@example.com',
    });
  });

  // T459: a TTL policy on `expiresAt` sweeps both collections.
  it('every rate-limit and code document it writes carries a future expiresAt', async () => {
    const before = Date.now();
    await requestOtp(db, 'ttl@example.com', '192.0.2.77');
    await consumeSignInCode(db, 'ttl@example.com', '000000', '192.0.2.77');
    const docs = [
      ...(await db.collection(COLLECTIONS.rateLimits).get()).docs,
      ...(await db.collection(COLLECTIONS.otpCodes).get()).docs,
    ];
    // Per-address hour and day, the request IP, the verify IP, the global
    // daily code-email counter (T478), and the code.
    expect(docs.length).toBe(6);
    for (const d of docs) {
      const at = d.get('expiresAt') as { toMillis(): number } | undefined;
      expect(at, d.ref.path).toBeDefined();
      expect(typeof at!.toMillis, d.ref.path).toBe('function');
      expect(at!.toMillis(), d.ref.path).toBeGreaterThan(before);
    }
  });
});

// ── CFP form relay (T261 #1, T263) ──────────────────────────────────────────

describe('CFP submit form', () => {
  beforeEach(async () => {
    const now = Date.now();
    await db.collection(COLLECTIONS.calls).doc('kgc-2027-abstracts').set({
      eventId: EVENT_ID,
      title: 'Call for Abstracts',
      instructions: 'Tell us what the work is.',
      status: 'published',
      timeZone: 'America/New_York',
      opensAtLocal: '2027-01-01T09:00',
      closesAtLocal: '2027-03-31T23:59',
      opensAt: new Date(now - 3_600_000),
      closesAt: new Date(now + 3_600_000),
      sessionTypes: ['talk', 'workshop'],
      trackIds: [],
      form: [],
      formVersion: 1,
      priorVersions: [],
      blindReview: 'single-blind',
      reviewsPerSubmission: 3,
      reminderDaysBefore: [7, 1],
    });
  });

  const draft = (email: string) => {
    const f = new FormData();
    f.set('callId', 'kgc-2027-abstracts');
    f.set('title', 'Buy cheap pills at evil.example');
    f.set('authorName', 'Victim');
    f.set('authorEmail', email);
    return f;
  };
  const save = async (f: FormData) => {
    try {
      return await submitAction({}, f);
    } catch (e) {
      return { redirect: (e as { url?: string }).url };
    }
  };

  it('T261\'s flood: six draft saves to one victim send one email, not six', async () => {
    for (let i = 0; i < 6; i += 1) {
      const r = await save(draft('victim@example.test'));
      expect(r).toHaveProperty('redirect');
    }
    expect(sent.filter((m) => m.to === 'victim@example.test')).toHaveLength(1);
  });

  it('caps saves per author address and per IP', async () => {
    let saved = 0;
    for (let i = 0; i < 12; i += 1) if ('redirect' in (await save(draft('victim2@example.test')))) saved += 1;
    expect(saved).toBe(10);

    let fromOneIp = 0;
    for (let i = 0; i < 35; i += 1) {
      req.state.xff = `9.9.9.${i}, 198.51.100.77`; // spoofed first hop, same real IP
      if ('redirect' in (await save(draft(`v${i}@example.test`)))) fromOneIp += 1;
    }
    expect(fromOneIp).toBe(30);
  });

  it('one honest draft saves and mails its link', async () => {
    const r = await save(draft('author@example.org'));
    expect((r as { redirect?: string }).redirect).toMatch(/^\/submit\/token\//);
    expect(sent.filter((m) => m.to === 'author@example.org')).toHaveLength(1);
  });
});

// ── Invoice form (T257 #1, T263) ────────────────────────────────────────────

describe('invoice form', () => {
  beforeEach(async () => {
    await db.collection(COLLECTIONS.ticketTypes).doc('main-conference').set({
      eventId: EVENT_ID,
      name: 'Main Conference',
      priceCents: 10_000,
      currency: 'usd',
      quantityTotal: 100,
      quantitySold: 0,
    });
  });

  const form = (billingEmail: string) => {
    const f = new FormData();
    f.set('company', 'Acme Corporation');
    f.set('billingEmail', billingEmail);
    f.set('addressLine1', '1 Main St');
    f.set('city', 'New York');
    f.set('state', 'NY');
    f.set('postalCode', '10018');
    f.set('country', 'US');
    f.set('netDays', '30');
    f.append('seatName', 'Ada Lovelace');
    f.append('seatEmail', 'ada@acme.example');
    f.append('seatTier', 'main-conference');
    return f;
  };
  const submit = async (f: FormData) => {
    try {
      return await requestInvoice({}, f);
    } catch (e) {
      return { redirect: (e as { url?: string }).url };
    }
  };

  it('one honest request raises one invoice', async () => {
    const r = await submit(form('ap@acme.example'));
    expect(r).toEqual({ redirect: 'https://invoice.stripe.com/i/x' });
    expect(inv.raised).toHaveLength(1);
  });

  it('T257\'s flood (12 submits, one billing email) raises three', async () => {
    for (let i = 0; i < 12; i += 1) await submit(form('sponsor-ap@example.com'));
    expect(inv.raised).toHaveLength(3);
  });

  it('cycling billing emails from one connection stops at the checkout IP limit', async () => {
    for (let i = 0; i < 15; i += 1) {
      req.state.xff = `5.5.5.${i}, 198.51.100.50`; // spoofed first hop, same real IP
      await submit(form(`ap${i}@example.com`));
    }
    expect(inv.raised).toHaveLength(10);
  });
});

import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { Firestore } from 'firebase-admin/firestore';
import {
  EMPTY_CONFIRMATION_WORDING,
  WORDING_LIMITS,
  activeConfirmationWording,
  checkConfirmationWording,
  fillWordingHtml,
  fillWordingText,
  readConfirmationWordingDoc,
  usableWording,
  type ConfirmationWording,
} from './confirmation-wording.js';
import { inviteForCode, purchaseConfirmationMessage, savedConfirmationWording, sendPurchaseConfirmation } from './email.js';

/**
 * The organizer's wording on the ticket confirmation (T515): what the form
 * accepts, how placeholders fill, that nothing typed can turn into markup, and
 * that the locked parts are in every email whatever is typed.
 */

const ORDER_URL = 'https://www.knowledgegraph.tech/order/tok';
const base = {
  to: 'ada@example.com',
  name: 'Ada Nakamura',
  ticketType: 'Main Conference',
  amountCents: 79900,
  currency: 'usd',
  orderUrl: ORDER_URL,
};
const vars = { firstName: 'Ada', eventName: 'Knowledge Graph Conference 2027', ticketType: 'Main Conference' };
const wording = (over: Partial<ConfirmationWording> = {}): ConfirmationWording => ({ ...EMPTY_CONFIRMATION_WORDING, ...over });
const hash = (m: { subject: string; html: string; text: string }) =>
  createHash('sha256').update(JSON.stringify(m)).digest('hex');

/** The parts no wording can remove, in HTML and in text. */
function expectLocked(m: { html: string; text: string }) {
  expect(m.html).toContain(`href="${ORDER_URL}"`);
  expect(m.html).toContain('View your ticket');
  expect(m.html).toContain('$799');
  expect(m.html).toContain('Main Conference');
  expect(m.html).toContain('Your badge QR code is in the KGC app.');
  expect(m.html).toContain('Jay Conference Bryant Park, New York');
  expect(m.html).toContain('Questions? Reply to this email');
  expect(m.text).toContain(`View your ticket: ${ORDER_URL}`);
  expect(m.text).toContain('Paid:          $799');
  expect(m.text).toContain('Ticket:        Main Conference');
  expect(m.text).toContain('Your badge QR code is in the KGC app.');
  expect(m.text).toContain('3-7 May 2027, Jay Conference Bryant Park, New York.');
  expect(m.text).toContain('Questions? Reply to this email');
}

describe('placeholders', () => {
  it('fills {firstName}, {eventName} and {ticketType}', () => {
    expect(fillWordingText('Hi {firstName}, see you at {eventName} with your {ticketType} pass.', vars)).toBe(
      'Hi Ada, see you at Knowledge Graph Conference 2027 with your Main Conference pass.',
    );
  });

  it('reads well with no first name', () => {
    const none = { ...vars, firstName: '' };
    expect(fillWordingText('Hi {firstName}, welcome.', none)).toBe('Hi, welcome.');
    expect(fillWordingText('{firstName}, welcome.', none)).toBe('welcome.');
  });

  it('fills once, so a value holding a placeholder is not filled again', () => {
    expect(fillWordingText('{ticketType}', { ...vars, ticketType: '{firstName}' })).toBe('{firstName}');
  });

  it('refuses unknown tokens and stray braces with a clear message', () => {
    expect(checkConfirmationWording(wording({ intro: 'Hi {first_name} and {name}' }))).toEqual([
      'The intro uses {first_name}, {name}, which are not placeholders. Use {firstName}, {eventName} or {ticketType}.',
    ]);
    expect(checkConfirmationWording(wording({ subject: 'Your {ticket}' }))).toEqual([
      'The subject uses {ticket}, which is not a placeholder. Use {firstName}, {eventName} or {ticketType}.',
    ]);
    expect(checkConfirmationWording(wording({ heading: 'Hi {firstName' }))[0]).toMatch(/a \{ or \} on its own/);
    expect(checkConfirmationWording(wording({ signOff: '{FirstName}' }))[0]).toMatch(/\{FirstName\}, which is not a placeholder/);
    expect(checkConfirmationWording(wording({ intro: 'Hi {firstName}, {eventName}: {ticketType}' }))).toEqual([]);
  });
});

describe('the form checks', () => {
  it('accepts blank wording and each field alone', () => {
    expect(checkConfirmationWording(EMPTY_CONFIRMATION_WORDING)).toEqual([]);
    expect(checkConfirmationWording(wording({ subject: 'Your ticket' }))).toEqual([]);
    expect(checkConfirmationWording(wording({ signOff: 'See you in May,\nThe KGC team' }))).toEqual([]);
  });

  it('holds each field to its length', () => {
    for (const [field, max] of Object.entries(WORDING_LIMITS) as [keyof ConfirmationWording, number][]) {
      expect(checkConfirmationWording(wording({ [field]: 'a'.repeat(max) }))).toEqual([]);
      expect(checkConfirmationWording(wording({ [field]: 'a'.repeat(max + 1) }))[0]).toMatch(new RegExp(`Keep it to ${max}\\.`));
    }
    expect(WORDING_LIMITS).toEqual({ subject: 120, heading: 120, intro: 1500, signOff: 300 });
  });

  it('refuses HTML and script', () => {
    for (const bad of ['<b>Hi</b>', '<script>alert(1)</script>', 'a </p> b', '<!-- x -->', '<img src=x onerror=alert(1)>', '< a href="x">']) {
      expect(checkConfirmationWording(wording({ intro: bad }))[0], bad).toMatch(/has HTML in it/);
    }
    expect(checkConfirmationWording(wording({ intro: '3 < 4 and 5 > 2' }))).toEqual([]);
  });

  it('keeps paragraph breaks in the intro and sign-off, and makes the subject and heading one line', () => {
    expect(usableWording(wording({ intro: 'One\r\n\r\n\r\n\r\nTwo\nthree  ', subject: 'A\nB\tC' }))).toEqual(
      wording({ intro: 'One\n\nTwo\nthree', subject: 'A B C' }),
    );
  });
});

describe('what the email may use', () => {
  it('drops a hand-edited field that would not pass, and keeps the rest', () => {
    expect(activeConfirmationWording({ subject: '<b>x</b>', heading: 'Welcome', intro: 'x'.repeat(2000), signOff: 5 })).toEqual(
      wording({ heading: 'Welcome' }),
    );
  });

  it('is null for blank, missing or broken documents', () => {
    expect(activeConfirmationWording(undefined)).toBeNull();
    expect(activeConfirmationWording('x')).toBeNull();
    expect(activeConfirmationWording({ subject: '  ', heading: '' })).toBeNull();
    expect(readConfirmationWordingDoc({ subject: 7 })).toEqual(EMPTY_CONFIRMATION_WORDING);
  });
});

describe('the ticket confirmation with wording', () => {
  it('is byte for byte today\'s email when the wording is blank', () => {
    const before = purchaseConfirmationMessage(base, null);
    expect(hash(purchaseConfirmationMessage(base, null, null, EMPTY_CONFIRMATION_WORDING))).toBe(hash(before));
    expect(hash(purchaseConfirmationMessage(base, null, null, wording({ intro: '   ' })))).toBe(hash(before));
    const invite = inviteForCode('ABC123', ORDER_URL, base.name);
    expect(hash(purchaseConfirmationMessage(base, invite, null, null))).toBe(hash(purchaseConfirmationMessage(base, invite)));
  });

  it('uses each part in the HTML and the text', () => {
    const m = purchaseConfirmationMessage(
      base,
      null,
      null,
      wording({
        subject: '{eventName}: your {ticketType} ticket',
        heading: 'See you in New York, {firstName}',
        intro: 'Hi {firstName},\nthanks for booking.\n\nThe hotel list is at https://www.knowledgegraph.tech/hotels.',
        signOff: 'See you in May,\nThe KGC team',
      }),
    );
    expect(m.subject).toBe('Knowledge Graph Conference 2027: your Main Conference ticket');
    expect(m.html).toContain('>See you in New York, Ada</h1>');
    expect(m.html).toContain('Hi Ada,<br>thanks for booking.</p>');
    expect(m.html).toContain('<a href="https://www.knowledgegraph.tech/hotels" style="color:#1c2b4a;">https://www.knowledgegraph.tech/hotels</a>.');
    expect(m.html).toContain('See you in May,<br>The KGC team</p>');
    expect(m.html).not.toContain("you're registered. Here are the details.");
    expect(m.text.startsWith('See you in New York, Ada\n\nHi Ada,\nthanks for booking.\n\nThe hotel list is at https://www.knowledgegraph.tech/hotels.\n\nAttendee:')).toBe(true);
    expect(m.text).toContain('See you in May,\nThe KGC team\n\n3-7 May 2027');
    expectLocked(m);
  });

  it('links only https in the intro, and never a link inside a filled-in value', () => {
    const html = fillWordingHtml('A http://x.example and javascript:alert(1) and https://ok.example/a?b=1&c=2), and {firstName}', {
      ...vars,
      firstName: 'https://evil.example',
    }, { link: true });
    expect(html).toContain('<a href="https://ok.example/a?b=1&amp;c=2"');
    expect(html).not.toContain('href="http://x.example');
    expect(html).not.toContain('href="javascript');
    expect(html).not.toContain('href="https://evil.example');
    expect(html.match(/<a /g)?.length).toBe(1);
    expect(html).toContain('https://ok.example/a?b=1&amp;c=2</a>),');
    expect(fillWordingHtml('https://user:pw@evil.example/', vars, { link: true })).not.toContain('<a ');
  });

  it('escapes everything, so hostile input never becomes markup and the locked parts survive', () => {
    const hostile = wording({
      subject: '</title><script>alert(1)</script>',
      heading: '"><img src=x onerror=alert(1)>',
      intro: '<a href="https://evil.example">Click</a> </table></td></tr></table><!--',
      signOff: '<style>*{display:none}</style>',
    });
    // The email builder escapes even words that would fail the form's checks.
    const m = purchaseConfirmationMessage(base, null, null, hostile);
    expect(m.html).not.toMatch(/<script|<img src=x|<style>|<!--|<a href="https:\/\/evil/);
    expectLocked(m);
    // And words straight from a name.
    const named = purchaseConfirmationMessage({ ...base, name: '<script>x</script> Nakamura' }, null, null, wording({ intro: 'Hi {firstName}' }));
    expect(named.html).not.toContain('<script>x');
    expectLocked({ html: named.html.replace(/<script>x<\/script> Nakamura/, ''), text: named.text });

    // Filled-in values are escaped in the HTML.
    expect(fillWordingHtml('{ticketType}', { ...vars, ticketType: '<b>VIP</b> & "co"' })).toBe('&lt;b&gt;VIP&lt;/b&gt; &amp; &quot;co&quot;');
  });

  it('keeps the subject to one line even when a value has a line break in it', () => {
    const m = purchaseConfirmationMessage({ ...base, ticketType: 'Main\r\nBcc: x@evil.example' }, null, null, wording({ subject: 'Your {ticketType}' }));
    // `send` makes every subject one header line; the builder never adds a break of its own.
    expect(m.subject).toBe('Your Main\r\nBcc: x@evil.example');
  });

  it('falls back to the built-in subject when the wording fills to nothing', () => {
    const m = purchaseConfirmationMessage({ ...base, name: '' }, null, null, wording({ subject: '{firstName}' }));
    expect(m.subject).toBe('Your Knowledge Graph Conference ticket: Main Conference');
  });

  it('greys the locked parts in the preview only', () => {
    const preview = purchaseConfirmationMessage(base, null, null, null, { markLocked: true });
    expect(preview.html.match(/Always included/g)?.length).toBe(2);
    expect(purchaseConfirmationMessage(base, null).html).not.toContain('Always included');
    expect(preview.text).toBe(purchaseConfirmationMessage(base, null).text);
  });
});

describe('sending with the saved wording', () => {
  function storeWith(docs: Record<string, Record<string, unknown> | undefined>, opts: { fail?: string; hang?: string } = {}) {
    const reads: string[] = [];
    const ref = (coll: string, id: string) => ({
      id,
      get: async () => {
        reads.push(`${coll}/${id}`);
        if (opts.fail === id) throw new Error('permission denied');
        if (opts.hang === id) await new Promise(() => {});
        const d = coll === 'settings' ? docs[id] : undefined;
        return { exists: Boolean(d), data: () => d };
      },
      set: async () => {},
    });
    let n = 0;
    const store = {
      collection: (coll: string) => ({ doc: (id?: string) => ref(coll, id ?? `r${++n}`) }),
      batch: () => {
        const b = { set: () => b, commit: async () => {} };
        return b;
      },
    } as unknown as Firestore;
    return { store, reads };
  }

  async function capture(run: () => Promise<unknown>, env: Record<string, string> = {}) {
    const dir = mkdtempSync(path.join(tmpdir(), 't515-'));
    vi.stubEnv('EMAIL_CAPTURE_DIR', dir);
    vi.stubEnv('RESEND_API_KEY', '');
    vi.stubEnv('NODE_ENV', 'test');
    for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
    try {
      await run();
    } finally {
      vi.unstubAllEnvs();
    }
    return readdirSync(dir).map((f) => JSON.parse(readFileSync(path.join(dir, f), 'utf8')) as { subject: string; html: string; text: string });
  }

  const input = { ...base, claimCode: '', referralCode: null };
  const saved = { subject: 'Welcome to {eventName}', heading: '', intro: 'Thanks {firstName}.', signOff: 'The KGC team' };

  it('uses the saved wording in the real confirmation, HTML and text', async () => {
    const s = storeWith({ confirmationWording: saved });
    const [m] = await capture(() => sendPurchaseConfirmation(s.store, input));
    expect(s.reads).toContain('settings/confirmationWording');
    expect(m.subject).toBe('Welcome to Knowledge Graph Conference 2027');
    expect(m.html).toContain('Thanks Ada.');
    expect(m.text.startsWith('Thanks Ada.\n')).toBe(true);
    expect(m.text).toContain('\nThe KGC team\n');
    expectLocked(m);
  });

  it('sends the built-in text when the read fails, and logs it', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const s = storeWith({ confirmationWording: saved }, { fail: 'confirmationWording' });
    const [m] = await capture(() => sendPurchaseConfirmation(s.store, input));
    expect(hash({ subject: m.subject, html: m.html, text: m.text })).toBe(hash(purchaseConfirmationMessage(base, null)));
    expect(err.mock.calls.some((c) => String(c[0]).includes('could not read the confirmation wording'))).toBe(true);
    err.mockRestore();
  });

  it('does not wait on a read that never answers', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const s = storeWith({}, { hang: 'confirmationWording' });
    const started = Date.now();
    const [m] = await capture(() => sendPurchaseConfirmation(s.store, input), { CONFIRMATION_WORDING_TIMEOUT_MS: '50' });
    expect(Date.now() - started).toBeLessThan(2000);
    expect(m.subject).toBe('Your Knowledge Graph Conference ticket: Main Conference');
    err.mockRestore();
    vi.stubEnv('CONFIRMATION_WORDING_TIMEOUT_MS', '50');
    expect(await savedConfirmationWording(storeWith({}, { hang: 'confirmationWording' }).store)).toBeNull();
    vi.unstubAllEnvs();
  });

  it('sends a test with the words given, not the saved ones', async () => {
    const s = storeWith({ confirmationWording: saved });
    const [m] = await capture(() =>
      sendPurchaseConfirmation(s.store, { ...input, wording: wording({ intro: 'Draft words' }), test: true, actor: 'ada@example.com' }),
    );
    expect(s.reads).not.toContain('settings/confirmationWording');
    expect(m.subject).toBe('[Test] Your Knowledge Graph Conference ticket: Main Conference');
    expect(m.html).toContain('Draft words');
    expect(m.html).not.toContain('Thanks Ada.');
  });
});

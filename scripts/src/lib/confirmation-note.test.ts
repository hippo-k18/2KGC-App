import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { Firestore } from 'firebase-admin/firestore';
import {
  NOTE_LABEL_MAX,
  NOTE_MESSAGE_MAX,
  activeConfirmationNote,
  checkConfirmationNote,
  cleanMessage,
  isAllowedButtonUrl,
  noteButtonHref,
  personalMerchHref,
  readConfirmationNoteDoc,
  usableNote,
} from './confirmation-note.js';
import { inviteForCode, purchaseConfirmationMessage, savedConfirmationNote, sendPurchaseConfirmation } from './email.js';

/**
 * The organizer's note on the ticket confirmation (T474): what the form
 * accepts, what the email renders, and that with no note the email is
 * byte-for-byte the one sent before the note existed.
 */

const ORDER_URL = 'https://www.knowledgegraph.tech/order/tok';
const base = {
  to: 'ada@example.com',
  name: 'Ada <b>Nakamura</b>',
  ticketType: 'Main Conference',
  amountCents: 79900,
  currency: 'usd',
  orderUrl: ORDER_URL,
};
const hash = (m: { subject: string; html: string; text: string }) =>
  createHash('sha256').update(JSON.stringify(m)).digest('hex');

const settings = (over: Partial<Parameters<typeof checkConfirmationNote>[0]> = {}) => ({
  enabled: true,
  message: 'Merch is open.',
  buttonLabel: 'Shop merch',
  buttonUrl: '/tickets/merch',
  ...over,
});

describe('button links', () => {
  it('accepts https links and paths on the website', () => {
    expect(isAllowedButtonUrl('https://www.knowledgegraph.tech/tickets/merch')).toBe(true);
    expect(isAllowedButtonUrl('https://example.org/a?b=1&c=2#d')).toBe(true);
    expect(isAllowedButtonUrl('/tickets/merch')).toBe(true);
    expect(isAllowedButtonUrl('/')).toBe(true);
  });

  it('refuses every other scheme and anything a browser reads as another site', () => {
    for (const bad of [
      'javascript:alert(1)',
      'JavaScript:alert(1)',
      ' javascript:alert(1)',
      'data:text/html,<script>alert(1)</script>',
      'http://www.knowledgegraph.tech/tickets',
      'mailto:a@b.c',
      'vbscript:x',
      '//evil.example/x',
      '/\\evil.example',
      '\\\\evil.example',
      'tickets/merch',
      'www.knowledgegraph.tech/tickets',
      'https://user:pw@evil.example/',
      'https://www.knowledgegraph.tech/a b',
      'https://www.knowledgegraph.tech/a\nb',
      '/a\tb',
      'https://',
      `https://example.org/${'a'.repeat(600)}`,
    ]) {
      expect(isAllowedButtonUrl(bad), bad).toBe(false);
    }
  });

  it('resolves a path against the site the ticket link is on', () => {
    expect(noteButtonHref('/tickets/merch', 'https://www.knowledgegraph.tech')).toBe(
      'https://www.knowledgegraph.tech/tickets/merch',
    );
    expect(noteButtonHref('/tickets/merch', 'http://localhost:3200')).toBe('http://localhost:3200/tickets/merch');
  });
});

describe('the form checks', () => {
  it('passes a full note, a message alone and a button alone', () => {
    expect(checkConfirmationNote(settings())).toEqual([]);
    expect(checkConfirmationNote(settings({ buttonLabel: '', buttonUrl: '' }))).toEqual([]);
    expect(checkConfirmationNote(settings({ message: '' }))).toEqual([]);
  });

  it('lets a switched-off note be empty, but not a switched-on one', () => {
    expect(checkConfirmationNote({ enabled: false, message: '', buttonLabel: '', buttonUrl: '' })).toEqual([]);
    expect(checkConfirmationNote({ enabled: true, message: ' ', buttonLabel: '', buttonUrl: '' })).toEqual([
      'Add a message or a button, or switch it off.',
    ]);
  });

  it('wants both halves of a button and a safe link', () => {
    expect(checkConfirmationNote(settings({ buttonUrl: '' }))).toEqual(['Add a link for the button, or clear the button text.']);
    expect(checkConfirmationNote(settings({ buttonLabel: '' }))).toEqual(['Add text for the button, or clear the link.']);
    expect(checkConfirmationNote(settings({ buttonUrl: 'javascript:alert(1)' }))).toEqual([
      'The link must start with https:// or be a page on our website, such as /tickets/merch.',
    ]);
  });

  it('caps the message and the button text', () => {
    expect(checkConfirmationNote(settings({ message: 'a'.repeat(NOTE_MESSAGE_MAX) }))).toEqual([]);
    expect(checkConfirmationNote(settings({ message: 'a'.repeat(NOTE_MESSAGE_MAX + 1) }))[0]).toMatch(/Keep it to 1500/);
    expect(checkConfirmationNote(settings({ buttonLabel: 'a'.repeat(NOTE_LABEL_MAX + 1) }))[0]).toMatch(/Keep it to 40/);
  });

  it('has no em dashes in what it says', () => {
    const all = [
      ...checkConfirmationNote(settings({ message: 'a'.repeat(NOTE_MESSAGE_MAX + 1), buttonLabel: 'a'.repeat(50), buttonUrl: 'x' })),
      ...checkConfirmationNote({ enabled: true, message: '', buttonLabel: '', buttonUrl: '' }),
    ];
    for (const line of all) expect(line).not.toContain('—');
  });
});

describe('reading the stored document', () => {
  it('is off unless enabled is exactly true', () => {
    expect(activeConfirmationNote(undefined)).toBeNull();
    expect(activeConfirmationNote({ enabled: 'yes', message: 'Hi' })).toBeNull();
    expect(activeConfirmationNote({ enabled: false, message: 'Hi' })).toBeNull();
    expect(activeConfirmationNote({ enabled: true, message: 'Hi' })).toEqual({ message: 'Hi', buttonLabel: '', buttonUrl: '' });
  });

  it('is null when on but empty, and drops a button with a bad link', () => {
    expect(activeConfirmationNote({ enabled: true, message: '  ', buttonLabel: '', buttonUrl: '' })).toBeNull();
    expect(activeConfirmationNote({ enabled: true, message: '', buttonLabel: 'Go', buttonUrl: 'javascript:x' })).toBeNull();
    expect(activeConfirmationNote({ enabled: true, message: 'Hi', buttonLabel: 'Go', buttonUrl: 'javascript:x' })).toEqual({
      message: 'Hi',
      buttonLabel: '',
      buttonUrl: '',
    });
  });

  it('reads every field as a string for the form', () => {
    expect(readConfirmationNoteDoc({ enabled: true, message: 5 })).toEqual({ enabled: true, message: '', buttonLabel: '', buttonUrl: '' });
  });

  it('cleans line breaks and control characters', () => {
    expect(cleanMessage('a\r\nb\u0007\n\n\n\nc  \n')).toBe('a\nb\n\nc');
    expect(usableNote({ message: '', buttonLabel: ' Shop\nnow ', buttonUrl: '/x' })).toEqual({ message: '', buttonLabel: 'Shop now', buttonUrl: '/x' });
  });

  it('falls back to no note when the settings cannot be read', async () => {
    const broken = { collection: () => { throw new Error('offline'); } } as unknown as Firestore;
    expect(await savedConfirmationNote(broken)).toBeNull();
    const off = {
      collection: () => ({ doc: () => ({ get: async () => ({ data: () => ({ enabled: false, message: 'Hi' }) }) }) }),
    } as unknown as Firestore;
    expect(await savedConfirmationNote(off)).toBeNull();
  });
});

describe('the ticket confirmation with a note', () => {
  /*
   * Hashes of the email as built by origin/audit-fixes-2026-09-19 (b4c4c490),
   * before the note existed, with WEB_PUBLIC_ORIGIN unset. With no note the
   * output must not change by a single byte.
   */
  const BEFORE = {
    plain: 'eb32d0f704de619e26c1a23aae7443427c17fb49b8bf2f8550ef72556a3ba1ad',
    invite: '2c9cfb0dd7332675a189b215547f7da5ad4e71ce6b4a0a1aae5b85fa0346b933',
    merch: '6a00a7fd9c25fe1ca50c18ee53ab268871c437ab5c7cd1139112544d8b846043',
  };
  const invite = () => inviteForCode('SAMPLE1', ORDER_URL, base.name);
  const merchInput = { ...base, name: '', merch: [{ itemId: 'socks', name: 'KGC socks', quantity: 2, unitPriceCents: 1500 }] };

  it('is byte-for-byte unchanged with no note, an empty one, or one switched off', () => {
    const empty = { message: '  ', buttonLabel: '', buttonUrl: '' };
    const offNote = activeConfirmationNote({ enabled: false, message: 'Hi', buttonLabel: 'Go', buttonUrl: '/x' });
    for (const note of [undefined, null, empty, offNote]) {
      expect(hash(purchaseConfirmationMessage(base, null, note))).toBe(BEFORE.plain);
      expect(hash(purchaseConfirmationMessage(base, invite(), note))).toBe(BEFORE.invite);
      expect(hash(purchaseConfirmationMessage(merchInput, null, note))).toBe(BEFORE.merch);
    }
  });

  it('puts the message and button in one block, after the ticket and before Bring your team', () => {
    const note = { message: 'Merch is open.\nSocks and shirts.\n\nPick up at the desk.', buttonLabel: 'Shop merch', buttonUrl: '/tickets/merch' };
    const m = purchaseConfirmationMessage(base, invite(), note);
    const block = m.html.indexOf('background:#f4f6fa');
    expect(block).toBeGreaterThan(m.html.indexOf('View your ticket'));
    expect(block).toBeGreaterThan(m.html.indexOf('Keep this link private'));
    expect(block).toBeLessThan(m.html.indexOf('Bring your team'));
    expect(m.html).toContain('Merch is open.<br>Socks and shirts.</p>');
    expect(m.html).toContain('>Pick up at the desk.</p>');
    // The buyer's own merch page, carrying their ticket token (T582).
    expect(m.html).toContain('href="https://www.knowledgegraph.tech/tickets/merch?t=tok"');
    expect(m.html).toContain('>Shop merch</a>');

    const t = m.text;
    expect(t).toContain('your ticket.\n\nMerch is open.\nSocks and shirts.\n\nPick up at the desk.\n\nShop merch: https://www.knowledgegraph.tech/tickets/merch?t=tok\n\nBring your team');
    // Fixed parts are untouched.
    const plain = purchaseConfirmationMessage(base, invite());
    expect(m.subject).toBe(plain.subject);
    expect(m.html.replace(/\n {5}<table role="presentation" width="100%"[^\n]*f4f6fa[^\n]*<\/table>/, '')).toBe(plain.html);
  });

  it('renders a message alone and a button alone', () => {
    const only = purchaseConfirmationMessage(base, null, { message: 'See you in May.', buttonLabel: '', buttonUrl: '' });
    expect(only.html).toContain('See you in May.');
    expect(only.html.match(/<a href=/g)?.length).toBe(purchaseConfirmationMessage(base, null).html.match(/<a href=/g)?.length);
    expect(only.text).toContain('your ticket.\n\nSee you in May.\n\n3-7 May 2027');

    const btn = purchaseConfirmationMessage(base, null, { message: '', buttonLabel: 'Merch', buttonUrl: 'https://shop.example.org/kgc' });
    expect(btn.html).toContain('href="https://shop.example.org/kgc"');
    expect(btn.text).toContain('your ticket.\n\nMerch: https://shop.example.org/kgc\n\n3-7 May 2027');
  });

  it('escapes everything the organizer typed, so no HTML gets in', () => {
    const m = purchaseConfirmationMessage(base, null, {
      message: '<script>alert(1)</script> & <img src=x onerror=alert(1)> "quoted"',
      buttonLabel: '<b>Go</b>"',
      buttonUrl: '/tickets/merch?a=1&b="><script>',
    });
    expect(m.html).not.toContain('<script>');
    expect(m.html).not.toContain('<img src=x');
    expect(m.html).not.toContain('<b>Go');
    expect(m.html).toContain('&lt;script&gt;alert(1)&lt;/script&gt; &amp; &lt;img src=x onerror=alert(1)&gt; &quot;quoted&quot;');
    expect(m.html).toContain('&lt;b&gt;Go&lt;/b&gt;&quot;</a>');
    // The query is URL-encoded by the URL parser and then HTML-escaped: no quote can close the attribute.
    const href = m.html.match(/<a href="([^"]*)" style="display:inline-block;background:#1c2b4a;color:#ffffff;text-decoration:none;padding:11px 22px;border-radius:4px;font-size:15px;font-weight:600;">&lt;b&gt;/)?.[1];
    expect(href).toBe('https://www.knowledgegraph.tech/tickets/merch?a=1&amp;b=%22%3E%3Cscript%3E&amp;t=tok');
  });

  it('never renders a refused link, even if one was stored by hand', () => {
    const m = purchaseConfirmationMessage(base, null, { message: 'Hi', buttonLabel: 'Click', buttonUrl: 'javascript:alert(1)' });
    expect(m.html).not.toContain('javascript:');
    expect(m.html).not.toContain('>Click</a>');
    expect(m.text).not.toContain('javascript:');
  });
});

describe('sending the ticket confirmation', () => {
  /** A store whose `settings/confirmationNote` holds `note`, and which records log writes. */
  function storeWith(note: Record<string, unknown> | undefined) {
    const logged: Record<string, unknown>[] = [];
    const reads: string[] = [];
    const ref = (coll: string, id: string) => ({
      id,
      get: async () => {
        reads.push(`${coll}/${id}`);
        return { exists: Boolean(note), data: () => (coll === 'settings' ? note : undefined) };
      },
      set: async (d: Record<string, unknown>) => {
        if (coll === 'emailLog') logged.push(d);
      },
    });
    let n = 0;
    const store = {
      collection: (coll: string) => ({ doc: (id?: string) => ref(coll, id ?? `r${++n}`) }),
      batch: () => {
        const ops: (() => Promise<void>)[] = [];
        const b = {
          set: (r: { set: (d: Record<string, unknown>) => Promise<void> }, d: Record<string, unknown>) => (ops.push(() => r.set(d)), b),
          commit: async () => { for (const op of ops) await op(); },
        };
        return b;
      },
    } as unknown as Firestore;
    return { store, logged, reads };
  }

  async function capture(run: (dir: string) => Promise<unknown>) {
    const dir = mkdtempSync(path.join(tmpdir(), 't474-'));
    vi.stubEnv('EMAIL_CAPTURE_DIR', dir);
    vi.stubEnv('RESEND_API_KEY', '');
    vi.stubEnv('NODE_ENV', 'test');
    try {
      await run(dir);
    } finally {
      vi.unstubAllEnvs();
    }
    return readdirSync(dir).map((f) => JSON.parse(readFileSync(path.join(dir, f), 'utf8')) as { subject: string; html: string; text: string });
  }

  const input = { ...base, claimCode: '', referralCode: null };

  it('adds the saved note when it is on, and sends today\'s email when it is off', async () => {
    const on = storeWith({ enabled: true, message: 'Merch is open.', buttonLabel: 'Shop merch', buttonUrl: '/tickets/merch' });
    const [withNote] = await capture(() => sendPurchaseConfirmation(on.store, input));
    expect(on.reads).toContain('settings/confirmationNote');
    expect(withNote.html).toContain('Merch is open.');
    expect(withNote.text).toContain('Shop merch: https://www.knowledgegraph.tech/tickets/merch?t=tok');

    const off = storeWith({ enabled: false, message: 'Merch is open.', buttonLabel: 'Shop merch', buttonUrl: '/tickets/merch' });
    const [plain] = await capture(() => sendPurchaseConfirmation(off.store, input));
    expect(hash({ subject: plain.subject, html: plain.html, text: plain.text })).toBe(hash(purchaseConfirmationMessage(base, null)));

    const missing = storeWith(undefined);
    const [none] = await capture(() => sendPurchaseConfirmation(missing.store, input));
    expect(none.html).toBe(purchaseConfirmationMessage(base, null).html);
  });

  it('sends a test with the words given, not the saved ones, marked [Test]', async () => {
    const saved = storeWith({ enabled: true, message: 'Saved words', buttonLabel: '', buttonUrl: '' });
    const [test] = await capture(() =>
      sendPurchaseConfirmation(saved.store, { ...input, note: { message: 'Draft words', buttonLabel: '', buttonUrl: '' }, test: true, actor: 'ada@example.com' }),
    );
    expect(saved.reads).not.toContain('settings/confirmationNote');
    expect(test.subject).toBe('[Test] Your Knowledge Graph Conference ticket: Main Conference');
    expect(test.html).toContain('Draft words');
    expect(test.html).not.toContain('Saved words');
    expect(saved.logged[0]).toMatchObject({ template: 'purchase-confirmation', actor: 'ada@example.com', status: 'sent' });
  });
});

describe('personalMerchHref (T582)', () => {
  const order = 'https://www.knowledgegraph.tech/order/abc.def_1';
  it("turns our plain merch page into the buyer's own", () => {
    expect(personalMerchHref('https://www.knowledgegraph.tech/tickets/merch', order)).toBe(
      'https://www.knowledgegraph.tech/tickets/merch?t=abc.def_1',
    );
    expect(personalMerchHref('https://www.knowledgegraph.tech/tickets/merch/', order)).toBe(
      'https://www.knowledgegraph.tech/tickets/merch/?t=abc.def_1',
    );
    // Typed with the bare domain, or on another of our hosts.
    expect(personalMerchHref('https://knowledgegraph.tech/tickets/merch?utm_source=email', order)).toBe(
      'https://knowledgegraph.tech/tickets/merch?utm_source=email&t=abc.def_1',
    );
    expect(personalMerchHref('http://localhost:3200/tickets/merch', 'http://localhost:3200/order/x%2Fy')).toBe(
      'http://localhost:3200/tickets/merch?t=x%2Fy',
    );
  });

  it('leaves every other link alone', () => {
    for (const href of [
      'https://www.knowledgegraph.tech/tickets',
      'https://www.knowledgegraph.tech/tickets/merchandise',
      'https://shop.example.com/tickets/merch',
      'https://evilknowledgegraph.tech/tickets/merch',
      'https://www.knowledgegraph.tech/tickets/merch?t=someone-else',
    ]) {
      expect(personalMerchHref(href, order)).toBe(href);
    }
    expect(personalMerchHref('https://www.knowledgegraph.tech/tickets/merch', undefined)).toBe(
      'https://www.knowledgegraph.tech/tickets/merch',
    );
    expect(personalMerchHref('https://www.knowledgegraph.tech/tickets/merch', 'https://www.knowledgegraph.tech/tickets')).toBe(
      'https://www.knowledgegraph.tech/tickets/merch',
    );
    expect(personalMerchHref('not a url', order)).toBe('not a url');
  });

  it('gives two buyers two different links from the same button', () => {
    const note = { message: 'Merch is open.', buttonLabel: 'Shop merch', buttonUrl: '/tickets/merch' };
    const a = purchaseConfirmationMessage({ ...base, orderUrl: 'https://www.knowledgegraph.tech/order/tokA' }, null, note);
    const b = purchaseConfirmationMessage({ ...base, orderUrl: 'https://www.knowledgegraph.tech/order/tokB' }, null, note);
    expect(a.html).toContain('/tickets/merch?t=tokA"');
    expect(b.html).toContain('/tickets/merch?t=tokB"');
    expect(a.text).toContain('Shop merch: https://www.knowledgegraph.tech/tickets/merch?t=tokA');
  });
});

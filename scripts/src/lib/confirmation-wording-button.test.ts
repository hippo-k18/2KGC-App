import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  BUTTON_TEXT_MAX,
  BUTTON_URL_MAX,
  EMPTY_CONFIRMATION_WORDING,
  activeConfirmationWording,
  buttonProblems,
  checkConfirmationWording,
  cleanWording,
  readConfirmationWordingDoc,
  usableWording,
  wordingButtonHref,
  wordingButtonHtml,
  wordingButtonText,
  type ConfirmationWording,
} from './confirmation-wording.js';
import { purchaseConfirmationMessage } from './email.js';

/**
 * The optional button under the intro of the ticket confirmation (T534):
 * which links the form takes, that nothing typed becomes markup, and where
 * the button lands in the HTML and the text.
 */

const ORDER_URL = 'https://staging.knowledgegraph.tech/order/tok';
const base = {
  to: 'ada@example.com',
  name: 'Ada Nakamura',
  ticketType: 'Main Conference',
  amountCents: 79900,
  currency: 'usd',
  orderUrl: ORDER_URL,
};
const wording = (over: Partial<ConfirmationWording> = {}): ConfirmationWording => ({ ...EMPTY_CONFIRMATION_WORDING, ...over });
const hash = (m: { subject: string; html: string; text: string }) =>
  createHash('sha256').update(JSON.stringify(m)).digest('hex');
const merch = { buttonText: 'Shop KGC merch', buttonUrl: '/tickets/merch' };

describe('the button link', () => {
  it('takes https addresses and paths on www, and makes paths absolute to www', () => {
    expect(wordingButtonHref('/tickets/merch')).toBe('https://www.knowledgegraph.tech/tickets/merch');
    expect(wordingButtonHref('  /tickets/merch?x=1#top ')).toBe('https://www.knowledgegraph.tech/tickets/merch?x=1#top');
    expect(wordingButtonHref('https://shop.example.com/kgc')).toBe('https://shop.example.com/kgc');
    expect(wordingButtonHref('HTTPS://www.knowledgegraph.tech/learn')).toBe('https://www.knowledgegraph.tech/learn');
  });

  it('refuses every other scheme, protocol-relative and backslash tricks, credentials, spaces and long links', () => {
    for (const bad of [
      'javascript:alert(1)',
      'JavaScript:alert(1)',
      ' javascript:alert(document.cookie)',
      'java\tscript:alert(1)',
      'data:text/html,<script>alert(1)</script>',
      'data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==',
      'vbscript:msgbox(1)',
      'http://www.knowledgegraph.tech/tickets/merch',
      'mailto:a@example.com',
      'ftp://example.com/x',
      '//evil.example/x',
      '/\\evil.example',
      '\\\\evil.example',
      'tickets/merch',
      'www.knowledgegraph.tech/tickets/merch',
      'https://user:pw@evil.example/',
      'https://evil.example/a b',
      `https://example.com/${'a'.repeat(BUTTON_URL_MAX)}`,
    ]) {
      expect(wordingButtonHref(bad), bad).toBeNull();
    }
  });

  it('keeps a quote in a path from breaking out of the attribute', () => {
    const html = wordingButtonHtml({ buttonText: 'Go', buttonUrl: "/a'b\"c<d>" });
    expect(html).toContain('href="https://www.knowledgegraph.tech/a');
    expect(html).not.toMatch(/href="[^"]*"[^ >]/);
    expect(html).not.toContain('<d>');
    expect(html).not.toContain("a'b");
    // An attribute break-out in a full address is percent-encoded by the URL parser.
    expect(wordingButtonHtml({ buttonText: 'Go', buttonUrl: 'https://evil.example/"onmouseover="alert(1)' })).toContain(
      'href="https://evil.example/%22onmouseover=%22alert(1)"',
    );
  });
});

describe('the form checks for the button', () => {
  it('accepts no button, and a full button', () => {
    expect(checkConfirmationWording(wording())).toEqual([]);
    expect(checkConfirmationWording(wording(merch))).toEqual([]);
    expect(checkConfirmationWording(wording({ buttonText: 'x'.repeat(BUTTON_TEXT_MAX), buttonUrl: 'https://example.com/' }))).toEqual([]);
    expect(buttonProblems({ buttonText: '  ', buttonUrl: '  ' })).toEqual({});
  });

  it('puts an inline error on the blank half when only one is filled', () => {
    expect(buttonProblems({ buttonText: 'Shop', buttonUrl: '' })).toEqual({
      buttonUrl: 'Add a link for the button, or clear the button text.',
    });
    expect(buttonProblems({ buttonText: '', buttonUrl: '/tickets/merch' })).toEqual({
      buttonText: 'Add text for the button, or clear the link.',
    });
    expect(checkConfirmationWording(wording({ buttonText: 'Shop' }))).toHaveLength(1);
  });

  it('holds the text to 40 characters and the link to 500', () => {
    expect(buttonProblems({ buttonText: 'x'.repeat(BUTTON_TEXT_MAX + 1), buttonUrl: '/a' }).buttonText).toBe(
      `The button text is ${BUTTON_TEXT_MAX + 1} characters. Keep it to ${BUTTON_TEXT_MAX}.`,
    );
    const long = `/${'a'.repeat(BUTTON_URL_MAX)}`;
    expect(buttonProblems({ buttonText: 'Go', buttonUrl: long }).buttonUrl).toBe(
      `The link is ${long.length} characters. Keep it to ${BUTTON_URL_MAX}.`,
    );
  });

  it('refuses bad links and HTML, script or placeholders in the text', () => {
    expect(buttonProblems({ buttonText: 'Go', buttonUrl: 'javascript:alert(1)' }).buttonUrl).toMatch(/must start with https:\/\//);
    expect(buttonProblems({ buttonText: 'Go', buttonUrl: 'data:text/html,x' }).buttonUrl).toMatch(/must start with https:\/\//);
    expect(buttonProblems({ buttonText: '<script>alert(1)</script>', buttonUrl: '/a' }).buttonText).toMatch(/HTML/);
    expect(buttonProblems({ buttonText: '<img src=x onerror=alert(1)>', buttonUrl: '/a' }).buttonText).toMatch(/HTML/);
    expect(buttonProblems({ buttonText: 'Hi {firstName}', buttonUrl: '/a' }).buttonText).toMatch(/placeholders/);
  });

  it('stores the text on one line and the link trimmed, and clears both when blank', () => {
    expect(cleanWording(wording({ buttonText: ' Shop\n KGC\tmerch ', buttonUrl: ' /tickets/merch ' }))).toMatchObject(merch);
    expect(cleanWording(wording())).toMatchObject({ buttonText: '', buttonUrl: '' });
  });
});

describe('what the email may use', () => {
  it('keeps the button whole or drops it, and keeps the other fields either way', () => {
    expect(usableWording(wording({ intro: 'Hello', ...merch }))).toMatchObject({ intro: 'Hello', ...merch });
    expect(usableWording(wording({ intro: 'Hello', buttonText: 'Shop', buttonUrl: 'javascript:alert(1)' }))).toMatchObject({
      intro: 'Hello',
      buttonText: '',
      buttonUrl: '',
    });
    expect(usableWording(wording({ buttonText: 'Shop' }))).toMatchObject({ buttonText: '', buttonUrl: '' });
  });

  it('reads the button from the saved document, and a button alone is wording', () => {
    expect(readConfirmationWordingDoc({ buttonText: 'Shop', buttonUrl: 5 })).toMatchObject({ buttonText: 'Shop', buttonUrl: '' });
    expect(activeConfirmationWording(merch)).toMatchObject(merch);
    expect(activeConfirmationWording({ buttonText: 'Shop', buttonUrl: 'data:x' })).toBeNull();
  });
});

describe('the ticket confirmation with a button', () => {
  it('draws a bulletproof navy button under the intro, before the order details', () => {
    const m = purchaseConfirmationMessage(base, null, null, wording({ intro: 'Hi {firstName}, merch is open.', ...merch }));
    const button = wordingButtonHtml(merch, ORDER_URL);
    expect(button).toMatch(/^<table role="presentation"[^>]*><tr><td [^>]*bgcolor="#1c2b4a"[^>]*style="background:#1c2b4a;/);
    expect(button).toContain('<a href="https://www.knowledgegraph.tech/tickets/merch?t=tok" target="_blank" rel="noopener" style="display:inline-block;padding:12px 24px;');
    expect(button).toContain('color:#ffffff;text-decoration:none;');
    expect(button).toContain('>Shop KGC merch</a></td></tr></table>');
    const at = m.html.indexOf(button);
    expect(at).toBeGreaterThan(m.html.indexOf('Hi Ada, merch is open.</p>'));
    expect(at).toBeLessThan(m.html.indexOf('>Attendee<'));
    expect(m.html.split(button)).toHaveLength(2);
  });

  it('resolves a path against www even when the ticket link is on another site', () => {
    const m = purchaseConfirmationMessage(base, null, null, wording(merch));
    expect(m.html).toContain('href="https://www.knowledgegraph.tech/tickets/merch?t=tok"');
    expect(m.html).not.toContain('href="https://staging.knowledgegraph.tech/tickets/merch');
  });

  it('adds a plain-text line under the intro', () => {
    const m = purchaseConfirmationMessage(base, null, null, wording({ intro: 'Merch is open.', ...merch }));
    expect(m.text.startsWith('Merch is open.\n\nShop KGC merch: https://www.knowledgegraph.tech/tickets/merch?t=tok\n\nAttendee:')).toBe(true);
    expect(wordingButtonText(merch)).toBe('Shop KGC merch: https://www.knowledgegraph.tech/tickets/merch');
  });

  it('goes under the built-in intro when the intro is blank', () => {
    const m = purchaseConfirmationMessage(base, null, null, wording(merch));
    expect(m.html.indexOf('Shop KGC merch')).toBeGreaterThan(m.html.indexOf("you're registered. Here are the details."));
    expect(m.text).toContain("you're registered for the Knowledge Graph Conference.\n\nShop KGC merch: https://www.knowledgegraph.tech/tickets/merch?t=tok\n\nAttendee:");
  });

  it('is absent, byte for byte, when blank, half filled or refused', () => {
    const plain = hash(purchaseConfirmationMessage(base, null));
    for (const w of [
      wording(),
      wording({ buttonText: '  ', buttonUrl: ' ' }),
      wording({ buttonText: 'Shop' }),
      wording({ buttonUrl: '/tickets/merch' }),
      wording({ buttonText: 'Shop', buttonUrl: 'javascript:alert(1)' }),
      wording({ buttonText: 'Shop', buttonUrl: 'data:text/html,<b>x</b>' }),
    ]) {
      expect(hash(purchaseConfirmationMessage(base, null, null, w))).toBe(plain);
    }
    expect(wordingButtonHtml(null)).toBe('');
    expect(wordingButtonText(wording())).toBe('');
  });

  it('escapes hostile text and links even when they skip the form', () => {
    for (const buttonText of [
      '<script>alert(1)</script>',
      '"><img src=x onerror=alert(1)>',
      "'><svg onload=alert(1)>",
      '</a></td></tr></table><!--',
    ]) {
      const m = purchaseConfirmationMessage(base, null, null, wording({ buttonText, buttonUrl: '/tickets/merch' }));
      expect(m.html).not.toMatch(/<script|<img src=x|<svg|<!--/);
    }
    // The email builder escapes what it renders, so a text that fails the form is dropped.
    const direct = wordingButtonHtml({ buttonText: 'A & B "C" \'D\'', buttonUrl: '/x' });
    expect(direct).toContain('>A &amp; B &quot;C&quot; &#39;D&#39;</a>');
  });

  it('shows in the dashboard preview, outside the greyed parts', () => {
    const preview = purchaseConfirmationMessage(base, null, null, wording(merch), { markLocked: true });
    const at = preview.html.indexOf(wordingButtonHtml(merch, ORDER_URL));
    expect(at).toBeGreaterThan(-1);
    expect(at).toBeLessThan(preview.html.indexOf('Always included'));
  });
});

/**
 * The organizer's wording for the ticket confirmation email (T515).
 *
 * Four optional fields set on Tickets › Ticket Setup › 1.3 Confirmation
 * Emails: the subject, the heading, the intro paragraph and the sign-off.
 * Blank means the built-in text in `email.ts`, so nothing changes until
 * somebody saves words. The order details, the price, the ticket link, the
 * badge and desk instructions and the footer stay code and cannot be removed:
 * the wording only fills the four slots around them.
 *
 * Pure: no Firestore, no environment. The email builder renders from it, the
 * dashboard validates with it, and both read the same limits.
 *
 * Stored in `settings/confirmationWording`, beside T474's
 * `settings/confirmationNote`, written only by the dashboard with the Admin
 * SDK. No client reads it, so `firestore.rules` (which denies every client
 * write to `settings/*` and reads of any key not listed) needs no change.
 */

import { cleanLine, cleanMessage, noteButtonHref, personalMerchHref } from './confirmation-note.js';

/** `settings/{CONFIRMATION_WORDING_DOC}`. */
export const CONFIRMATION_WORDING_DOC = 'confirmationWording';

export const WORDING_FIELDS = ['subject', 'heading', 'intro', 'signOff'] as const;
export type WordingField = (typeof WORDING_FIELDS)[number];

export const WORDING_LIMITS: Record<WordingField, number> = {
  subject: 120,
  heading: 120,
  intro: 1500,
  signOff: 300,
};

/** How each field is named in a sentence on the form. */
const FIELD_NAME: Record<WordingField, string> = {
  subject: 'The subject',
  heading: 'The heading',
  intro: 'The intro',
  signOff: 'The sign-off',
};

/** The placeholders the wording may use. Anything else in braces is refused. */
export const WORDING_PLACEHOLDERS = ['firstName', 'eventName', 'ticketType'] as const;
export type WordingPlaceholder = (typeof WORDING_PLACEHOLDERS)[number];
export type WordingVars = Record<WordingPlaceholder, string>;

/**
 * The optional button under the intro (T534): its text and its link. Both
 * blank means no button; one without the other is refused by the form and
 * dropped by the email.
 */
export const BUTTON_FIELDS = ['buttonText', 'buttonUrl'] as const;
export type ButtonField = (typeof BUTTON_FIELDS)[number];
export const BUTTON_TEXT_MAX = 40;
export const BUTTON_URL_MAX = 500;
/** Every stored key, for reads, writes and the audit diff. */
export const ALL_WORDING_KEYS = [...WORDING_FIELDS, ...BUTTON_FIELDS] as const;

/**
 * A relative button link resolves against the live website, whatever site the
 * ticket link points at: the button is the organizer's, and they type paths
 * the way they appear on www.
 */
export const BUTTON_ORIGIN = 'https://www.knowledgegraph.tech';

/** Each field as plain text. An empty string means the built-in text (or, for the button, none). */
export type ConfirmationWording = Record<WordingField | ButtonField, string>;

export const EMPTY_CONFIRMATION_WORDING: ConfirmationWording = {
  subject: '',
  heading: '',
  intro: '',
  signOff: '',
  buttonText: '',
  buttonUrl: '',
};

/**
 * The built-in text, written the way the form would take it, for the form's
 * grey placeholders. The email builds its defaults itself, so a blank field
 * sends exactly what it sent before this feature existed.
 */
export const DEFAULT_WORDING_HINTS: Record<WordingField, string> = {
  subject: 'Your Knowledge Graph Conference ticket: {ticketType}',
  heading: "You're going to the Knowledge Graph Conference",
  intro: "Hi {firstName}, you're registered. Here are the details.",
  signOff: '',
};

/** Single-line fields lose line breaks; the intro and sign-off keep them. */
const MULTILINE: Record<WordingField, boolean> = { subject: false, heading: false, intro: true, signOff: true };

/** A field as stored: cleaned the way its kind of field is. */
export function cleanWordingField(field: WordingField, raw: string): string {
  return MULTILINE[field] ? cleanMessage(raw) : cleanLine(raw);
}

export function cleanWording(input: ConfirmationWording): ConfirmationWording {
  return {
    subject: cleanWordingField('subject', input.subject),
    heading: cleanWordingField('heading', input.heading),
    intro: cleanWordingField('intro', input.intro),
    signOff: cleanWordingField('signOff', input.signOff),
    buttonText: cleanLine(input.buttonText ?? ''),
    buttonUrl: (input.buttonUrl ?? '').trim(),
  };
}

const TOKEN = /\{([^{}]*)\}/g;
/** Something a mail client or a browser could read as markup: `<b>`, `</p>`, `<!--`, `<?`. */
const TAG = /<\s*[/!?]?\s*[a-zA-Z!?]/;

function isPlaceholder(name: string): name is WordingPlaceholder {
  return (WORDING_PLACEHOLDERS as readonly string[]).includes(name);
}

const PLACEHOLDER_LIST = '{firstName}, {eventName} or {ticketType}';

/** What is wrong with one field, as sentences. Checks the cleaned value. */
function fieldProblems(field: WordingField, value: string): string[] {
  const problems: string[] = [];
  const name = FIELD_NAME[field];
  const max = WORDING_LIMITS[field];
  if (value.length > max) problems.push(`${name} is ${value.length} characters. Keep it to ${max}.`);
  if (TAG.test(value)) problems.push(`${name} has HTML in it. Use plain text only, with no tags.`);
  const unknown = [...value.matchAll(TOKEN)].map((m) => m[0]).filter((t) => !isPlaceholder(t.slice(1, -1)));
  if (unknown.length) {
    const list = [...new Set(unknown)].join(', ');
    problems.push(`${name} uses ${list}, which ${unknown.length === 1 ? 'is not a placeholder' : 'are not placeholders'}. Use ${PLACEHOLDER_LIST}.`);
  } else if (/[{}]/.test(value.replace(TOKEN, ''))) {
    problems.push(`${name} has a { or } on its own. Braces are only for placeholders, such as {firstName}.`);
  }
  return problems;
}

/**
 * The button's link made absolute, or null when it is not allowed: `https://`
 * only, or a path on the website (`/tickets/merch`), which becomes
 * `https://www.knowledgegraph.tech/tickets/merch`. `javascript:`, `data:`,
 * `http:`, `//host`, credentials, spaces and anything over 500 characters are
 * refused (the rules are T474's, in `noteButtonHref`).
 */
export function wordingButtonHref(url: string): string | null {
  const raw = url.trim();
  if (raw.length > BUTTON_URL_MAX) return null;
  return noteButtonHref(raw, BUTTON_ORIGIN);
}

/**
 * What is wrong with the button, by field, as sentences for the form. Takes
 * the values as typed, so the form can check them as they change.
 */
export function buttonProblems(input: { buttonText: string; buttonUrl: string }): Partial<Record<ButtonField, string>> {
  const text = cleanLine(input.buttonText ?? '');
  const url = (input.buttonUrl ?? '').trim();
  const out: Partial<Record<ButtonField, string>> = {};
  if (text.length > BUTTON_TEXT_MAX) out.buttonText = `The button text is ${text.length} characters. Keep it to ${BUTTON_TEXT_MAX}.`;
  else if (TAG.test(text)) out.buttonText = 'The button text has HTML in it. Use plain text only, with no tags.';
  else if (/[{}]/.test(text)) out.buttonText = 'The button text cannot use placeholders or braces.';
  else if (!text && url) out.buttonText = 'Add text for the button, or clear the link.';
  if (url.length > BUTTON_URL_MAX) out.buttonUrl = `The link is ${url.length} characters. Keep it to ${BUTTON_URL_MAX}.`;
  else if (url && !wordingButtonHref(url)) {
    out.buttonUrl = 'The link must start with https:// or be a page on our website, such as /tickets/merch.';
  } else if (text && !url) out.buttonUrl = 'Add a link for the button, or clear the button text.';
  return out;
}

/** What is wrong with this wording, as sentences for the form. Empty when it can be saved. */
export function checkConfirmationWording(input: ConfirmationWording): string[] {
  const clean = cleanWording(input);
  const button = buttonProblems(input);
  return [...WORDING_FIELDS.flatMap((f) => fieldProblems(f, clean[f])), ...BUTTON_FIELDS.flatMap((f) => button[f] ?? [])];
}

/**
 * The wording an email may use: each field cleaned, and any field that would
 * not pass the form's checks (a document edited by hand) dropped back to the
 * built-in text. The others are kept.
 */
export function usableWording(input: ConfirmationWording): ConfirmationWording {
  const clean = cleanWording(input);
  const out = { ...EMPTY_CONFIRMATION_WORDING };
  for (const f of WORDING_FIELDS) {
    if (clean[f] && fieldProblems(f, clean[f]).length === 0) out[f] = clean[f];
  }
  // The button goes in whole or not at all.
  if (clean.buttonText && clean.buttonUrl && Object.keys(buttonProblems(clean)).length === 0) {
    out.buttonText = clean.buttonText;
    out.buttonUrl = clean.buttonUrl;
  }
  return out;
}

/** The stored document read back for the form: every field a string. */
export function readConfirmationWordingDoc(raw: unknown): ConfirmationWording {
  if (!raw || typeof raw !== 'object') return { ...EMPTY_CONFIRMATION_WORDING };
  const d = raw as Partial<Record<WordingField | ButtonField, unknown>>;
  const str = (v: unknown) => (typeof v === 'string' ? v : '');
  return {
    subject: str(d.subject),
    heading: str(d.heading),
    intro: str(d.intro),
    signOff: str(d.signOff),
    buttonText: str(d.buttonText),
    buttonUrl: str(d.buttonUrl),
  };
}

/** The saved wording for an email, or null when every field is blank (the built-in text). */
export function activeConfirmationWording(raw: unknown): ConfirmationWording | null {
  const w = usableWording(readConfirmationWordingDoc(raw));
  return ALL_WORDING_KEYS.some((f) => w[f]) ? w : null;
}

/** True when there are any words to use. */
export function hasWording(w: ConfirmationWording | null | undefined): w is ConfirmationWording {
  return Boolean(w && ALL_WORDING_KEYS.some((f) => w[f]));
}

// ── Rendering ──────────────────────────────────────────────────────────────

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

type Piece = { kind: 'text'; value: string } | { kind: 'value'; value: string };

/**
 * The template split into the organizer's own words and the values that fill
 * its placeholders. One pass, so a value that itself contains `{ticketType}`
 * is never filled in again. An empty value takes the spaces before it with
 * it, so "Hi {firstName}," reads "Hi," when there is no name.
 */
function pieces(template: string, vars: WordingVars): Piece[] {
  const out: Piece[] = [];
  let at = 0;
  for (const m of template.matchAll(TOKEN)) {
    const name = m[1];
    if (!isPlaceholder(name)) continue;
    let before = template.slice(at, m.index);
    const value = vars[name].trim();
    if (!value) before = before.replace(/[ \t]+$/, '');
    if (before) out.push({ kind: 'text', value: before });
    if (value) out.push({ kind: 'value', value });
    at = m.index! + m[0].length;
  }
  const rest = template.slice(at);
  if (rest) out.push({ kind: 'text', value: rest });
  return out;
}

/** The wording as plain text, placeholders filled. */
export function fillWordingText(template: string, vars: WordingVars): string {
  return pieces(template, vars)
    .map((p) => p.value)
    .join('')
    .replace(/^[ \t]*,[ \t]*/gm, '')
    .trim();
}

const LINK = /https:\/\/[^\s<>"'{}]+/gi;

/** An https link with nothing odd in it, or null. */
function safeHttps(raw: string): string | null {
  try {
    const u = new URL(raw);
    if (u.protocol !== 'https:' || u.username || u.password || !u.hostname) return null;
    return u.href;
  } catch {
    return null;
  }
}

/** The organizer's own words, escaped, with https links made clickable when `link` is set. */
function literalHtml(text: string, link: boolean): string {
  if (!link) return esc(text);
  let out = '';
  let at = 0;
  for (const m of text.matchAll(LINK)) {
    let url = m[0];
    const trail = url.match(/[.,;:!?)\]]+$/);
    if (trail) url = url.slice(0, -trail[0].length);
    const href = safeHttps(url);
    if (!href) continue;
    out += esc(text.slice(at, m.index)) + `<a href="${esc(href)}" style="color:#1c2b4a;">${esc(url)}</a>`;
    at = m.index! + url.length;
  }
  return out + esc(text.slice(at));
}

/**
 * The wording as HTML text: escaped, placeholders filled (their values
 * escaped and never linked), line breaks as `<br>`, and https links in the
 * organizer's own words made clickable when `link` is set. No other markup.
 */
export function fillWordingHtml(template: string, vars: WordingVars, opts: { link?: boolean } = {}): string {
  return pieces(template, vars)
    .map((p) => (p.kind === 'value' ? esc(p.value) : literalHtml(p.value, Boolean(opts.link))))
    .join('')
    .replace(/^[ \t]*,[ \t]*/gm, '')
    .trim()
    .replace(/\n/g, '<br>');
}

/** Paragraphs for the HTML part: split on blank lines, each filled and escaped. */
export function wordingParagraphs(template: string, vars: WordingVars, opts: { link?: boolean } = {}): string[] {
  return template
    .split(/\n\s*\n/)
    .map((para) => fillWordingHtml(para.trim(), vars, opts))
    .filter(Boolean);
}

/** The button's text and absolute link, or null when there is no usable button. */
function usableButton(
  w: Pick<ConfirmationWording, ButtonField> | null | undefined,
  orderUrl?: string,
): { text: string; href: string } | null {
  if (!w) return null;
  const text = cleanLine(w.buttonText ?? '');
  const url = (w.buttonUrl ?? '').trim();
  if (!text || !url || Object.keys(buttonProblems({ buttonText: text, buttonUrl: url })).length) return null;
  const href = wordingButtonHref(url);
  // A button to the merch page opens this buyer's own (T582).
  return href ? { text, href: personalMerchHref(href, orderUrl) } : null;
}

/** Escaped for text or a double- or single-quoted attribute. */
function escAll(s: string): string {
  return esc(s).replace(/'/g, '&#39;');
}

/**
 * The button as HTML (T534): a bulletproof button, meaning a one-cell table
 * whose cell carries the navy as `bgcolor` and inline background, so Outlook,
 * which ignores padding and background on links, still draws a navy block
 * with the text in it. The text and link are escaped. Empty for none.
 */
export function wordingButtonHtml(w: Pick<ConfirmationWording, ButtonField> | null | undefined, orderUrl?: string): string {
  const b = usableButton(w, orderUrl);
  if (!b) return '';
  const navy = '#1c2b4a';
  return `<table role="presentation" border="0" cellpadding="0" cellspacing="0" style="margin:4px 0 18px;border-collapse:separate;"><tr><td align="center" valign="middle" bgcolor="${navy}" style="background:${navy};border-radius:4px;mso-padding-alt:12px 24px;"><a href="${escAll(b.href)}" target="_blank" rel="noopener" style="display:inline-block;padding:12px 24px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;font-size:15px;font-weight:600;line-height:1.2;color:#ffffff;text-decoration:none;border-radius:4px;">${escAll(b.text)}</a></td></tr></table>`;
}

/** The button as one plain-text line, "Shop KGC merch: https://…". Empty for none. */
export function wordingButtonText(w: Pick<ConfirmationWording, ButtonField> | null | undefined, orderUrl?: string): string {
  const b = usableButton(w, orderUrl);
  return b ? `${b.text}: ${b.href}` : '';
}

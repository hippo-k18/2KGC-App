/**
 * The organizer's note on the ticket confirmation email (T474).
 *
 * An optional message and an optional button that organizers set on Tickets ›
 * Ticket Setup › 1.3 Confirmation Emails, shown in its own block of the
 * `purchase-confirmation` email. Everything else in that email stays code.
 *
 * Pure: no Firestore, no environment. The email builder renders from it, the
 * dashboard validates with it, and both read the same limits.
 *
 * Stored in `settings/confirmationNote`, written only by the dashboard with
 * the Admin SDK. No client reads it, so `firestore.rules` (which denies every
 * client write to `settings/*` and reads of any key not listed) needs no change.
 */

/** `settings/{CONFIRMATION_NOTE_DOC}`. */
export const CONFIRMATION_NOTE_DOC = 'confirmationNote';

export const NOTE_MESSAGE_MAX = 1500;
export const NOTE_LABEL_MAX = 40;
export const NOTE_URL_MAX = 500;

/** What goes in the email. Either part may be empty. */
export interface ConfirmationNote {
  /** Plain text. A blank line starts a new paragraph. */
  message: string;
  buttonLabel: string;
  /** `https://…` or a path on the website, such as `/tickets/merch`. */
  buttonUrl: string;
}

export interface ConfirmationNoteSettings extends ConfirmationNote {
  enabled: boolean;
}

export const EMPTY_CONFIRMATION_NOTE: ConfirmationNoteSettings = {
  enabled: false,
  message: '',
  buttonLabel: '',
  buttonUrl: '',
};

/** Control characters other than a line break. */
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0009\u000b-\u001f\u007f]/g;

/** The message as stored: line breaks as `\n`, no control characters, no trailing spaces, trimmed. */
export function cleanMessage(raw: string): string {
  return raw
    .replace(/\r\n?/g, '\n')
    .replace(CONTROL, '')
    .split('\n')
    .map((line) => line.replace(/\s+$/, ''))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** One line: control characters and runs of whitespace become one space. */
export function cleanLine(raw: string): string {
  // eslint-disable-next-line no-control-regex
  return raw.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
}

/**
 * The button's link, made absolute, or null when it is not one we allow.
 *
 * Allowed: `https://host/...`, or a path on the website starting with a single
 * `/` (resolved against `origin`, the site the ticket link points at). Refused:
 * every other scheme (`javascript:`, `data:`, `http:`, `mailto:`), `//host`
 * and `/\host` (which browsers read as another site), credentials in the
 * address, spaces and control characters.
 */
export function noteButtonHref(url: string, origin: string): string | null {
  const raw = url.trim();
  if (!raw || raw.length > NOTE_URL_MAX) return null;
  if (/[\s\u0000-\u001f\u007f\\]/.test(raw)) return null;
  let parsed: URL;
  try {
    if (raw.startsWith('/')) {
      if (raw.startsWith('//')) return null;
      parsed = new URL(raw, origin);
      if (parsed.origin !== new URL(origin).origin) return null;
    } else {
      if (!/^https:\/\//i.test(raw)) return null;
      parsed = new URL(raw);
    }
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' && !raw.startsWith('/')) return null;
  if (parsed.username || parsed.password || !parsed.hostname) return null;
  return parsed.href;
}

/** The merch page. A button that points at it is made the buyer's own (T582). */
export const MERCH_PAGE_PATH = '/tickets/merch';

/**
 * The ticket holder's own merch page, when `href` is our plain merch page.
 *
 * The merch page only sells against a ticket, and it knows the ticket from the
 * `/order/{token}` capability token in `?t=`. An organizer's button that says
 * `/tickets/merch` would land every buyer on the page with no ticket attached,
 * so in a confirmation it is rewritten to carry this buyer's token, read from
 * their own ticket link. Anything else (another page, another site, a link
 * that already names a token, or no ticket link to read one from) is left as
 * it was.
 */
export function personalMerchHref(href: string, orderUrl: string | undefined): string {
  if (!orderUrl) return href;
  let target: URL;
  let order: URL;
  try {
    target = new URL(href);
    order = new URL(orderUrl);
  } catch {
    return href;
  }
  const ours = (host: string) => host === order.host || host === 'knowledgegraph.tech' || host.endsWith('.knowledgegraph.tech');
  if (!ours(target.host)) return href;
  if (target.pathname.replace(/\/+$/, '') !== MERCH_PAGE_PATH || target.searchParams.has('t')) return href;
  const m = /^\/order\/([^/]+)\/?$/.exec(order.pathname);
  if (!m) return href;
  let token: string;
  try {
    token = decodeURIComponent(m[1]!);
  } catch {
    return href;
  }
  if (!token) return href;
  target.searchParams.set('t', token);
  return target.href;
}

/** True when the link would be accepted. The origin only matters for paths. */
export function isAllowedButtonUrl(url: string): boolean {
  return noteButtonHref(url, 'https://www.knowledgegraph.tech') !== null;
}

/**
 * What is wrong with these settings, as sentences for the form. Empty when
 * they can be saved. A switched-off note may be half written; a switched-on
 * one must say something.
 */
export function checkConfirmationNote(input: ConfirmationNoteSettings): string[] {
  const problems: string[] = [];
  const message = cleanMessage(input.message);
  const label = cleanLine(input.buttonLabel);
  const url = input.buttonUrl.trim();
  if (message.length > NOTE_MESSAGE_MAX) {
    problems.push(`The message is ${message.length} characters. Keep it to ${NOTE_MESSAGE_MAX}.`);
  }
  if (label.length > NOTE_LABEL_MAX) {
    problems.push(`The button text is ${label.length} characters. Keep it to ${NOTE_LABEL_MAX}.`);
  }
  if (label && !url) problems.push('Add a link for the button, or clear the button text.');
  if (url && !label) problems.push('Add text for the button, or clear the link.');
  if (url && !isAllowedButtonUrl(url)) {
    problems.push('The link must start with https:// or be a page on our website, such as /tickets/merch.');
  }
  if (input.enabled && !message && !label && !url) {
    problems.push('Add a message or a button, or switch it off.');
  }
  return problems;
}

/**
 * The note to put in an email, or null for none. Null when switched off, when
 * there is nothing to show, or when a stored value would not pass the form's
 * checks (a document edited by hand). A button with a bad link is dropped and
 * the message kept.
 */
export function activeConfirmationNote(raw: unknown): ConfirmationNote | null {
  if (!raw || typeof raw !== 'object') return null;
  const d = raw as Partial<Record<keyof ConfirmationNoteSettings, unknown>>;
  if (d.enabled !== true) return null;
  return usableNote({
    message: typeof d.message === 'string' ? d.message : '',
    buttonLabel: typeof d.buttonLabel === 'string' ? d.buttonLabel : '',
    buttonUrl: typeof d.buttonUrl === 'string' ? d.buttonUrl : '',
  });
}

/** A note cleaned and cut to what the email can carry, or null when nothing is left. */
export function usableNote(note: ConfirmationNote): ConfirmationNote | null {
  const message = cleanMessage(note.message).slice(0, NOTE_MESSAGE_MAX).trim();
  let buttonLabel = cleanLine(note.buttonLabel).slice(0, NOTE_LABEL_MAX).trim();
  let buttonUrl = note.buttonUrl.trim();
  if (!buttonLabel || !buttonUrl || !isAllowedButtonUrl(buttonUrl)) {
    buttonLabel = '';
    buttonUrl = '';
  }
  if (!message && !buttonLabel) return null;
  return { message, buttonLabel, buttonUrl };
}

/** The stored document read back for the form: every field a string, off unless `enabled === true`. */
export function readConfirmationNoteDoc(raw: unknown): ConfirmationNoteSettings {
  if (!raw || typeof raw !== 'object') return { ...EMPTY_CONFIRMATION_NOTE };
  const d = raw as Partial<Record<keyof ConfirmationNoteSettings, unknown>>;
  return {
    enabled: d.enabled === true,
    message: typeof d.message === 'string' ? d.message : '',
    buttonLabel: typeof d.buttonLabel === 'string' ? d.buttonLabel : '',
    buttonUrl: typeof d.buttonUrl === 'string' ? d.buttonUrl : '',
  };
}

import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFImage } from 'pdf-lib';
import { EVENT, TIME_ZONE, formatCertificateHours, type CertificateKind } from '@kgc/shared';

/**
 * One certificate as a PDF (T567). Pure apart from pdf-lib, so the layout is
 * tested without a server: `certificate-pdf-core.test.ts` parses the output.
 *
 * pdf-lib rather than a headless browser: it is plain JavaScript, so the
 * droplet needs nothing installed, and a page renders in a few milliseconds.
 *
 * ⚠️ The standard Helvetica font only encodes Western European text. A name
 * outside it is folded to its unaccented letters, and anything still not
 * printable becomes "?", rather than failing the whole download. Embedding a
 * Unicode font would close that and is noted on the dashboard screen.
 */

export interface CertificatePdfInput {
  name: string;
  kind: CertificateKind;
  title: string;
  statement: string;
  /** Scheduled minutes across the sessions the person was counted into. */
  minutes: number;
  sessionTitles: string[];
  /** CE credit in minutes, on a CE certificate. */
  ceMinutes?: number;
  signatoryName: string;
  signatoryRole: string;
  /** ISO time. */
  issuedAt?: string;
  certificateCode: string;
  eventName?: string;
  venue?: string;
}

export interface CertificateLogo {
  bytes: Uint8Array;
  type: 'png' | 'jpg';
}

/** "7 May 2027", in the event's timezone. */
export function issuedLabel(iso: string | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: TIME_ZONE }).format(d);
}

/** "6.5". One decimal at most, never a trailing ".0". */
export function ceHoursNumber(minutes: number): string {
  const h = Math.round((minutes / 60) * 10) / 10;
  return Number.isInteger(h) ? String(h) : h.toFixed(1);
}

/** The text lines a certificate prints, in order. What the tests read. */
export function certificateLines(input: CertificatePdfInput): {
  event: string;
  title: string;
  lead: string;
  name: string;
  statement: string;
  hours: string | null;
  sessions: string | null;
  note: string | null;
  signatory: string;
  role: string;
  issued: string;
  code: string;
} {
  const count = input.sessionTitles.length;
  const across = count > 0 ? ` across ${count} ${count === 1 ? 'session' : 'sessions'}` : '';
  let hours: string | null = null;
  if (input.kind === 'ce' && input.ceMinutes && input.ceMinutes > 0) {
    hours = `Continuing education credit: ${ceHoursNumber(input.ceMinutes)} hours`;
  } else if (input.minutes > 0) {
    hours = `${formatCertificateHours(input.minutes)}${across}`;
  }
  const fromSessions = input.minutes > 0 && (input.kind !== 'ce' || input.ceMinutes === input.minutes);
  const issued = issuedLabel(input.issuedAt);
  return {
    event: (input.eventName ?? EVENT.name).toUpperCase(),
    title: input.title,
    lead: 'This certifies that',
    name: input.name,
    statement: input.statement,
    hours,
    sessions: count > 0 ? input.sessionTitles.join('  ·  ') : null,
    note: fromSessions ? 'Hours are the scheduled length of the sessions this attendee was counted into.' : null,
    signatory: input.signatoryName,
    role: input.signatoryRole,
    issued: issued ? `Issued ${issued}` : '',
    code: `Certificate ID ${input.certificateCode}`,
  };
}

/** Letters with no decomposition into a base letter and an accent. */
const FOLD: Record<string, string> = { Ł: 'L', ł: 'l', Đ: 'D', đ: 'd', Ħ: 'H', ħ: 'h', ı: 'i', Ŀ: 'L', ŀ: 'l', Ŧ: 'T', ŧ: 't' };

/** Text Helvetica can print: accents folded, anything else "?". */
export function printable(text: string, font: PDFFont): string {
  const ok = new Set(font.getCharacterSet());
  return [...text.replace(/[‘’]/g, "'").replace(/[“”]/g, '"')]
    .map((ch) => {
      if (ok.has(ch.codePointAt(0)!)) return ch;
      const folded = (FOLD[ch] ?? ch).normalize('NFKD').replace(/[̀-ͯ]/g, '');
      return [...folded].every((c) => ok.has(c.codePointAt(0)!)) && folded ? folded : '?';
    })
    .join('');
}

/** Greedy word wrap to `width` points. */
export function wrap(text: string, font: PDFFont, size: number, width: number): string[] {
  const lines: string[] = [];
  let line = '';
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const next = line ? `${line} ${word}` : word;
    if (font.widthOfTextAtSize(next, size) <= width || !line) {
      line = next;
    } else {
      lines.push(line);
      line = word;
    }
  }
  if (line) lines.push(line);
  return lines;
}

const INK = rgb(0.11, 0.17, 0.29);
const MUTED = rgb(0.42, 0.45, 0.5);
const RULE = rgb(0.6, 0.6, 0.6);

export async function renderCertificatePdf(input: CertificatePdfInput, logo?: CertificateLogo | null): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const lines = certificateLines(input);
  pdf.setTitle(`${lines.title}: ${input.name}`);
  pdf.setSubject(`${input.eventName ?? EVENT.name}. ${lines.code}`);
  pdf.setAuthor(input.eventName ?? EVENT.name);
  pdf.setKeywords([input.certificateCode]);
  pdf.setCreator(EVENT.name);
  pdf.setProducer(EVENT.name);
  pdf.setCreationDate(input.issuedAt ? new Date(input.issuedAt) : new Date());

  // US Letter, landscape.
  const W = 792;
  const H = 612;
  const page = pdf.addPage([W, H]);
  const regular = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const margin = 54;
  const inner = W - margin * 2;

  page.drawRectangle({ x: 24, y: 24, width: W - 48, height: H - 48, borderColor: RULE, borderWidth: 1 });

  const centred = (text: string, y: number, font: PDFFont, size: number, color = INK) => {
    const t = printable(text, font);
    const w = font.widthOfTextAtSize(t, size);
    page.drawText(t, { x: (W - w) / 2, y, size, font, color });
  };

  let y = H - 70;

  let image: PDFImage | null = null;
  if (logo) {
    try {
      image = logo.type === 'png' ? await pdf.embedPng(logo.bytes) : await pdf.embedJpg(logo.bytes);
    } catch {
      image = null; // A broken logo prints no mark rather than no certificate.
    }
  }
  if (image) {
    const scale = Math.min(56 / image.height, 200 / image.width);
    const w = image.width * scale;
    const h = image.height * scale;
    page.drawImage(image, { x: (W - w) / 2, y: y - h + 12, width: w, height: h });
    y -= h + 14;
  }

  centred(lines.event, y, bold, 11, INK);
  y -= 38;
  centred(lines.title, y, regular, 26);
  y -= 34;
  centred(lines.lead, y, regular, 12, MUTED);
  y -= 40;

  let nameSize = 32;
  const name = printable(lines.name, bold);
  while (nameSize > 16 && bold.widthOfTextAtSize(name, nameSize) > inner) nameSize -= 2;
  centred(name, y, bold, nameSize);
  y -= 30;

  for (const l of wrap(printable(lines.statement, regular), regular, 13, inner - 80).slice(0, 4)) {
    centred(l, y, regular, 13);
    y -= 18;
  }

  if (lines.hours) {
    y -= 8;
    centred(lines.hours, y, bold, 14);
    y -= 20;
  }
  if (lines.sessions) {
    const wrapped = wrap(printable(lines.sessions, regular), regular, 9, inner - 40);
    const shown = wrapped.slice(0, 4);
    if (wrapped.length > 4) shown[3] = `${shown[3]} ...`;
    for (const l of shown) {
      centred(l, y, regular, 9, MUTED);
      y -= 12;
    }
  }
  if (lines.note) {
    y -= 2;
    centred(lines.note, y, regular, 8, MUTED);
  }

  // Footer: the signature on the left, the date and ID on the right.
  const footY = 92;
  const half = inner / 2 - 30;
  page.drawLine({ start: { x: margin, y: footY + 16 }, end: { x: margin + half, y: footY + 16 }, thickness: 0.75, color: RULE });
  page.drawText(printable(lines.signatory, bold), { x: margin, y: footY, size: 11, font: bold, color: INK });
  if (lines.role) page.drawText(printable(lines.role, regular), { x: margin, y: footY - 14, size: 10, font: regular, color: MUTED });

  const right = W - margin;
  page.drawLine({ start: { x: right - half, y: footY + 16 }, end: { x: right, y: footY + 16 }, thickness: 0.75, color: RULE });
  const rightText = (text: string, yy: number, font: PDFFont, size: number, color = INK) => {
    const t = printable(text, font);
    page.drawText(t, { x: right - font.widthOfTextAtSize(t, size), y: yy, size, font, color });
  };
  if (lines.issued) rightText(lines.issued, footY, bold, 11);
  rightText(input.venue ?? EVENT.venue, footY - 14, regular, 10, MUTED);
  rightText(lines.code, footY - 28, regular, 10, MUTED);

  return pdf.save();
}

/** A safe file name: `KGC27-7QF2-K9MX.pdf`. */
export function certificateFileName(code: string): string {
  return `${code.replace(/[^A-Za-z0-9-]/g, '') || 'certificate'}.pdf`;
}

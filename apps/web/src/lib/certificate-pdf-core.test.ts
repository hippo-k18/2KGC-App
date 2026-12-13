import { readFileSync } from 'node:fs';
import path from 'node:path';
import { inflateSync } from 'node:zlib';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { describe, expect, it } from 'vitest';

import {
  ceHoursNumber,
  certificateFileName,
  certificateLines,
  issuedLabel,
  printable,
  renderCertificatePdf,
  type CertificatePdfInput,
} from './certificate-pdf-core';

const base: CertificatePdfInput = {
  name: 'Ada Lovelace',
  kind: 'attendance',
  title: 'Certificate of Attendance',
  statement: 'attended Knowledge Graph Conference 2027 at Jay Conference Bryant Park, New York, NY.',
  minutes: 225,
  sessionTitles: ['Opening keynote', 'Graph RAG in practice', 'Panel: ontologies'],
  signatoryName: 'Francois Scharffe',
  signatoryRole: 'Conference Chair',
  issuedAt: '2027-05-07T20:00:00.000Z',
  certificateCode: 'KGC27-7QF2-K9MX',
};

/** Every string drawn with Tj, from every content stream in the file. */
function drawnText(bytes: Uint8Array): string {
  const raw = Buffer.from(bytes).toString('latin1');
  const out: string[] = [];
  for (const m of raw.matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)) {
    let body: string;
    try {
      body = inflateSync(Buffer.from(m[1], 'latin1')).toString('latin1');
    } catch {
      body = m[1];
    }
    for (const t of body.matchAll(/<([0-9A-Fa-f]*)>\s*Tj/g)) out.push(Buffer.from(t[1], 'hex').toString('latin1'));
    for (const t of body.matchAll(/\(((?:\\.|[^\\)])*)\)\s*Tj/g)) out.push(t[1]);
  }
  return out.join('\n');
}

describe('certificate PDF (T567)', () => {
  it('is a one-page landscape PDF with the name, kind, hours, signatory, date and ID', async () => {
    const bytes = await renderCertificatePdf(base);
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBe(1);
    const { width, height } = doc.getPage(0).getSize();
    expect(width).toBeGreaterThan(height);
    expect(doc.getTitle()).toBe('Certificate of Attendance: Ada Lovelace');
    expect(doc.getKeywords()).toContain('KGC27-7QF2-K9MX');

    const text = drawnText(bytes);
    for (const want of [
      'KNOWLEDGE GRAPH CONFERENCE 2027',
      'Certificate of Attendance',
      'Ada Lovelace',
      '3h 45m across 3 sessions',
      'Francois Scharffe',
      'Conference Chair',
      'Issued 7 May 2027',
      'Certificate ID KGC27-7QF2-K9MX',
    ]) {
      expect(text).toContain(want);
    }
  });

  it('prints CE credit on a CE certificate', async () => {
    const bytes = await renderCertificatePdf({
      ...base,
      kind: 'ce',
      title: 'Certificate of Continuing Education',
      ceMinutes: 390,
    });
    expect(drawnText(bytes)).toContain('Continuing education credit: 6.5 hours');
  });

  it('embeds the logo when given one and survives a broken one', async () => {
    const png = readFileSync(path.join(__dirname, '../../public/kgc-logo.png'));
    const withLogo = await renderCertificatePdf(base, { bytes: png, type: 'png' });
    const without = await renderCertificatePdf(base);
    expect(withLogo.length).toBeGreaterThan(without.length);
    const broken = await renderCertificatePdf(base, { bytes: new Uint8Array([1, 2, 3]), type: 'png' });
    expect((await PDFDocument.load(broken)).getPageCount()).toBe(1);
  });

  it('prints a name Helvetica cannot encode instead of failing', async () => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    expect(printable('Zoë Łukasz 王', font)).toBe('Zoë Lukasz ?');
    const bytes = await renderCertificatePdf({ ...base, name: 'Łukasz 王' });
    expect(drawnText(bytes)).toContain('Lukasz ?');
  });

  it('says what the hours are only when they come from sessions', () => {
    expect(certificateLines(base).note).toMatch(/scheduled length/);
    expect(certificateLines({ ...base, kind: 'ce', ceMinutes: 600 }).note).toBeNull();
    expect(certificateLines({ ...base, minutes: 0, sessionTitles: [] })).toMatchObject({ hours: null, sessions: null, note: null });
  });

  it('formats dates, CE hours and file names', () => {
    expect(issuedLabel('2027-05-08T02:00:00.000Z')).toBe('7 May 2027');
    expect(issuedLabel(undefined)).toBe('');
    expect(ceHoursNumber(360)).toBe('6');
    expect(ceHoursNumber(400)).toBe('6.7');
    expect(certificateFileName('KGC27-7QF2-K9MX')).toBe('KGC27-7QF2-K9MX.pdf');
    expect(certificateFileName('../x"')).toBe('x.pdf');
  });
});

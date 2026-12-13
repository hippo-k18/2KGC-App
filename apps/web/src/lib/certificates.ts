import 'server-only';

import { readFile } from 'node:fs/promises';
import path from 'node:path';
import {
  COLLECTIONS,
  EVENT_ID,
  certificateCode,
  parseCertificateDocId,
  visibleCertificates,
  type CertificateDoc,
  type CertificateKind,
  type RegistrationDoc,
} from '@kgc/shared';
import { db } from './firestore';
import type { CertificateLogo, CertificatePdfInput } from './certificate-pdf-core';

/**
 * Reads behind `/certificate/{token}`, its PDF route and `/api/certificates`
 * (T567). The dashboard issues; this side only reads. `certificates` has no
 * client rule, so these Admin SDK reads are the only way out.
 *
 * Every query is one equality and nothing else, with `eventId` checked in
 * memory: a second field would need a composite index, which the emulator
 * does not enforce.
 */

export { mintCertificateToken, readCertificateToken, CERTIFICATE_TOKEN_TTL_MS } from '@kgc/scripts/src/lib/certificate-token';

export interface IssuedCertificate {
  id: string;
  registrationId: string;
  templateId: string;
  kind: CertificateKind;
  title: string;
  name: string;
  statement: string;
  minutes: number;
  sessionTitles: string[];
  ceMinutes?: number;
  signatoryName: string;
  signatoryRole: string;
  logoUrl?: string;
  issuedAt?: string;
  certificateCode: string;
}

function iso(t: unknown): string | undefined {
  try {
    if (t && typeof (t as { toDate?: unknown }).toDate === 'function') return (t as { toDate(): Date }).toDate().toISOString();
    if (t instanceof Date) return t.toISOString();
  } catch {}
  return undefined;
}

function toIssued(id: string, c: CertificateDoc): IssuedCertificate {
  const { templateId, registrationId } = parseCertificateDocId(id, c);
  const kind: CertificateKind = c.kind ?? 'attendance';
  return {
    id,
    registrationId,
    templateId,
    kind,
    title: c.title || (kind === 'ce' ? 'Certificate of Continuing Education' : 'Certificate of Attendance'),
    name: c.name ?? '',
    statement: c.statement ?? '',
    minutes: typeof c.minutes === 'number' ? c.minutes : 0,
    sessionTitles: Array.isArray(c.sessionTitles) ? c.sessionTitles : [],
    ...(typeof c.ceMinutes === 'number' ? { ceMinutes: c.ceMinutes } : {}),
    signatoryName: c.signatoryName ?? '',
    signatoryRole: c.signatoryRole ?? '',
    ...(c.logoUrl ? { logoUrl: c.logoUrl } : {}),
    issuedAt: iso(c.issuedAt),
    // A legacy certificate has no stored code; it gets the one its id gives.
    certificateCode: c.certificateCode || certificateCode(id),
  };
}

/** One person's certificates for this event, attendance first. */
export async function certificatesFor(registrationId: string): Promise<IssuedCertificate[]> {
  const snap = await db().collection(COLLECTIONS.certificates).where('registrationId', '==', registrationId).get();
  const rows = snap.docs
    .filter((d) => (d.data() as CertificateDoc).eventId === EVENT_ID)
    .map((d) => toIssued(d.id, d.data() as CertificateDoc));
  return visibleCertificates(rows).sort(
    (a, b) => Number(a.kind === 'ce') - Number(b.kind === 'ce') || a.title.localeCompare(b.title),
  );
}

/** One certificate, only if it belongs to `registrationId`. */
export async function certificateOf(registrationId: string, id: string): Promise<IssuedCertificate | null> {
  if (!/^[A-Za-z0-9_-]{1,200}$/.test(id)) return null;
  const snap = await db().collection(COLLECTIONS.certificates).doc(id).get();
  if (!snap.exists) return null;
  const c = snap.data() as CertificateDoc;
  if (c.eventId !== EVENT_ID) return null;
  const row = toIssued(snap.id, c);
  return row.registrationId === registrationId ? row : null;
}

/**
 * The registrations an address holds for this event: its own, and any that
 * list it as an alternative address. The address comes from a verified ID
 * token, never from a request body.
 */
export async function registrationsForEmail(email: string): Promise<{ id: string; name?: string }[]> {
  const e = email.trim().toLowerCase();
  if (!e) return [];
  const col = db().collection(COLLECTIONS.registrations);
  const [own, alt] = await Promise.all([
    col.where('email', '==', e).limit(10).get(),
    col.where('altEmails', 'array-contains', e).limit(10).get(),
  ]);
  const seen = new Map<string, { id: string; name?: string }>();
  for (const d of [...own.docs, ...alt.docs]) {
    const r = d.data() as RegistrationDoc;
    if (r.eventId !== EVENT_ID) continue;
    seen.set(d.id, { id: d.id, name: r.name });
  }
  return [...seen.values()];
}

export function pdfInput(c: IssuedCertificate): CertificatePdfInput {
  return {
    name: c.name,
    kind: c.kind,
    title: c.title,
    statement: c.statement,
    minutes: c.minutes,
    sessionTitles: c.sessionTitles,
    ceMinutes: c.ceMinutes,
    signatoryName: c.signatoryName,
    signatoryRole: c.signatoryRole,
    issuedAt: c.issuedAt,
    certificateCode: c.certificateCode,
  };
}

/** The bundled KGC mark the dashboard stamps by default, as a path. */
const BUNDLED_LOGO = '/kgc/logo-colour.png';
const LOGO_HOSTS = new Set(['firebasestorage.googleapis.com', 'storage.googleapis.com']);
const LOGO_MAX_BYTES = 2 * 1024 * 1024;

function sniff(bytes: Uint8Array): 'png' | 'jpg' | null {
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'png';
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return 'jpg';
  return null;
}

/**
 * The mark pinned on a certificate, as bytes for the PDF.
 *
 * The bundled path is the dashboard's copy of `public/kgc-logo.png` here, byte
 * for byte, so it is read from disk. An uploaded logo is fetched only from
 * Firebase Storage, with a short timeout and a size cap: anything else, or
 * any failure, prints no mark rather than no certificate.
 */
export async function logoFor(logoUrl: string | undefined): Promise<CertificateLogo | null> {
  if (!logoUrl) return null;
  try {
    if (logoUrl === BUNDLED_LOGO) {
      const bytes = new Uint8Array(await readFile(path.join(process.cwd(), 'public', 'kgc-logo.png')));
      return { bytes, type: 'png' };
    }
    const url = new URL(logoUrl);
    if (url.protocol !== 'https:' || !LOGO_HOSTS.has(url.hostname)) return null;
    const res = await fetch(url, { signal: AbortSignal.timeout(5000), redirect: 'error' });
    if (!res.ok) return null;
    const buf = new Uint8Array(await res.arrayBuffer());
    if (buf.length > LOGO_MAX_BYTES) return null;
    const type = sniff(buf);
    return type ? { bytes: buf, type } : null;
  } catch {
    return null;
  }
}

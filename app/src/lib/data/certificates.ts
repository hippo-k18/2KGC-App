import type { User } from 'firebase/auth';
import { formatCertificateHours, type CertificateKind } from '@kgc/shared';

import { SITE_ORIGIN } from '@/config/event';
import { isDemoConference } from '@/lib/conference/conference';

/**
 * The signed-in attendee's certificates (T567), from `POST /api/certificates`
 * on the website. `certificates` has no client rule, so the app cannot read
 * them from Firestore; the website finds them by the address on the ID token
 * and answers with a download link for each PDF.
 *
 * The demo conference has no certificates and its ID tokens belong to another
 * project, so it never asks.
 */
export interface MyCertificate {
  id: string;
  title: string;
  kind: CertificateKind;
  certificateCode: string;
  issuedAt?: string;
  minutes: number;
  sessionCount: number;
  ceMinutes?: number;
  downloadUrl: string;
}

export type CertificatesResult =
  | { ok: true; certificates: MyCertificate[] }
  | { ok: false; message: string };

export async function fetchMyCertificates(user: User): Promise<CertificatesResult> {
  if (isDemoConference()) return { ok: true, certificates: [] };
  let res: Response;
  try {
    const token = await user.getIdToken();
    res = await fetch(`${SITE_ORIGIN}/api/certificates`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: '{}',
    });
  } catch {
    return { ok: false, message: 'Could not reach the server. Check your connection and try again.' };
  }
  const body = (await res.json().catch(() => ({}))) as { certificates?: unknown; message?: unknown };
  if (!res.ok || !Array.isArray(body.certificates)) {
    return {
      ok: false,
      message: typeof body.message === 'string' ? body.message : 'Could not load your certificates. Try again.',
    };
  }
  return { ok: true, certificates: body.certificates as MyCertificate[] };
}

/** "6.5 CE hours", "3h 45m · 4 sessions", or nothing. */
export function certificateDetail(c: MyCertificate): string | undefined {
  if (c.kind === 'ce' && c.ceMinutes) {
    const h = Math.round((c.ceMinutes / 60) * 10) / 10;
    return `${Number.isInteger(h) ? h : h.toFixed(1)} CE hours`;
  }
  if (c.minutes > 0) {
    return `${formatCertificateHours(c.minutes)} · ${c.sessionCount} ${c.sessionCount === 1 ? 'session' : 'sessions'}`;
  }
  return undefined;
}

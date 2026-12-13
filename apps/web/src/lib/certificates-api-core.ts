import type { CertificateKind } from '@kgc/shared';

/**
 * `POST /api/certificates` (T567), the app's Me > Certificates, without the
 * Firestore and Auth around it so it can be tested.
 *
 * Who the caller is comes from the verified ID token alone: its email, which
 * the sign-in flows only mint verified. A body is ignored entirely, so no
 * request can name somebody else's registration.
 */

export interface CertificateSummary {
  id: string;
  title: string;
  kind: CertificateKind;
  certificateCode: string;
  issuedAt?: string;
  minutes: number;
  sessionCount: number;
  ceMinutes?: number;
  /** The PDF, behind a token minted for this answer. */
  downloadUrl: string;
}

export interface CertificatesApiDeps {
  verifyIdToken(token: string): Promise<{ uid: string; email?: string; email_verified?: boolean }>;
  registrationsForEmail(email: string): Promise<{ id: string }[]>;
  certificatesFor(registrationId: string): Promise<
    {
      id: string;
      title: string;
      kind: CertificateKind;
      certificateCode: string;
      issuedAt?: string;
      minutes: number;
      sessionTitles: string[];
      ceMinutes?: number;
    }[]
  >;
  mintToken(registrationId: string): string;
  origin: string;
}

export type CertificatesApiResult =
  | { status: 200; body: { certificates: CertificateSummary[]; pageUrl: string | null } }
  | { status: 401; body: { error: 'unauthenticated'; message: string } };

export async function listMyCertificates(deps: CertificatesApiDeps, bearer: string | undefined): Promise<CertificatesApiResult> {
  const refuse = (message: string): CertificatesApiResult => ({ status: 401, body: { error: 'unauthenticated', message } });
  if (!bearer) return refuse('Sign in to see your certificates.');

  let email: string;
  try {
    const decoded = await deps.verifyIdToken(bearer);
    if (!decoded.email || decoded.email_verified === false) return refuse('Your account has no confirmed email address.');
    email = decoded.email.toLowerCase();
  } catch {
    return refuse('Sign in again to see your certificates.');
  }

  const out: CertificateSummary[] = [];
  let pageUrl: string | null = null;
  for (const reg of await deps.registrationsForEmail(email)) {
    const certs = await deps.certificatesFor(reg.id);
    if (certs.length === 0) continue;
    const token = encodeURIComponent(deps.mintToken(reg.id));
    pageUrl ??= `${deps.origin}/certificate/${token}`;
    for (const c of certs) {
      out.push({
        id: c.id,
        title: c.title,
        kind: c.kind,
        certificateCode: c.certificateCode,
        ...(c.issuedAt ? { issuedAt: c.issuedAt } : {}),
        minutes: c.minutes,
        sessionCount: c.sessionTitles.length,
        ...(c.ceMinutes !== undefined ? { ceMinutes: c.ceMinutes } : {}),
        downloadUrl: `${deps.origin}/certificate/${token}/${encodeURIComponent(c.id)}`,
      });
    }
  }
  return { status: 200, body: { certificates: out, pageUrl } };
}

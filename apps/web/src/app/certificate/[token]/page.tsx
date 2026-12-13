import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { formatCertificateHours } from '@kgc/shared';
import { ceHoursNumber, issuedLabel } from '@/lib/certificate-pdf-core';
import { certificatesFor, readCertificateToken } from '@/lib/certificates';
import { SITE } from '@/lib/site';

export const metadata: Metadata = {
  title: 'Your certificates',
  // A capability URL: never in a search index.
  robots: { index: false, follow: false, nocache: true, noarchive: true },
};

export const dynamic = 'force-dynamic';

/**
 * `/certificate/{token}` (T567): one person's certificates, each with a
 * Download PDF button. The link comes by email from the dashboard's Email
 * certificates, and the app mints a fresh one on every open of Me >
 * Certificates. See `@kgc/scripts/src/lib/certificate-token.ts`.
 */
export default async function CertificatesPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const raw = decodeURIComponent(token);
  const payload = readCertificateToken(raw);
  if (!payload) notFound();

  const certs = await certificatesFor(payload.rid);
  const name = certs[0]?.name;

  return (
    <section>
      <div className="wrap narrow">
        <p className="eyebrow">Certificates</p>
        <h1>{name ? `${name}’s certificates` : 'Your certificates'}</h1>

        {certs.length === 0 ? (
          <p className="lede">
            There are no certificates for this ticket yet. They are issued after the event. Questions:{' '}
            <a href={`mailto:${SITE.contactEmail}?subject=Certificate`}>{SITE.contactEmail}</a>.
          </p>
        ) : (
          <ul style={{ listStyle: 'none', padding: 0, margin: '24px 0', display: 'grid', gap: 16 }}>
            {certs.map((c) => {
              const hours =
                c.kind === 'ce' && c.ceMinutes
                  ? `${ceHoursNumber(c.ceMinutes)} CE hours`
                  : c.minutes > 0
                    ? `${formatCertificateHours(c.minutes)} across ${c.sessionTitles.length} ${c.sessionTitles.length === 1 ? 'session' : 'sessions'}`
                    : null;
              return (
                <li key={c.id} style={{ border: '1px solid #e3e5e8', borderRadius: 6, padding: '18px 20px' }}>
                  <h2 style={{ fontSize: 20, margin: '0 0 6px' }}>{c.title}</h2>
                  <p className="muted" style={{ margin: '0 0 12px' }}>
                    {[hours, c.issuedAt ? `Issued ${issuedLabel(c.issuedAt)}` : null, `ID ${c.certificateCode}`]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                  <a
                    className="btn btn-primary"
                    href={`/certificate/${encodeURIComponent(raw)}/${encodeURIComponent(c.id)}`}
                    target="_blank"
                    rel="noopener"
                  >
                    Download PDF
                  </a>
                </li>
              );
            })}
          </ul>
        )}

        <p className="muted">
          Anyone with this link can see these certificates. To show one to somebody else, send the PDF.
        </p>
      </div>
    </section>
  );
}

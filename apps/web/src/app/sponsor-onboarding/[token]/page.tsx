import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { SPONSOR_SELF_ONBOARDING, linksToLines, staffToLines, type SponsorDraft } from '@kgc/shared';
import { SITE } from '@/lib/site';
import { openSponsorInvite } from '@/lib/sponsor-onboarding';
import { KeepTypedForm } from '@/components/keep-typed-form';
import { FocusOnMount } from '@/components/focus-on-mount';
import { saveDraftAction } from './actions';
import { LogoField } from './logo-field';

export const metadata: Metadata = {
  title: 'Sponsor details',
  // A capability URL, like `/exhibitor/{token}` and `/speaker/{token}`.
  robots: { index: false, follow: false, nocache: true, noarchive: true },
};

/** Per request. The link can be stopped from the dashboard at any moment, and one sponsor's draft must never be served to another from a cache. */
export const dynamic = 'force-dynamic';

const FIELD_LABELS: Record<string, string> = {
  name: 'Company name',
  description: 'Description',
  website: 'Website',
  links: 'Other links',
  staff: 'Staff',
  sessionTitle: 'Talk title',
};

/**
 * `/sponsor-onboarding/{token}` — a sponsor filling in its own listing (T523).
 *
 * A sponsor manager makes the link on the dashboard. Everything typed here is
 * a draft on `sponsorInvites/{id}` until the KGC team approves it, and only
 * then does it reach the app and the website; the page says so above and below
 * the form, because "is it live yet" is the first question after Submit.
 */
export default async function SponsorOnboardingPage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<{ r?: string; e?: string }>;
}) {
  // T551: a 404 for every token, valid or not, while the team fills in
  // sponsor details itself. Checked before the token is read.
  if (!SPONSOR_SELF_ONBOARDING) notFound();

  const { token: raw } = await params;
  const { r, e } = await searchParams;
  const token = decodeURIComponent(raw);

  const grant = await openSponsorInvite(token);
  /*
   * One 404 for a forged, expired, revoked or superseded link and one from
   * another event. Telling them apart would answer "is this company still a
   * sponsor?" to whoever holds an old URL.
   */
  if (!grant) notFound();

  const { invite, canEdit } = grant;
  const draft: SponsorDraft = invite.draft ?? { name: invite.companyName };
  const eyebrow = `${SITE.shortName} ${SITE.year} sponsors`;

  if (!canEdit) return <Approved draft={draft} eyebrow={eyebrow} />;

  const submitted = invite.status === 'submitted';
  const errors = new Map<string, string>();
  if (r === 'invalid' && e) {
    for (const part of e.split('|')) {
      const i = part.indexOf(':');
      if (i > 0) errors.set(part.slice(0, i), part.slice(i + 1));
    }
  }
  const renderedAt = Date.now();
  const err = (name: string) =>
    errors.has(name) ? (
      <p className="hint" role="alert" style={{ color: '#991b1b' }}>
        {errors.get(name)}
      </p>
    ) : null;

  return (
    <section>
      <div className="wrap narrow cfp-page" style={{ paddingBottom: 48 }}>
        <p className="eyebrow">{eyebrow}</p>
        <h1>{draft.name || invite.companyName}</h1>
        <p className="lede">
          Tell us how your company should appear at {SITE.shortName} {SITE.year}. Save a draft as you
          go, and submit it when it is ready.
        </p>

        {r && (
          <div id="result" tabIndex={-1} style={{ outline: 'none' }}>
            {r === 'submitted' ? (
              <p className="notice" role="status">
                <strong>Submitted.</strong> It is with the KGC team for review. Nothing appears in the
                app until they approve it.
              </p>
            ) : r === 'saved' ? (
              <p className="notice" role="status">
                Draft saved. Submit it for review when it is ready.
              </p>
            ) : r === 'invalid' ? (
              <div className="notice warn" role="alert">
                <strong>Nothing was saved.</strong>
                <ul style={{ margin: '6px 0 0', paddingLeft: 20 }}>
                  {[...errors].map(([k, v]) => (
                    <li key={k}>
                      {FIELD_LABELS[k] ?? k}: {v}
                    </li>
                  ))}
                </ul>
              </div>
            ) : r === 'error' ? (
              <p className="notice bad" role="alert">
                <strong>That did not save.</strong> Try again, and if it keeps failing email{' '}
                <a href={`mailto:${SITE.contactEmail}`}>{SITE.contactEmail}</a>.
              </p>
            ) : null}
            <FocusOnMount key={renderedAt} id="result" />
          </div>
        )}

        {submitted && r !== 'submitted' && (
          <p className="notice" role="status">
            This is with the KGC team for review. You can still change it until it is approved.
          </p>
        )}

        <LogoField token={token} initialUrl={draft.logoURL ?? ''} />

        <KeepTypedForm action={saveDraftAction}>
          <input type="hidden" name="token" value={token} />

          <div className="field">
            <label htmlFor="name">Company name *</label>
            <input id="name" name="name" required maxLength={120} defaultValue={draft.name ?? invite.companyName} />
            {err('name')}
          </div>

          <div className="field">
            <label htmlFor="description">Description</label>
            <textarea id="description" name="description" rows={6} maxLength={2000} defaultValue={draft.description ?? ''} />
            <p className="hint">What attendees read about you in the app. Up to 2,000 characters.</p>
            {err('description')}
          </div>

          <div className="field">
            <label htmlFor="website">Website</label>
            <input id="website" name="website" maxLength={500} placeholder="https://" defaultValue={draft.website ?? ''} />
            {err('website')}
          </div>

          <div className="field">
            <label htmlFor="links">Other links</label>
            <textarea
              id="links"
              name="links"
              rows={3}
              placeholder="LinkedIn, https://www.linkedin.com/company/example"
              defaultValue={linksToLines(draft.links)}
            />
            <p className="hint">One per line: a label, a comma, then the address. Up to six.</p>
            {err('links')}
          </div>

          <div className="field">
            <label className="check">
              <input type="checkbox" name="wantsBooth" defaultChecked={draft.wantsBooth === true} />
              We would like a booth or stand
            </label>
          </div>

          <div className="field">
            <label htmlFor="boothNeeds">Booth needs</label>
            <textarea id="boothNeeds" name="boothNeeds" rows={3} maxLength={1000} defaultValue={draft.boothNeeds ?? ''} />
            <p className="hint">Power, a table, a screen, anything else. Only kept if you want a booth.</p>
          </div>

          <div className="field">
            <label htmlFor="staff">Staff names and emails</label>
            <textarea
              id="staff"
              name="staff"
              rows={5}
              placeholder="Ana Diaz, ana@example.com"
              defaultValue={staffToLines(draft.staff)}
            />
            <p className="hint">
              One person per line: name, a comma, then email. The people coming to staff your booth or
              attend for you. Up to 20.
            </p>
            {err('staff')}
          </div>

          <div className="field">
            <label htmlFor="sessionTitle">Talk title</label>
            <input id="sessionTitle" name="sessionTitle" maxLength={200} defaultValue={draft.sessionTitle ?? ''} />
            <p className="hint">Only if your sponsorship includes a session.</p>
            {err('sessionTitle')}
          </div>

          <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
            <button type="submit" name="intent" value="save" className="btn btn-outline">
              Save draft
            </button>
            <button type="submit" name="intent" value="submit" className="btn btn-primary">
              {submitted ? 'Submit changes' : 'Submit for review'}
            </button>
          </div>
          <p className="muted" style={{ marginTop: 16 }}>
            Nothing appears in the app or on the website until the KGC team has approved it.
          </p>
        </KeepTypedForm>

        <p className="muted" style={{ marginTop: 32 }}>
          Anyone with this link can change your draft, so share it only with your team. Questions? Email{' '}
          <a href={`mailto:${SITE.contactEmail}?subject=Sponsor details`}>{SITE.contactEmail}</a>.
        </p>
      </div>
    </section>
  );
}

/** After approval: what was approved, read-only. Changes now go through the KGC team. */
function Approved({ draft, eyebrow }: { draft: SponsorDraft; eyebrow: string }) {
  const rows: [string, string][] = [
    ['Company name', draft.name],
    ['Description', draft.description || 'Not given'],
    ['Website', draft.website || 'Not given'],
    ['Other links', draft.links?.length ? draft.links.map((l) => `${l.label}: ${l.url}`).join('\n') : 'None'],
    ['Booth or stand', draft.wantsBooth ? `Yes${draft.boothNeeds ? `. ${draft.boothNeeds}` : ''}` : 'No'],
    ['Staff', draft.staff?.length ? draft.staff.map((p) => `${p.name}, ${p.email}`).join('\n') : 'None'],
    ['Talk title', draft.sessionTitle || 'None'],
  ];
  return (
    <section>
      <div className="wrap narrow cfp-page" style={{ paddingBottom: 48 }}>
        <p className="eyebrow">{eyebrow}</p>
        <h1>{draft.name}</h1>
        <p className="notice" role="status">
          <strong>Approved.</strong> The KGC team has approved these details. To change anything, email{' '}
          <a href={`mailto:${SITE.contactEmail}?subject=Sponsor details`}>{SITE.contactEmail}</a>.
        </p>
        {draft.logoURL ? (
          // eslint-disable-next-line @next/next/no-img-element -- a Storage URL at its own size
          <img
            src={draft.logoURL}
            alt={`${draft.name} logo`}
            style={{ display: 'block', maxWidth: 240, maxHeight: 120, objectFit: 'contain', margin: '16px 0' }}
          />
        ) : null}
        <dl
          style={{
            display: 'grid',
            gridTemplateColumns: 'minmax(0, max-content) minmax(0, 1fr)',
            gap: '10px 24px',
            margin: '28px 0 32px',
            padding: '20px 0',
            borderTop: '1px solid rgba(0,0,0,.12)',
            borderBottom: '1px solid rgba(0,0,0,.12)',
          }}
        >
          {rows.map(([k, v]) => (
            <div key={k} style={{ display: 'contents' }}>
              <dt className="muted">{k}</dt>
              <dd style={{ margin: 0, overflowWrap: 'anywhere', whiteSpace: 'pre-line' }}>{v}</dd>
            </div>
          ))}
        </dl>
        <p className="muted">
          <Link href="/">
            Back to {SITE.shortName} {SITE.year}
          </Link>
        </p>
      </div>
    </section>
  );
}

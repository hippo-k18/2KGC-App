import Link from 'next/link';
import { SPONSOR_SELF_ONBOARDING } from '@kgc/shared';
import { LostNode } from '@/components/lost-node';
import { SITE } from '@/lib/site';

/**
 * What a sponsor sees when the onboarding link no longer opens.
 *
 * A stopped link, an expired one, one replaced by a newer link and a mistyped
 * one all get the same page, which does not guess which. It must not name the
 * company or its status: this renders for a forged token too.
 */
export default function SponsorOnboardingNotFound() {
  return (
    <section className="notfound">
      <LostNode targetSelector=".notfound-links a" />
      <div className="wrap narrow">
        <p className="eyebrow">Sponsor details</p>
        <h1>This link no longer opens</h1>
        {/* T551: with onboarding off there is no new link to ask for. */}
        <p className="lede">
          {SPONSOR_SELF_ONBOARDING
            ? 'Ask the KGC team for a new link and this page will open again.'
            : 'The KGC team now fills in sponsor details. Email them your logo, description and links.'}
        </p>
        <div className="notfound-links">
          <a href={`mailto:${SITE.contactEmail}?subject=${SPONSOR_SELF_ONBOARDING ? 'New sponsor link' : 'Sponsor details'}`}>Email the KGC team</a>
          <Link href="/sponsor">Sponsor</Link>
          <Link href="/">Home</Link>
        </div>
      </div>
    </section>
  );
}

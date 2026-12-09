import Link from 'next/link';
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
        <p className="lede">Ask the KGC team for a new link and this page will open again.</p>
        <div className="notfound-links">
          <a href={`mailto:${SITE.contactEmail}?subject=New sponsor link`}>Email the KGC team</a>
          <Link href="/sponsor">Sponsor</Link>
          <Link href="/">Home</Link>
        </div>
      </div>
    </section>
  );
}

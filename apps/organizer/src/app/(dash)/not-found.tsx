import Link from 'next/link';
import { currentAccess } from '@/lib/auth';
import { NAV, ROUTES } from '@/lib/nav';
import { canOpen, homeFor } from '@/lib/team-core';
import { Banner, PageHeader, Panel } from './ui';

/**
 * The 404, inside the shell.
 *
 * It lives in the `(dash)` group rather than at the root so that a mistyped URL
 * still paints the utility bar, the masthead, the tab strip and the rail. Next's
 * default 404 is a black centred slab; rendered inside this chrome it reads as
 * the dashboard itself having broken, which is a worse lie than the missing
 * page.
 *
 * "Page not found" is not worth saying here. The catch-all at
 * `[...slug]/page.tsx` resolves every node in `nav.ts`, so a path that reaches
 * this file is genuinely outside the tree — and the useful answer is the tree,
 * not the apology. Hence the section index below: it is the same `.index-grid`
 * shape the catch-all renders for a group header, so landing here looks like
 * arriving one level up rather than falling off the product.
 *
 * Somebody with limited roles is offered only what they can open (T444): a
 * track owner shown every tab here would be sent back from each one.
 */

export default async function DashNotFound() {
  const access = await currentAccess();
  const roles = access?.roles ?? [];
  const limited = !roles.includes('owner');
  const tabs = NAV.filter((tab) => !limited || canOpen(roles, tab.slug));
  return (
    <>
      <PageHeader
        title="No screen at this address"
        links={limited ? [
          <Link key="home" href={homeFor(roles)}>
            Back to your screens
          </Link>,
        ] : [
          <Link key="attendees" href={ROUTES.attendees}>
            Attendees
          </Link>,
          <Link key="agenda" href={ROUTES.sessionManager}>
            Session Manager
          </Link>,
          <Link key="report" href={ROUTES.report}>
            Report
          </Link>,
        ]}
      />

      <Panel>
        <Banner kind="info">
          <div>
            <strong>There is no screen at this address.</strong> The link may be old, the record
            it pointed to has been deleted, or it is not yours to open.
          </div>
        </Banner>

        {limited ? (
          <p className="body-2" style={{ marginBottom: 0 }}>
            <Link href={homeFor(roles)}>Go back to your screens</Link>.
          </p>
        ) : null}
        {tabs.length > 0 && (
        <>
        <h2 className="section-header">Start from a section</h2>
        <p className="body-2" style={{ marginTop: 0 }}>
          Pick a tab below, or search for a feature in the bar at the top.
        </p>

        <div className="index-grid">
          {tabs.map((tab) => (
            <Link key={tab.slug} className="index-card" href={`/${tab.slug}`}>
              <span className="index-title">
                {tab.title}
                {tab.tag ? (
                  <span className={`menu-tag ${tab.tag}`}>{tab.tagLabel ?? tab.tag}</span>
                ) : null}
              </span>
              <span className="index-sub">
                {tab.children ? `${tab.children.length} groups` : 'One screen'}
              </span>
            </Link>
          ))}
        </div>
        </>
        )}
      </Panel>
    </>
  );
}

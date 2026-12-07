import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireOrganizer } from '@/lib/auth';
import { badgeFor, readBadgeLayout } from '@/lib/badges';
import { badgeSize } from '@/lib/kiosk-core';
import { ROUTES } from '@/lib/nav';
import { BADGE_CSS, BadgeCard, badgePrintCss } from '@/components/badge-card';
import { PrintNow } from './print-now';

export const dynamic = 'force-dynamic';

/**
 * Reprint one badge (T535), opened from the desk list on Attendee Check-in.
 *
 * The same badge the kiosk prints, in the layout chosen on Name Badges, on a
 * page of its own so the print is one label with nothing else on it. Under
 * `check-in-and-checkout` so a check-in-only account can use it, and outside
 * the dashboard shell (the `(screen)` group) so the shell is not in the print.
 * `?size=a6` or `?size=4x3` overrides the saved size, for a desk that has
 * both printers. `?print=0` shows the preview without opening the dialog.
 */
export default async function BadgeReprintPage({
  searchParams,
}: {
  searchParams: Promise<{ reg?: string; size?: string; print?: string }>;
}) {
  await requireOrganizer();
  const { reg, size: sizeParam, print } = await searchParams;
  if (!reg) notFound();
  const [badge, layout] = await Promise.all([badgeFor(reg), readBadgeLayout()]);
  if (!badge) notFound();
  const size = sizeParam ? badgeSize(sizeParam) : layout.size;
  const card = <BadgeCard badge={badge} layout={{ ...layout, size }} />;

  return (
    <>
      <style>{BADGE_CSS + badgePrintCss(size)}{`
        .reprint { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; margin: 0 auto; max-width: 720px; padding: 32px 24px; }
        .reprint-card { background: #e9ecf1; border-radius: 8px; display: flex; justify-content: center; margin: 20px 0; padding: 24px; }
        .reprint-card .kbadge { box-shadow: 0 1px 4px rgba(0,0,0,.25); }
        .reprint-bar { align-items: center; display: flex; flex-wrap: wrap; gap: 12px; }
      `}</style>
      <main className="reprint">
        <h1 style={{ fontSize: 22, margin: 0 }}>Reprint badge</h1>
        <div className="reprint-card">{card}</div>
        <div className="reprint-bar">
          <PrintNow registrationId={reg} size={size} auto={print !== '0'} />
          <Link href={`?reg=${encodeURIComponent(reg)}&size=${size === 'a6' ? '4x3' : 'a6'}&print=0`}>
            Use {size === 'a6' ? '4 × 3 in' : 'A6'} instead
          </Link>
          <Link href={ROUTES.checkIn}>Back to Attendee Check-in</Link>
        </div>
      </main>
      <div className="badge-print">{card}</div>
    </>
  );
}

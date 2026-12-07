import { currentKiosk } from '@/lib/auth';
import { getStation, readBadgeLayout } from '@/lib/kiosk';
import { BADGE_CSS, badgePrintCss } from '@/components/badge-card';
import { KioskApp } from './kiosk-app';
import { kioskForgetAction } from './actions';

export const dynamic = 'force-dynamic';

/**
 * The attendee-facing kiosk (T535), full screen on an iPad or a laptop.
 *
 * Outside the dashboard shell (the `(screen)` group), and outside the
 * dashboard's sign-in too: this page answers to the kiosk cookie, through
 * `currentKiosk()`, and the dashboard's own session is not in this browser
 * while it runs. The station, its list and its badge setting are read from
 * `kioskStations` by the id in the signed cookie, never from the URL.
 *
 * What reaches the browser: the station's name, the list's name, the badge
 * layout. Never an attendee list, an email address or a registration id; a
 * search sends back first names, initials, companies and sealed handles.
 */
export default async function KioskStationPage() {
  const kiosk = await currentKiosk();
  const station = kiosk ? await getStation(kiosk.stationId) : null;

  if (!kiosk || !station) {
    return (
      <main className="kiosk-off">
        <style>{`
          .kiosk-off { align-items: center; background: #263759; color: #fff; display: flex; flex-direction: column;
            font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; gap: 24px;
            justify-content: center; min-height: 100vh; padding: 32px; text-align: center; }
          .kiosk-off h1 { font-size: 34px; margin: 0; }
          .kiosk-off p { font-size: 18px; margin: 0; max-width: 560px; opacity: .85; }
          .kiosk-off button { background: #fff; border: 0; border-radius: 10px; color: #263759; cursor: pointer;
            font-size: 18px; font-weight: 600; min-height: 56px; padding: 0 28px; }
        `}</style>
        <h1>This kiosk is closed</h1>
        <p>Please check in at the registration desk.</p>
        <p style={{ fontSize: 14 }}>
          Staff: the session this kiosk ran on has ended. Sign in again to start a new one.
        </p>
        <form action={kioskForgetAction}>
          <button type="submit">Sign in</button>
        </form>
      </main>
    );
  }

  const layout = await readBadgeLayout();
  return (
    <>
      <style>{BADGE_CSS + badgePrintCss(station.badge.size)}</style>
      <KioskApp
        stationName={station.name}
        listName={station.listName}
        badges={station.badge.enabled}
        layout={{ ...layout, size: station.badge.size }}
      />
    </>
  );
}

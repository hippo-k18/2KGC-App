import Link from 'next/link';
import { DEFAULT_LIST_ID, listCheckInLists, listStations, todaysDayList } from '@/lib/checkin';
import { listSessions } from '@/lib/data';
import { requireOrganizer } from '@/lib/auth';
import { ROUTES } from '@/lib/nav';
import { PageHeader, Panel, Table, Tag } from '../../../ui';
import { kioskCheckInCounts, listStations as listKiosks, readBadgeLayout } from '@/lib/kiosk';
import { kioskDeviceId } from '@/lib/kiosk-core';
import { KioskSetupForm } from './setup-form';

export const dynamic = 'force-dynamic';

/**
 * Attendees › Check-in & Checkout › Kiosk Check-in.
 *
 * An unattended station: the same scanner, the same idempotent write, with the
 * operator's half of the screen taken away. Kiosk mode is subtraction — no
 * attendee table, no email addresses, no document paths, no scan ids, and a
 * verdict that clears itself after a few seconds so the next person in the
 * queue does not read the last one's name.
 *
 * ── It is a station, not self-service ───────────────────────────────────────
 *
 * The distinction matters and is easy to lose. `firestore.rules` denies every
 * client write under `checkInLists`, `scanEvents` and `checkInStations` — to
 * every client, organizers included — so that attendance cannot be
 * self-asserted, and this screen does not open that. The credential in front of
 * the write is still the organizer's dashboard session; what changed is that
 * the organizer has walked away from the tab. An attendee scanning here is
 * being counted by the organizer's station, which is the same claim a member of
 * staff makes at the desk, and it is why the honest name for the risk is "an
 * unattended screen anybody can queue at" rather than "attendees may check
 * themselves in".
 *
 * ── Set up here, run full screen (T535) ─────────────────────────────────────
 *
 * This page is the staff half: name the station, pick the list, choose the
 * badge and set an exit PIN. Start moves the browser to the attendee-facing
 * kiosk at `kiosk-check-in/station`, outside the dashboard shell, and locks
 * the rest of the dashboard behind the PIN (`enterKiosk()` in `lib/auth.ts`).
 * The station's settings are saved in `kioskStations`, not in the URL, so
 * nobody at the kiosk can change them by editing an address.
 */
export default async function KioskCheckInPage({
  searchParams,
}: {
  searchParams: Promise<{ list?: string }>;
}) {
  await requireOrganizer();

  const { list: listParam } = await searchParams;
  const [lists, stations, sessions, kiosks, layout] = await Promise.all([
    listCheckInLists(),
    listStations(),
    listSessions(),
    listKiosks(),
    readBadgeLayout(),
  ]);

  // Today's Day list during the event, as on the staffed screen (T259 #12).
  const today = listParam
    ? null
    : await todaysDayList([...new Set(sessions.filter((s) => s.status !== 'cancelled').map((s) => s.day))]);
  if (today && !lists.some((l) => l.id === today.id)) {
    lists.push({ id: today.id, name: today.name, kind: 'event' });
  }

  /*
    The door is pinned by id rather than taken as `lists[0]`, the same rule the
    staffed screen follows: creating a list called "Day 2 door" moves it to the
    front alphabetically, and a kiosk that silently starts counting people into
    the wrong list is worse here than at the desk, because nobody is watching.
  */
  const selected =
    lists.find((l) => l.id === listParam) ??
    (today ? lists.find((l) => l.id === today.id) : undefined) ??
    lists.find((l) => l.id === DEFAULT_LIST_ID) ??
    lists.find((l) => l.kind === 'event') ??
    lists[0];

  const counts = selected ? await kioskCheckInCounts(selected.id) : new Map<string, { scan: number; search: number }>();
  const listName = new Map(lists.map((l) => [l.id, l.name]));
  /*
   * One station document per *browser*, not per station: the scanner registers
   * the device it is running on, and a station name is what the person at the
   * desk typed. So a desk that has been opened on nine browsers listed "Console
   * desk 1" nine times, which reads as nine desks. Counted by name instead, and
   * the count is the useful number anyway — it is how many devices are pointed
   * at that desk.
   */
  const byName = new Map<string, number>();
  for (const label of stations.values()) byName.set(label, (byName.get(label) ?? 0) + 1);
  const known = [...byName.entries()].sort((a, b) => a[0].localeCompare(b[0]));

  return (
    <>
      <PageHeader
        title="Kiosk Check-in"
        info={
          <>
            <strong>An unattended check-in station</strong>
            <p>
              Attendees scan their badge QR, or find their name and confirm with their email
              address. A badge prints when they check in. Staff leave the kiosk with the PIN.
            </p>
          </>
        }
        tags={<Tag color="blue">{kiosks.filter((k) => k.running).length} running</Tag>}
        links={[
          <Link key="c" href={ROUTES.checkIn}>
            Attendee Check-in
          </Link>,
          <Link key="r" href="/attendees/check-in-and-checkout/session-self-check-in">
            Room doors
          </Link>,
          <Link key="b" href="/attendees/name-badges">
            Name Badges
          </Link>,
        ]}
      />

      <Panel>
        <h2 className="section-header">Set up a kiosk</h2>
        {selected ? (
          <KioskSetupForm
            lists={lists.map((l) => ({ id: l.id, name: l.name, kind: l.kind }))}
            defaultList={selected.id}
            defaultSize={layout.size}
          />
        ) : (
          <p className="body-2">
            No check-in list exists yet. Open one on{' '}
            <Link href={ROUTES.checkIn}>Attendee Check-in</Link>.
          </p>
        )}
        <p className="body-2" style={{ marginTop: 12 }}>
          The badge layout (title, company, logo) is set on{' '}
          <Link href="/attendees/name-badges">Name Badges</Link>. For silent printing, start Chrome
          with <code>--kiosk --kiosk-printing</code> and set the label printer as the default
          printer.
        </p>
      </Panel>

      <Panel>
        <h2 className="section-header">
          Kiosk check-ins{selected ? ` on ${selected.name}` : ''} ({[...counts.values()].reduce((n, c) => n + c.scan + c.search, 0)})
        </h2>
        <p className="body-2">
          These are already in the list&rsquo;s total on Attendee Check-in, tagged with the
          kiosk they came through.{' '}
          {lists.length > 1 ? (
            <>
              Other lists:{' '}
              {lists
                .filter((l) => l.id !== selected?.id)
                .map((l, i) => (
                  <span key={l.id}>
                    {i ? ', ' : ''}
                    <Link href={`?list=${l.id}`}>{l.name}</Link>
                  </span>
                ))}
              .
            </>
          ) : null}
        </p>
        <Table
          cols={[
            { key: 'k', label: 'Kiosk', className: 'cell-fill' },
            { key: 'l', label: 'Counts into', className: 'cell-md' },
            { key: 'b', label: 'Badge', className: 'cell-sm' },
            { key: 'q', label: 'By QR', className: 'cell-xsm' },
            { key: 'n', label: 'By name', className: 'cell-xsm' },
            { key: 's', label: 'Status', className: 'cell-sm' },
          ]}
          empty="No kiosk has been started yet"
          rows={kiosks.map((k) => {
            const c = counts.get(kioskDeviceId(k.id)) ?? { scan: 0, search: 0 };
            return [
              <span key="k">
                <strong>{k.name}</strong>
                <div className="muted" style={{ fontSize: 12 }}>
                  started by {k.startedBy}
                </div>
              </span>,
              <span key="l">{listName.get(k.listId) ?? k.listId}</span>,
              <span key="b">{k.badge.enabled ? (k.badge.size === 'a6' ? 'A6' : '4 × 3 in') : 'Off'}</span>,
              <span key="q">{c.scan}</span>,
              <span key="n">{c.search}</span>,
              k.running ? <Tag key="s" color="green">running</Tag> : <Tag key="s" color="grey">ended</Tag>,
            ];
          })}
          stackSm={false}
        />
      </Panel>

      <Panel>
        <h2 className="section-header">Stations that have scanned ({known.length})</h2>
        <Table
          cols={[
            { key: 'l', label: 'Station', className: 'cell-fill' },
            { key: 'd', label: 'Devices', className: 'cell-xsm' },
          ]}
          empty="No device has opened the scanner yet"
          rows={known.map(([label, count]) => [
            <strong key="l">{label}</strong>,
            <span key="d">{count}</span>,
          ])}
          stackSm={false}
        />
      </Panel>
    </>
  );
}

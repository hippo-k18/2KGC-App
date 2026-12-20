import Link from 'next/link';
import { TIME_ZONE, dayKey } from '@kgc/shared';
import { requireOrganizer } from '@/lib/auth';
import { hotelVersion, listHotels, type HotelRow } from '@/lib/hotels';
import { publicUrl } from '@/lib/webpages';
import { Banner, NotInputted, PageHeader, Panel, Tag } from '../../ui';
import { HotelForm, type EditableHotel } from './hotel-form';
import { HotelList } from './hotel-list';

export const dynamic = 'force-dynamic';

/** Plain values only: a row carries Firestore timestamps, which cannot cross to a client component. */
const editable = (h: HotelRow): EditableHotel => ({
  id: h.id,
  name: h.name ?? '',
  url: h.url ?? '',
  address: h.address ?? '',
  rate: h.rate ?? '',
  bookBy: h.bookBy ?? '',
  note: h.note ?? '',
  visible: h.visible === true,
  version: hotelVersion(h),
});

/**
 * Content › Hotels (T610): the booking links on the website's `/hotels` and the
 * app's Hotels screen. While none is showing, the app hides its Hotels tile and
 * the home page FAQ does not link to `/hotels`.
 */
export default async function HotelsPage({
  searchParams,
}: {
  searchParams: Promise<{ edit?: string; new?: string }>;
}) {
  await requireOrganizer();
  const { edit, new: creating } = await searchParams;
  const hotels = (await listHotels()).map(editable);
  const editing = edit ? hotels.find((h) => h.id === edit) : undefined;
  const showForm = Boolean(creating) || Boolean(editing);
  const showing = hotels.filter((h) => h.visible).length;

  return (
    <>
      <PageHeader
        title="Hotels"
        info={
          <>
            <strong>Where the hotels show</strong>
            <p>
              On the website&rsquo;s Hotels page and in the app, in this order. The home page FAQ
              links to the page while at least one hotel is showing.
            </p>
          </>
        }
        tags={<Tag color="blue">{showing} showing</Tag>}
        actions={
          showForm ? (
            <Link href="/content/hotels" className="whova-btn-main secondary">
              Back to list
            </Link>
          ) : (
            <>
              <a href={publicUrl('/hotels')} target="_blank" rel="noreferrer" className="whova-btn-main secondary">
                View page ↗
              </a>
              <Link href="?new=1" className="whova-btn-main primary">
                + Add hotel
              </Link>
            </>
          )
        }
      />
      {edit && !editing ? <Banner kind="danger">That hotel has been removed.</Banner> : null}
      <Panel>
        {showForm ? (
          <>
            <h2 style={{ fontSize: 15, marginTop: 0 }}>{editing ? `Edit “${editing.name}”` : 'New hotel'}</h2>
            <HotelForm key={editing?.id ?? 'new'} existing={editing} />
          </>
        ) : hotels.length === 0 ? (
          <NotInputted
            what="hotels"
            action={
              <Link href="?new=1" className="whova-btn-main secondary">
                Add the first one
              </Link>
            }
          />
        ) : (
          <HotelList hotels={hotels} today={dayKey(Date.now(), TIME_ZONE)} />
        )}
      </Panel>
    </>
  );
}

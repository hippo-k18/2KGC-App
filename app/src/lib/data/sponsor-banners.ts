import { useEffect, useMemo, useRef, useState } from 'react';
import { collection, query, where } from 'firebase/firestore';
import { useIsFocused } from 'expo-router';

import {
  BANNER_ROTATE_MS,
  COLLECTIONS,
  EVENT_ID,
  bannerFromDoc,
  bannerWeight,
  bannersFor,
  eventDay,
  isSponsorListed,
  rotationCycle,
  type BannerPlacement,
  type BannerRow,
} from '@kgc/shared';

import { useAppActive } from '@/hooks/use-motion-allowed';
import { useEventSettings } from '@/lib/data/event-settings';
import { useCollection } from '@/lib/data/use-collection';
import { getDb } from '@/lib/firebase/client';

/**
 * Sponsor banners for one placement (T566), as a rotation.
 *
 * The documents are the dashboard's Advanced Banners. Which ones run today,
 * and how often each comes round, is `sponsor-roi.ts`'s arithmetic shared
 * with the dashboard, so the share it prints is the share a phone shows: a
 * banner's own weight, or its sponsor's tier size. Banners of a sponsor that
 * is hidden or archived drop out with the sponsor. Nothing shows until the
 * sponsor records have loaded.
 *
 * The rotation advances only while its screen is the one on show and the app
 * is in the foreground, so a banner is never counted as seen on a tab nobody
 * is looking at. Each phone starts at a random point in the cycle, so the
 * first banner on Home is not always the same sponsor's.
 */
export function useBannerRotation(placement: BannerPlacement): {
  banner: BannerRow | null;
  sponsorName?: string;
  /** True on the screen in view with the app open: when a showing counts. */
  visible: boolean;
} {
  const { tiers } = useEventSettings();
  // The real sponsor list, whatever the Sponsors section's sample switch says:
  // a banner is a real sponsor's, so it is checked against real records. The
  // same query as `useSponsors`, which the SDK serves from one listener.
  const { data: sponsors } = useCollection<{ id: string; name: string; tier: string; listed: boolean }>(
    () => query(collection(getDb(), COLLECTIONS.sponsors), where('eventId', '==', EVENT_ID)),
    [],
    (id, d) => ({ id, name: String(d?.name ?? ''), tier: String(d?.tier ?? ''), listed: isSponsorListed(d ?? {}) }),
  );
  const byId = useMemo(
    () => new Map((sponsors ?? []).filter((s) => s.listed).map((s) => [s.id, s])),
    [sponsors],
  );
  const { data } = useCollection<BannerRow | null>(
    () => query(collection(getDb(), COLLECTIONS.sponsorBanners), where('eventId', '==', EVENT_ID)),
    [],
    (id, d) => bannerFromDoc(id, d),
  );

  const day = eventDay(new Date());
  const cycle = useMemo(() => {
    const rows = (data ?? []).filter((b): b is BannerRow => b !== null);
    const listed = new Set(byId.keys());
    const live = bannersFor(rows, placement, day, listed);
    return rotationCycle(
      live.map((b) => ({ item: b, weight: bannerWeight(b, (id) => byId.get(id)?.tier, tiers) })),
    );
  }, [data, byId, tiers, placement, day]);

  const focused = useIsFocused();
  const active = useAppActive();
  const visible = focused && active;
  const start = useRef(Math.floor(Math.random() * 1000));
  const [step, setStep] = useState(0);

  useEffect(() => {
    if (!visible || cycle.length < 2) return;
    const t = setInterval(() => setStep((s) => s + 1), BANNER_ROTATE_MS);
    return () => clearInterval(t);
  }, [visible, cycle.length]);

  const banner = cycle.length ? cycle[(start.current + step) % cycle.length] : null;
  return { banner, sponsorName: banner ? byId.get(banner.sponsorId)?.name : undefined, visible };
}

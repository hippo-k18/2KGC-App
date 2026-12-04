import { useMemo } from 'react';
import { useWindowDimensions, View } from 'react-native';
import Animated, { useAnimatedScrollHandler, useSharedValue } from 'react-native-reanimated';
import { useRouter } from 'expo-router';

import { DataError } from '@/components/data-error';
import { EmptyState } from '@/components/empty-state';
import { PushedHeader } from '@/components/pushed-header';
import { SkeletonBlock } from '@/components/skeleton';
import {
  BandHeading,
  bandLook,
  PassportCard,
  ShowcaseCard,
  type BandLayout,
  type ShowcaseItem,
} from '@/components/sponsors/showcase-cards';
import { ShowcaseHero } from '@/components/sponsors/showcase-hero';
import { Layout, Radius, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useSponsors } from '@/lib/data/directory';
import { useExhibitors } from '@/lib/data/exhibitors';
import { passportBooths, type PassportBooth } from '@/lib/data/passport-core';
import { usePassport, usePassportProgress } from '@/lib/data/passport';

const GAP = 10;
/** Past this the cards stop growing; a tablet gets more columns' worth of margin. */
const MAX_WIDTH = 640;

/**
 * The sponsor showcase: every sponsor by tier, then the exhibitors, with the
 * booth passport's progress at the top.
 *
 * The People tab's Sponsors segment is a directory, alphabetical inside each
 * tier and the same row shape as an attendee. This is the page a sponsor's
 * money buys: Platinum gets a full-width card on its own tinted band, Gold two
 * up, Silver and Bronze a compact grid, so the ranking is visible at a glance.
 *
 * Reached from Home's Sponsors tile and the banner at the top of the Sponsors
 * segment. Works on the sample sponsors too (`useSponsors` falls back to them
 * only when the real collection is empty), and the passport never leaves the
 * device.
 */
export default function SponsorShowcaseScreen() {
  const colors = useTheme();
  const router = useRouter();
  const { width: screen } = useWindowDimensions();
  const { sponsors, groups, error, loading, retry } = useSponsors();
  const { exhibitors } = useExhibitors();
  const { isStamped } = usePassport();

  const scrollY = useSharedValue(0);
  const onScroll = useAnimatedScrollHandler({
    onScroll: (e) => {
      scrollY.value = e.contentOffset.y;
    },
  });

  const inner = Math.min(screen, MAX_WIDTH) - Layout.cardGutter * 2;
  const widthFor = (layout: BandLayout) =>
    layout === 'feature' ? inner : layout === 'pair' ? (inner - GAP) / 2 : (inner - GAP * 2) / 3;

  // Exhibitors already listed as a sponsor (same id) are shown once, in their tier.
  const sponsorIds = useMemo(() => new Set((sponsors ?? []).map((s) => s.id)), [sponsors]);
  const exhibitorItems = useMemo<ShowcaseItem[]>(
    () =>
      (exhibitors ?? [])
        .filter((e) => !sponsorIds.has(e.id))
        .map((e) => ({
          id: e.id,
          name: e.name,
          logoURL: e.logoURL,
          booth: e.boothNumber,
          description: e.description,
        })),
    [exhibitors, sponsorIds],
  );

  const booths = useMemo<PassportBooth[]>(
    () =>
      passportBooths(
        (sponsors ?? []).map((s) => ({ id: s.id, name: s.name, booth: s.boothLocation })),
        exhibitorItems.map((e) => ({ id: e.id, name: e.name, booth: e.booth })),
      ),
    [sponsors, exhibitorItems],
  );
  const progress = usePassportProgress(booths);

  const featured = groups[0]?.sponsors ?? [];
  const subtitle = [
    sponsors?.length ? `${sponsors.length} ${sponsors.length === 1 ? 'sponsor' : 'sponsors'}` : null,
    exhibitorItems.length
      ? `${exhibitorItems.length} ${exhibitorItems.length === 1 ? 'exhibitor' : 'exhibitors'}`
      : null,
  ]
    .filter(Boolean)
    .join(', ');

  const open = (kind: 'sponsor' | 'exhibitor', id: string) =>
    kind === 'sponsor'
      ? router.push({ pathname: '/people/sponsor/[id]', params: { id } })
      : router.push({ pathname: '/people/exhibitor/[id]', params: { id } });

  const header = <PushedHeader backTitle="Back" backHref="/people?segment=sponsors" />;

  if (error && !sponsors) {
    return (
      <>
        {header}
        <View style={{ flex: 1, backgroundColor: colors.background }}>
          <DataError error={error} subject="the sponsor list" onRetry={retry} />
        </View>
      </>
    );
  }

  // Running order for the stagger, across bands, so the page fills top down.
  let order = 0;

  return (
    <>
      {header}
      <Animated.ScrollView keyboardShouldPersistTaps="handled"
        onScroll={onScroll}
        scrollEventThrottle={16}
        contentInsetAdjustmentBehavior="automatic"
        style={{ backgroundColor: colors.background }}
        contentContainerStyle={{ paddingTop: Spacing.sm, paddingBottom: Spacing.xxl }}>
        <View style={{ alignSelf: 'center', width: '100%', maxWidth: MAX_WIDTH }}>
          <ShowcaseHero
            scrollY={scrollY}
            title="Sponsors"
            subtitle={subtitle || 'In the Expo Hall'}
            featured={featured}
          />

          {/* Overlaps the hero's lower edge, which is where the depth reads. */}
          <View style={{ marginTop: -28 }}>
            {booths.length ? <PassportCard progress={progress} /> : null}
          </View>

          {loading && !sponsors ? (
            <View style={{ padding: Layout.cardGutter, gap: GAP }}>
              <SkeletonBlock height={110} radius={Radius.lg} />
              <SkeletonBlock height={110} radius={Radius.lg} />
            </View>
          ) : null}

          {sponsors && !sponsors.length && !exhibitorItems.length ? (
            <EmptyState icon="storefront" title="Not inputted yet" message="No sponsors yet." />
          ) : null}

          {groups.map((g) => {
            const look = bandLook(g.tier, colors);
            const tinted = look.band !== 'transparent';
            return (
              <View
                key={g.tier.id}
                style={{
                  marginTop: tinted ? 24 : 28,
                  paddingTop: tinted ? 18 : 0,
                  paddingBottom: tinted ? 18 : 0,
                  backgroundColor: look.band,
                }}>
                <BandHeading
                  name={g.tier.name}
                  count={g.sponsors.length}
                  pill={look.pill}
                  onPill={look.onPill}
                />
                <View
                  style={{
                    flexDirection: 'row',
                    flexWrap: 'wrap',
                    gap: GAP,
                    paddingHorizontal: Layout.cardGutter,
                  }}>
                  {g.sponsors.map((s) => (
                    <ShowcaseCard
                      key={s.id}
                      item={{
                        id: s.id,
                        name: s.name,
                        logoURL: s.logoURL,
                        booth: s.boothLocation,
                        description: s.description,
                      }}
                      layout={look.layout}
                      width={widthFor(look.layout)}
                      stamped={isStamped(s.id)}
                      order={order++}
                      onPress={() => open('sponsor', s.id)}
                    />
                  ))}
                </View>
              </View>
            );
          })}

          {exhibitorItems.length ? (
            <View style={{ marginTop: 28 }}>
              <BandHeading
                name="Exhibitors"
                count={exhibitorItems.length}
                pill={colors.accentSoft}
                onPill={colors.tint}
              />
              <View
                style={{
                  flexDirection: 'row',
                  flexWrap: 'wrap',
                  gap: GAP,
                  paddingHorizontal: Layout.cardGutter,
                }}>
                {exhibitorItems.map((e) => (
                  <ShowcaseCard
                    key={e.id}
                    item={e}
                    layout="grid"
                    width={widthFor('grid')}
                    stamped={isStamped(e.id)}
                    order={order++}
                    onPress={() => open('exhibitor', e.id)}
                  />
                ))}
              </View>
            </View>
          ) : null}
        </View>
      </Animated.ScrollView>
    </>
  );
}

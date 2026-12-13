import { useMemo } from 'react';
import { useWindowDimensions, View } from 'react-native';
import Animated, { useAnimatedScrollHandler, useSharedValue } from 'react-native-reanimated';
import { useRouter } from 'expo-router';

import { Button } from '@/components/button';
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
import type { SponsorEntry } from '@kgc/shared';

import { useSponsorList } from '@/lib/data/sponsor-list';
import { usePassport, usePassportProgress } from '@/lib/data/passport';

const GAP = 10;
/** Past this the cards stop growing; a tablet gets more columns' worth of margin. */
const MAX_WIDTH = 640;

/**
 * The sponsor showcase: every sponsor by tier, then the exhibitors that are not
 * sponsors, with the booth passport's progress at the top. One list since T523:
 * a sponsor with a stand carries the Exhibitor tag in its tier rather than
 * appearing twice.
 *
 * The People tab's Sponsors segment is a directory, alphabetical inside each
 * tier and the same row shape as an attendee. This is the page a sponsor's
 * money buys: Platinum gets a full-width card on its own tinted band, Gold two
 * up, Silver and Bronze a compact grid, so the ranking is visible at a glance.
 *
 * Reached from Home's Sponsors tile and the banner at the top of the Sponsors
 * segment. Works on the sample sponsors too (`useSponsors` falls back to them
 * only when the real collection is empty). Passport stamps are on the server
 * since T566 and come from scanning a booth's printed code.
 */
export default function SponsorShowcaseScreen() {
  const colors = useTheme();
  const router = useRouter();
  const { width: screen } = useWindowDimensions();
  const { entries, bands, booths, error, loading, retry } = useSponsorList();
  const { isStamped, byScan } = usePassport();

  const scrollY = useSharedValue(0);
  const onScroll = useAnimatedScrollHandler({
    onScroll: (e) => {
      scrollY.value = e.contentOffset.y;
    },
  });

  const inner = Math.min(screen, MAX_WIDTH) - Layout.cardGutter * 2;
  const widthFor = (layout: BandLayout) =>
    layout === 'feature' ? inner : layout === 'pair' ? (inner - GAP) / 2 : (inner - GAP * 2) / 3;

  // The passport counts every stand in the one list, so a sponsor flagged as
  // an exhibitor is stampable here exactly as on its own card.
  const progress = usePassportProgress(booths);
  const groups = bands.tiers;
  const exhibitorItems = bands.exhibitors;
  const sponsorCount = useMemo(() => groups.reduce((n, g) => n + g.sponsors.length, 0), [groups]);

  const featured = groups[0]?.sponsors ?? [];
  const subtitle = [
    sponsorCount ? `${sponsorCount} ${sponsorCount === 1 ? 'sponsor' : 'sponsors'}` : null,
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

  if (error && !entries) {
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
          {/* First thing on the page: at a stand, the scanner is why you came here. */}
          {booths.length && byScan && !progress.complete ? (
            <View style={{ paddingHorizontal: Layout.cardGutter, paddingBottom: Spacing.md }}>
              <Button
                label="Stamp my passport"
                icon="qrcode.viewfinder"
                testID="sponsors-stamp-passport"
                onPress={() => router.push({ pathname: '/scan', params: { mode: 'booth' } })}
              />
            </View>
          ) : null}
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

          {loading && !entries ? (
            <View style={{ padding: Layout.cardGutter, gap: GAP }}>
              <SkeletonBlock height={110} radius={Radius.lg} />
              <SkeletonBlock height={110} radius={Radius.lg} />
            </View>
          ) : null}

          {entries && !entries.length ? (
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
                      item={toItem(s)}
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
                    item={toItem(e)}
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

function toItem(e: SponsorEntry): ShowcaseItem {
  return {
    id: e.id,
    name: e.name,
    logoURL: e.logoURL,
    booth: e.booth,
    description: e.description,
    exhibitor: e.exhibitor,
  };
}

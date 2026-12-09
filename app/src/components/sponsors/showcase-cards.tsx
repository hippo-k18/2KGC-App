import { useEffect } from 'react';
import { Pressable, View } from 'react-native';
import Animated, {
  FadeInDown,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';

import { tierSize, type SponsorTierDef } from '@kgc/shared';

import { DECORATIVE } from '@/components/a11y';
import { Icon } from '@/components/icon';
import { SponsorLogo } from '@/components/sponsor-logo';
import { ExhibitorTag } from '@/components/sponsors/exhibitor-tag';
import { Text } from '@/components/text';
import { HAIRLINE, Layout, Radius, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { milestoneText, progressLabel, type PassportProgress } from '@/lib/data/passport-core';
import type { ThemeColors } from '@/constants/theme';

/** One logo card's worth of data, sponsor or exhibitor. */
export interface ShowcaseItem {
  id: string;
  name: string;
  logoURL?: string;
  booth?: string;
  description?: string;
  /** Has a stand: draws the Exhibitor tag (T523). */
  exhibitor?: boolean;
}

export type BandLayout = 'feature' | 'pair' | 'grid';

/**
 * How a tier band looks. The four default tiers each get their own treatment
 * so the ranking is visible before a word is read; a tier the organizers added
 * themselves falls back on its size step, the same weight the website uses.
 */
export function bandLook(tier: SponsorTierDef, colors: ThemeColors) {
  const layout: BandLayout =
    tierSize(tier.size) === 3 ? 'feature' : tierSize(tier.size) === 2 ? 'pair' : 'grid';
  switch (tier.id) {
    case 'platinum':
      return { layout, band: colors.accentTint, pill: colors.heroCard, onPill: colors.onHero };
    case 'gold':
      return { layout, band: 'transparent', pill: colors.banner, onPill: colors.onBanner };
    case 'silver':
      return { layout, band: 'transparent', pill: colors.fill, onPill: colors.text };
    case 'bronze':
      return { layout, band: 'transparent', pill: colors.tagFill, onPill: colors.textSecondary };
    default:
      return {
        layout,
        band: layout === 'feature' ? colors.accentTint : 'transparent',
        pill: colors.accentSoft,
        onPill: colors.tint,
      };
  }
}

/** Stagger for the entering animation, capped so a long list does not crawl in. */
export function enterAt(order: number) {
  return FadeInDown.delay(Math.min(order, 14) * 45).duration(380);
}

/** A tier's name as a pill, with its count. */
export function BandHeading({
  name,
  count,
  pill,
  onPill,
}: {
  name: string;
  count: number;
  pill: string;
  onPill: string;
}) {
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: Spacing.sm,
        paddingHorizontal: Layout.cardGutter,
        paddingBottom: 12,
      }}>
      <View
        style={{
          backgroundColor: pill,
          borderRadius: Radius.pill,
          paddingHorizontal: 12,
          paddingVertical: 4,
        }}>
        <Text variant="label" accessibilityRole="header" style={{ color: onPill }}>
          {name}
        </Text>
      </View>
      <Text variant="caption" tone="tertiary">
        {count}
      </Text>
    </View>
  );
}

/** The small check in a stamped card's corner. */
function StampMark() {
  const colors = useTheme();
  return (
    <View
      style={{
        position: 'absolute',
        top: 8,
        right: 8,
        width: 22,
        height: 22,
        borderRadius: 11,
        backgroundColor: colors.accent,
        alignItems: 'center',
        justifyContent: 'center',
      }}
      {...DECORATIVE}>
      <Icon name="checkmark" size={13} color={colors.onAccent} />
    </View>
  );
}

/**
 * One logo card. Three sizes: `feature` is a full-width card with the
 * description, `pair` is half width, `grid` a third.
 */
export function ShowcaseCard({
  item,
  layout,
  width,
  stamped,
  order,
  onPress,
}: {
  item: ShowcaseItem;
  layout: BandLayout;
  width: number;
  stamped: boolean;
  order: number;
  onPress: () => void;
}) {
  const colors = useTheme();
  const logo = layout === 'feature' ? 84 : layout === 'pair' ? 72 : 56;
  const booth = item.booth ? `Booth ${item.booth}` : null;

  return (
    <Animated.View entering={enterAt(order)} style={{ width }}>
      <Pressable
        onPress={onPress}
        accessibilityRole="button"
        accessibilityLabel={[item.name, item.exhibitor ? 'Exhibitor' : null, booth, stamped ? 'stamped' : null]
          .filter(Boolean)
          .join(', ')}
        style={({ pressed }) => ({
          flexDirection: layout === 'feature' ? 'row' : 'column',
          alignItems: 'center',
          gap: layout === 'feature' ? 14 : 8,
          padding: layout === 'grid' ? 12 : 16,
          minHeight: layout === 'grid' ? 132 : undefined,
          borderRadius: Radius.lg,
          backgroundColor: pressed ? colors.surfacePressed : colors.surface,
          borderWidth: HAIRLINE,
          borderColor: colors.hairline,
          transform: [{ scale: pressed ? 0.98 : 1 }],
        })}>
        <SponsorLogo name={item.name} logoURL={item.logoURL} id={item.id} size={logo} />
        <View
          style={{
            flex: layout === 'feature' ? 1 : undefined,
            alignItems: layout === 'feature' ? 'flex-start' : 'center',
            gap: 2,
          }}>
          <Text
            variant={layout === 'feature' ? 'title3' : 'heading'}
            numberOfLines={2}
            style={[
              { textAlign: layout === 'feature' ? 'left' : 'center' },
              layout === 'grid' ? { fontSize: 13, lineHeight: 17 } : null,
            ]}>
            {item.name}
          </Text>
          {booth ? (
            <Text variant="caption" tone="secondary">
              {booth}
            </Text>
          ) : null}
          {item.exhibitor ? (
            <View style={{ marginTop: 4, alignSelf: layout === 'feature' ? 'flex-start' : 'center' }}>
              <ExhibitorTag />
            </View>
          ) : null}
          {layout === 'feature' && item.description ? (
            <Text variant="subhead" tone="secondary" numberOfLines={2} style={{ marginTop: 4 }}>
              {item.description}
            </Text>
          ) : null}
        </View>
        {stamped ? <StampMark /> : null}
      </Pressable>
    </Animated.View>
  );
}

/**
 * "4 of 18 booths visited" with a bar that grows to its new length when a
 * stamp is added on a detail screen and the attendee comes back.
 */
export function PassportCard({ progress }: { progress: PassportProgress }) {
  const colors = useTheme();
  const fill = useSharedValue(0);

  useEffect(() => {
    fill.value = withTiming(progress.fraction, { duration: 600 });
  }, [progress.fraction, fill]);

  const bar = useAnimatedStyle(() => ({ width: `${fill.value * 100}%` }));

  return (
    <View
      accessible
      accessibilityLabel={`Booth passport. ${progressLabel(progress)}. ${milestoneText(progress)}`}
      style={{
        marginHorizontal: Layout.cardGutter,
        padding: 16,
        gap: 10,
        borderRadius: Radius.lg,
        backgroundColor: colors.surface,
        borderWidth: HAIRLINE,
        borderColor: colors.hairline,
      }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <View
          style={{
            width: 36,
            height: 36,
            borderRadius: Radius.sm,
            backgroundColor: progress.complete ? colors.accent : colors.accentSoft,
            alignItems: 'center',
            justifyContent: 'center',
          }}>
          <Icon
            name={progress.complete ? 'trophy' : 'ticket'}
            size={19}
            color={progress.complete ? colors.onAccent : colors.tint}
          />
        </View>
        <View style={{ flex: 1 }}>
          <Text variant="heading">Booth passport</Text>
          <Text variant="subhead" tone="secondary">
            {progressLabel(progress)}
          </Text>
        </View>
      </View>
      <View
        style={{
          height: 8,
          borderRadius: 4,
          backgroundColor: colors.fill,
          overflow: 'hidden',
        }}>
        <Animated.View
          style={[{ height: 8, borderRadius: 4, backgroundColor: colors.accent }, bar]}
        />
      </View>
      <Text variant="caption" tone="secondary" style={{ fontWeight: '400' }}>
        {milestoneText(progress)}
      </Text>
    </View>
  );
}

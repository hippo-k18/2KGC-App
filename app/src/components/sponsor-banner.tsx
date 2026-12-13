import { useEffect } from 'react';
import { Linking, Pressable, View, type ViewStyle } from 'react-native';
import { Image } from 'expo-image';
import { router } from 'expo-router';
import Animated, { FadeIn, FadeOut, useReducedMotion } from 'react-native-reanimated';

import { BANNER_ASPECT, type BannerPlacement } from '@kgc/shared';

import { Text } from '@/components/text';
import { HAIRLINE, Layout, Radius } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useBannerRotation } from '@/lib/data/sponsor-banners';
import { logSponsorEvent } from '@/lib/sponsor/sponsor-events';

/**
 * One sponsor banner slot (T566): Home, Agenda, Community, Announcements and
 * the leaderboard each place one in their own scroll content, so it moves
 * with the page and never sits over anything. Nothing is drawn, and no space
 * is kept, when no banner runs in this placement today.
 *
 * Whova's banner is a wide strip that rotates. This one is 4:1, rounded like
 * the cards around it, and labelled "Sponsored" under the art so an
 * advertisement never passes for content.
 *
 * A showing counts as one impression when the banner comes on screen in view
 * (its screen focused, the app open), and a tap counts before it opens the
 * sponsor's page or link. The counts are capped per person per day on the
 * server, so leaving Home open all afternoon does not inflate a report.
 */
export function SponsorBanner({ placement, style }: { placement: BannerPlacement; style?: ViewStyle }) {
  const colors = useTheme();
  const reduce = useReducedMotion();
  const { banner, sponsorName, visible } = useBannerRotation(placement);

  const id = banner?.id;
  const sponsorId = banner?.sponsorId;
  useEffect(() => {
    if (!visible || !id || !sponsorId) return;
    logSponsorEvent({ sponsorId, placement, kind: 'impression', bannerId: id });
  }, [visible, id, sponsorId, placement]);

  if (!banner) return null;

  const open = () => {
    logSponsorEvent({ sponsorId: banner.sponsorId, placement, kind: 'tap', bannerId: banner.id });
    if (banner.link === 'url' && banner.url) void Linking.openURL(banner.url).catch(() => undefined);
    else router.push({ pathname: '/people/sponsor/[id]', params: { id: banner.sponsorId } });
  };
  const label = banner.alt ?? sponsorName ?? 'Sponsor';

  return (
    <View style={[{ paddingHorizontal: Layout.cardGutter, gap: 4 }, style]}>
      <Pressable
        onPress={open}
        accessibilityRole={banner.link === 'url' ? 'link' : 'button'}
        accessibilityLabel={`Sponsored: ${label}`}
        accessibilityHint={banner.link === 'url' ? 'Opens their website' : 'Opens their sponsor page'}
        style={({ pressed }) => ({ opacity: pressed ? 0.85 : 1 })}>
        <View
          style={{
            aspectRatio: BANNER_ASPECT,
            borderRadius: Radius.md,
            overflow: 'hidden',
            borderWidth: HAIRLINE,
            borderColor: colors.hairline,
            backgroundColor: colors.surface,
          }}>
          <Animated.View
            key={banner.id}
            entering={reduce ? undefined : FadeIn.duration(300)}
            exiting={reduce ? undefined : FadeOut.duration(200)}
            style={{ flex: 1 }}>
            <Image
              source={{ uri: banner.imageURL }}
              style={{ flex: 1 }}
              contentFit="cover"
              accessible={false}
              transition={0}
            />
          </Animated.View>
        </View>
      </Pressable>
      <Text variant="caption" tone="tertiary" style={{ textAlign: 'right' }} importantForAccessibility="no">
        Sponsored{sponsorName ? ` by ${sponsorName}` : ''}
      </Text>
    </View>
  );
}

import { View } from 'react-native';
import Animated, {
  Extrapolation,
  interpolate,
  useAnimatedStyle,
  type SharedValue,
} from 'react-native-reanimated';

import { DECORATIVE } from '@/components/a11y';
import { SponsorLogo } from '@/components/sponsor-logo';
import { Text } from '@/components/text';
import { Layout, Radius } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

export const HERO_HEIGHT = 228;

/**
 * The showcase's hero: the Home hero's colours with depth that answers the
 * scroll. Three layers move at different rates (the rings slowest, the logo
 * cluster faster, the title fastest and fading), so the card reads as having
 * thickness rather than as a flat banner. Pulling down past the top stretches
 * it, the iOS habit for a header image.
 *
 * All of it runs on the UI thread from one shared scroll offset.
 */
export function ShowcaseHero({
  scrollY,
  title,
  subtitle,
  featured,
}: {
  scrollY: SharedValue<number>;
  title: string;
  subtitle: string;
  /** Up to three top-tier logos for the cluster. */
  featured: { id: string; name: string; logoURL?: string }[];
}) {
  const colors = useTheme();

  const card = useAnimatedStyle(() => {
    const y = scrollY.value;
    return {
      transform: [
        // Slower than the content under it, which is the parallax. Capped so
        // the card never slides out from under the passport card below it.
        { translateY: y < 0 ? y * 0.5 : Math.min(y * 0.35, 60) },
        { scale: interpolate(y, [-160, 0], [1.12, 1], Extrapolation.CLAMP) },
      ],
    };
  });
  const rings = useAnimatedStyle(() => ({
    transform: [
      { translateY: scrollY.value * 0.18 },
      { rotate: `${interpolate(scrollY.value, [-200, 400], [-8, 18])}deg` },
    ],
  }));
  const cluster = useAnimatedStyle(() => ({
    transform: [{ translateY: scrollY.value * -0.22 }],
    opacity: interpolate(scrollY.value, [0, 160], [1, 0.2], Extrapolation.CLAMP),
  }));
  const words = useAnimatedStyle(() => ({
    transform: [{ translateY: scrollY.value * -0.12 }],
    opacity: interpolate(scrollY.value, [0, 150], [1, 0], Extrapolation.CLAMP),
  }));

  return (
    <Animated.View
      style={[
        {
          height: HERO_HEIGHT,
          marginHorizontal: Layout.cardGutter,
          borderRadius: Radius.hero,
          backgroundColor: colors.heroCard,
          borderWidth: 1,
          borderColor: colors.heroBorder,
          overflow: 'hidden',
        },
        card,
      ]}>
      <Animated.View
        style={[{ position: 'absolute', right: -70, top: -60, width: 260, height: 260 }, rings]}
        {...DECORATIVE}>
        {[260, 190, 120].map((d) => (
          <View
            key={d}
            style={{
              position: 'absolute',
              right: (260 - d) / 2,
              top: (260 - d) / 2,
              width: d,
              height: d,
              borderRadius: d / 2,
              borderWidth: 18,
              borderColor: colors.heroPillFill,
            }}
          />
        ))}
      </Animated.View>

      {featured.length ? (
        <Animated.View
          style={[{ position: 'absolute', right: 22, top: 26, width: 132, height: 120 }, cluster]}
          {...DECORATIVE}>
          {featured.slice(0, 3).map((s, i) => (
            <View
              key={s.id}
              style={{
                position: 'absolute',
                left: [0, 58, 24][i],
                top: [8, 0, 58][i],
                transform: [{ rotate: `${[-8, 6, -2][i]}deg` }],
                borderRadius: Radius.md,
                overflow: 'hidden',
              }}>
              <SponsorLogo name={s.name} logoURL={s.logoURL} id={s.id} size={[62, 70, 58][i]} />
            </View>
          ))}
        </Animated.View>
      ) : null}

      <Animated.View
        style={[{ position: 'absolute', left: 22, right: 22, bottom: 44, gap: 4 }, words]}>
        <Text
          variant="largeTitle"
          accessibilityRole="header"
          style={{ color: colors.onHero, fontSize: 30 }}>
          {title}
        </Text>
        <Text variant="callout" style={{ color: colors.heroMuted }}>
          {subtitle}
        </Text>
      </Animated.View>
    </Animated.View>
  );
}

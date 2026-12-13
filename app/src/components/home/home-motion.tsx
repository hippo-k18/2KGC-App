import { useEffect, useState, type ReactNode } from 'react';
import { View } from 'react-native';
import Animated, { FadeIn, FadeInDown, FadeOut, useReducedMotion } from 'react-native-reanimated';

import { DECORATIVE } from '@/components/a11y';
import { Icon } from '@/components/icon';
import { Text } from '@/components/text';
import { HAIRLINE, Layout, Radius } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { formatDayLong } from '@/lib/data/sessions';

/** Delay between one Home section's entrance and the next. */
const STAGGER_MS = 50;
/** Sections after this many come in together; a long stagger reads as slow. */
const STAGGER_CAP = 6;

/**
 * A Home section that slides up a few points and fades in when it first
 * mounts, a beat after the one above it. Nothing moves when the system's
 * Reduce Motion is on.
 */
export function Enter({ index, children }: { index: number; children: ReactNode }) {
  const reduce = useReducedMotion();
  return (
    <Animated.View
      entering={
        reduce
          ? undefined
          : FadeInDown.duration(320).delay(Math.min(index, STAGGER_CAP) * STAGGER_MS)
      }>
      {children}
    </Animated.View>
  );
}

/**
 * "KGC 2027 starts in 152 days": the strip above the hero before the event.
 */
export function PreEventStrip({ line, firstDay }: { line: string; firstDay: string }) {
  const colors = useTheme();
  const date = formatDayLong(firstDay);
  return (
    <View
      accessible
      accessibilityLabel={date ? `${line}, ${date}` : line}
      style={{
        marginHorizontal: Layout.cardGutter,
        marginBottom: 12,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        paddingHorizontal: 14,
        paddingVertical: 12,
        borderRadius: Radius.lg,
        borderWidth: HAIRLINE,
        borderColor: colors.hairline,
        backgroundColor: colors.accentTint,
      }}>
      <Icon name="calendar" size={20} weight="regular" color={colors.tint} />
      <View style={{ flex: 1, gap: 1 }}>
        <Text variant="heading">{line}</Text>
        {date ? (
          <Text variant="subhead" tone="secondary">
            {date}
          </Text>
        ) : null}
      </View>
    </View>
  );
}

/**
 * The small "Updated" note after a pull to refresh. It fades in, stays for a
 * moment and fades out; `stamp` changing is what shows it again.
 */
export function RefreshedNote({ stamp }: { stamp: number }) {
  const colors = useTheme();
  const reduce = useReducedMotion();
  const [shown, setShown] = useState(false);
  useEffect(() => {
    if (!stamp) return;
    setShown(true);
    const id = setTimeout(() => setShown(false), 1800);
    return () => clearTimeout(id);
  }, [stamp]);
  if (!shown) return null;
  return (
    <Animated.View
      entering={reduce ? undefined : FadeIn.duration(200)}
      exiting={reduce ? undefined : FadeOut.duration(300)}
      accessibilityLiveRegion="polite"
      pointerEvents="none"
      // Floats over the top of the page instead of taking a row in it: mounted
      // inline, it pushed everything down 35 pt and back up again (T574).
      style={{ position: 'absolute', top: 0, left: 0, right: 0, zIndex: 10, alignItems: 'center' }}>
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: 6,
          paddingHorizontal: 12,
          paddingVertical: 5,
          borderRadius: Radius.pill,
          backgroundColor: colors.accentSoft,
        }}>
        <View {...DECORATIVE}>
          <Icon name="checkmark" size={12} color={colors.tint} />
        </View>
        <Text variant="label" tone="tint">
          Updated
        </Text>
      </View>
    </Animated.View>
  );
}

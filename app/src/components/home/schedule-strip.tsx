import { useState, type ReactNode } from 'react';
import { Pressable, View } from 'react-native';
import Animated, {
  FadeIn,
  FadeOut,
  LinearTransition,
  useAnimatedStyle,
  useReducedMotion,
  withSpring,
} from 'react-native-reanimated';

import { DECORATIVE } from '@/components/a11y';
import { Icon } from '@/components/icon';
import { Text } from '@/components/text';
import { HAIRLINE, Layout, Radius, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { formatTime } from '@/lib/data/sessions';

import { summaryLine, type ScheduleSummary } from './home-core';

const SPRING = { damping: 20, stiffness: 260, mass: 0.8 } as const;

/**
 * Home's one schedule element: a single row, "Next 11:00 Finding the
 * bottleneck" over "2 more today · 1 saved", that opens in place to the rest
 * (what else is on, the next sessions, My day, schedule changes). Unread
 * schedule changes are a small count badge on the row's node, not a card of
 * their own.
 *
 * Collapsed by default, so the Explore icons above and the people below stay
 * on the first screen. The open state animates its height with a layout
 * transition, which Reanimated skips under Reduce Motion.
 */
export function ScheduleStrip<S extends { id: string; title: string; startsAtLocal: string }>({
  summary,
  children,
}: {
  summary: ScheduleSummary<S>;
  /** What the strip opens to. */
  children: ReactNode;
}) {
  const colors = useTheme();
  const reduce = useReducedMotion();
  const [open, setOpen] = useState(false);
  const line = summaryLine(summary);
  const time = summary.first ? formatTime(summary.first.startsAtLocal) : '';
  const headline = summary.first
    ? `${summary.label} ${time ? `${time} ` : ''}${summary.first.title}`
    : 'Changes to your schedule';

  const chevron = useAnimatedStyle(() => ({
    transform: [{ rotate: withSpring(open ? '180deg' : '0deg', reduce ? { duration: 0 } : SPRING) }],
  }));

  return (
    <Animated.View
      layout={LinearTransition.springify().damping(20).stiffness(220)}
      style={{
        marginHorizontal: Layout.cardGutter,
        marginTop: Layout.sectionTop,
        borderRadius: Radius.lg,
        borderWidth: HAIRLINE,
        borderColor: colors.hairline,
        backgroundColor: colors.surface,
        overflow: 'hidden',
      }}>
      <Pressable
        onPress={() => setOpen((v) => !v)}
        testID="schedule-strip"
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityLabel={`${headline}. ${line}`}
        accessibilityHint={open ? 'Hides the rest of your schedule' : 'Shows the rest of your schedule'}
        style={({ pressed }) => ({
          flexDirection: 'row',
          alignItems: 'center',
          gap: 12,
          minHeight: 60,
          paddingHorizontal: Spacing.md,
          paddingVertical: 10,
          backgroundColor: pressed ? colors.surfacePressed : 'transparent',
        })}>
        <View
          style={{
            width: 36,
            height: 36,
            borderRadius: 18,
            backgroundColor: colors.accentSoft,
            alignItems: 'center',
            justifyContent: 'center',
          }}
          {...DECORATIVE}>
          <Icon name="calendar" size={18} color={colors.tint} />
          {summary.changes ? (
            <View
              style={{
                position: 'absolute',
                top: -3,
                right: -5,
                minWidth: 18,
                height: 18,
                paddingHorizontal: 4,
                borderRadius: 9,
                backgroundColor: colors.alert,
                borderWidth: 2,
                borderColor: colors.surface,
                alignItems: 'center',
                justifyContent: 'center',
              }}>
              <Text
                variant="label"
                allowFontScaling={false}
                style={{ fontSize: 10, lineHeight: 12, color: colors.onAlert }}>
                {summary.changes}
              </Text>
            </View>
          ) : null}
        </View>
        <View style={{ flex: 1, gap: 2 }}>
          <Text variant="heading" numberOfLines={1} style={{ fontSize: 15 }}>
            {headline}
          </Text>
          {line ? (
            <Text variant="subhead" tone="secondary" numberOfLines={1}>
              {line}
            </Text>
          ) : null}
        </View>
        <Animated.View style={chevron} {...DECORATIVE}>
          <Icon name="chevron.down" size={14} color={colors.chevron} />
        </Animated.View>
      </Pressable>
      {open ? (
        <Animated.View
          entering={FadeIn.duration(180)}
          exiting={FadeOut.duration(120)}
          style={{ borderTopWidth: HAIRLINE, borderTopColor: colors.hairline }}>
          {children}
        </Animated.View>
      ) : null}
    </Animated.View>
  );
}

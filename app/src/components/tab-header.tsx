import { useIsFocused } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useState, type ReactNode } from 'react';
import { Pressable, View } from 'react-native';
import Animated, {
  interpolate,
  useAnimatedStyle,
  useDerivedValue,
  useReducedMotion,
  useSharedValue,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Avatar } from '@/components/avatar';
import { GraphBackdrop } from '@/components/graph/graph-backdrop';
import { ROUND_BUTTON } from '@/components/round-button';
import { SearchField, type SearchFieldProps } from '@/components/search-field';
import { SegmentedControl } from '@/components/segmented-control';
import { Text } from '@/components/text';
import { HAIRLINE, HIT_TARGET, Layout } from '@/constants/theme';
import { COMPACT_BAR, collapseDistance, collapseProgress } from '@/hooks/collapsing-title-core';
import type { CollapsingTitle } from '@/hooks/use-collapsing-title';
import { useScheme, useTheme } from '@/hooks/use-theme';

/** The graph backdrop behind a large title: its box at the title's right. */
const BACKDROP_W = 220;
const BACKDROP_H = 84;

export interface HeaderSegments {
  options: readonly string[];
  /** Index into `options`. */
  value: number;
  onChange: (next: number) => void;
  /** Spoken name of the control. */
  label?: string;
}

/**
 * The top of every tab root: no bar and no fill, an iOS large title on the
 * page background, and 40pt round buttons on the right (Messages, your
 * avatar, New topic). Optional rows below it: a search field, a segmented
 * control, and anything else the screen passes as `children` (a chip row).
 *
 * The title is drawn in a plain view on both platforms rather than through
 * the native stack's `headerLargeTitle`: tab roots carry their search and
 * segment rows in the same block, and a native large title would put those in
 * the scroll view, under a translucent bar, on iOS only. The block sits at the
 * safe-area top, so the title clears the clock on every phone.
 *
 * ## Collapsing on scroll
 *
 * Given `collapse` (from `useCollapsingTitle`, whose `scrollProps` go on the
 * screen's list), the title block shrinks into a 44pt compact bar as the list
 * scrolls, with the title small and centred in it, as iOS does. The rows below
 * stay pinned under the bar because they are outside the list.
 *
 * The block is clipped from the top and anchored at its bottom, so the
 * trailing buttons end up inside the compact bar. Its open height is measured,
 * not assumed, so a title that grows with Dynamic Type collapses by however
 * much more it takes. With Reduce Motion the large title does not slide or
 * scale: it fades out and the compact one fades in.
 *
 * Only the focused screen sets the status bar. Tab roots stay mounted behind
 * other tabs and pushed screens, and a mounted <StatusBar> keeps its style.
 */
export function TabHeader({
  title,
  eyebrow,
  trailing,
  search,
  segments,
  collapse,
  children,
}: {
  title: string;
  /** A short line above the title: Home's date. */
  eyebrow?: string;
  /** Round buttons, right of the title. */
  trailing?: ReactNode;
  search?: SearchFieldProps;
  segments?: HeaderSegments;
  /** Collapse the title as the screen's list scrolls. */
  collapse?: CollapsingTitle;
  children?: ReactNode;
}) {
  const colors = useTheme();
  const scheme = useScheme();
  const insets = useSafeAreaInsets();
  const focused = useIsFocused();
  const reduceMotion = useReducedMotion();
  const [expanded, setExpanded] = useState(0);
  const [trailingWidth, setTrailingWidth] = useState(0);

  // Worklets copy what they close over to the UI thread, and the scroll
  // handler inside `collapse` cannot be copied. So they close over the three
  // shared values alone, with stand-ins for a header that does not collapse.
  const still = useSharedValue(0);
  const offset = collapse?.offset ?? still;
  const distance = collapse?.distance ?? still;
  const enabled = collapse?.enabled ?? still;
  const collapsing = Boolean(collapse);

  const progress = useDerivedValue(() =>
    collapseProgress(offset.value, distance.value, enabled.value === 1),
  );

  const blockStyle = useAnimatedStyle(() => {
    if (!collapsing || !expanded) return {};
    return { height: expanded - progress.value * distance.value };
  });
  const largeStyle = useAnimatedStyle(() => {
    const p = progress.value;
    const opacity = interpolate(p, [0, 0.6], [1, 0], 'clamp');
    if (reduceMotion) return { opacity };
    return {
      opacity,
      transform: [
        { translateY: interpolate(p, [0, 1], [0, -6]) },
        { scale: interpolate(p, [0, 1], [1, 0.82]) },
      ],
    };
  });
  const compactStyle = useAnimatedStyle(() => {
    const p = progress.value;
    const opacity = interpolate(p, [0.55, 1], [0, 1], 'clamp');
    if (reduceMotion) return { opacity };
    return { opacity, transform: [{ translateY: interpolate(p, [0.55, 1], [6, 0], 'clamp') }] };
  });
  const trailingStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: interpolate(progress.value, [0, 1], [0, 2]) }],
  }));
  const ruleStyle = useAnimatedStyle(() => ({ opacity: progress.value }));
  const backdropStyle = useAnimatedStyle(() => ({
    opacity: interpolate(progress.value, [0, 0.5], [1, 0], 'clamp'),
  }));

  return (
    <View style={{ backgroundColor: colors.background, paddingTop: insets.top }}>
      {focused ? <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} /> : null}
      <Animated.View
        style={[{ overflow: 'hidden', justifyContent: 'flex-end' }, blockStyle]}>
        <View
          onLayout={(e) => {
            const height = Math.round(e.nativeEvent.layout.height);
            if (height <= expanded) return;
            setExpanded(height);
            collapse?.setDistance(collapseDistance(height, COMPACT_BAR));
          }}
          // This view's height is the open height. The shrinking block
          // around it still squeezes it on iOS, so onLayout above only ever
          // takes a larger reading: a smaller one, fed back as the distance,
          // shrank the distance every frame until nothing collapsed.
          style={{
            flexShrink: 0,
            flexDirection: 'row',
            alignItems: 'flex-end',
            gap: 12,
            paddingTop: 8,
            paddingHorizontal: Layout.titleGutter,
          }}>
          {/*
            The app's graph motif, faint behind the large title's right side
            (T491). It fades with the title as the list scrolls.
          */}
          <Animated.View
            pointerEvents="none"
            style={[{ position: 'absolute', right: 0, top: 0, bottom: 0, width: BACKDROP_W }, backdropStyle]}>
            <GraphBackdrop seed={title} width={BACKDROP_W} height={BACKDROP_H} />
          </Animated.View>
          <Animated.View style={[{ flex: 1, gap: 2, transformOrigin: 'left bottom' }, largeStyle]}>
            {eyebrow ? (
              <Text variant="subhead" tone="secondary" style={{ fontWeight: '600' }}>
                {eyebrow}
              </Text>
            ) : null}
            <Text variant="largeTitle" accessibilityRole="header">
              {title}
            </Text>
          </Animated.View>
          {trailing ? (
            <Animated.View
              onLayout={(e) => setTrailingWidth(Math.ceil(e.nativeEvent.layout.width))}
              style={[
                { flexDirection: 'row', alignItems: 'center', gap: 10, paddingBottom: 4 },
                trailingStyle,
              ]}>
              {trailing}
            </Animated.View>
          ) : null}
        </View>
        {collapse ? (
          // The compact title. The large one above stays the spoken header, so
          // this copy is hidden from VoiceOver and TalkBack.
          <Animated.View
            pointerEvents="none"
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
            style={[
              {
                position: 'absolute',
                top: 0,
                left: 0,
                right: 0,
                height: COMPACT_BAR,
                alignItems: 'center',
                justifyContent: 'center',
                paddingHorizontal: Layout.titleGutter + (trailingWidth ? trailingWidth + 12 : 0),
              },
              compactStyle,
            ]}>
            <Text variant="title3" numberOfLines={1} maxFontSizeMultiplier={1.6}>
              {title}
            </Text>
          </Animated.View>
        ) : null}
      </Animated.View>
      {segments ? (
        <SegmentedControl
          options={segments.options}
          value={segments.value}
          onChange={segments.onChange}
          label={segments.label}
          style={{ marginHorizontal: Layout.cardGutter, marginTop: 14 }}
        />
      ) : null}
      {search ? (
        <SearchField {...search} style={{ marginHorizontal: Layout.cardGutter, marginTop: 12 }} />
      ) : null}
      {children}
      <View style={{ height: 8 }} />
      {collapse ? (
        // A hairline under the pinned rows once content scrolls beneath them.
        <Animated.View
          pointerEvents="none"
          style={[
            {
              position: 'absolute',
              left: 0,
              right: 0,
              bottom: 0,
              height: HAIRLINE,
              backgroundColor: colors.hairline,
            },
            ruleStyle,
          ]}
        />
      ) : null}
    </View>
  );
}

/**
 * Your avatar as a 40pt round button: Home's link to the profile.
 */
export function ProfileButton({
  name,
  photoURL,
  company,
  seed,
  interests,
  variant,
  onPress,
}: {
  name: string;
  photoURL?: string;
  company?: string;
  /** The uid, so the drawing matches Me. */
  seed?: string;
  interests?: string[];
  variant?: number;
  onPress: () => void;
}) {
  const slop = (HIT_TARGET - ROUND_BUTTON) / 2;
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${name}, profile`}
      hitSlop={slop}
      style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}>
      <Avatar
        name={name}
        photoURL={photoURL}
        company={company}
        size={ROUND_BUTTON}
        self
        seed={seed}
        interests={interests}
        variant={variant}
      />
    </Pressable>
  );
}

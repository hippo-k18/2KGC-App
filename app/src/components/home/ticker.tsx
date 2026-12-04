import { useCallback, useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Pressable, View, type LayoutChangeEvent } from 'react-native';
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated';
import { useIsFocused, useRouter, type Href } from 'expo-router';

import { DECORATIVE } from '@/components/a11y';
import { Text } from '@/components/text';
import { HAIRLINE, Layout, Radius } from '@/constants/theme';
import { useAppActive } from '@/hooks/use-motion-allowed';
import { useTheme } from '@/hooks/use-theme';

import { itemUnderTap, loopDuration, TICKER_ROW_INSET, tickerKey, type TickerItem } from './ticker-core';

/** Strip height. The whole strip is the touch target, so it is 44 with its slop. */
const HEIGHT = 34;
const SLOP = (44 - HEIGHT) / 2;
/** Space between two items, where the node separator sits. */
const GAP = 28;
/** Without motion, each item stays this long before the next replaces it. */
const STILL_MS = 6000;

/** Whether VoiceOver or TalkBack is on, kept current. */
function useScreenReader(): boolean {
  const [on, setOn] = useState(false);
  useEffect(() => {
    let live = true;
    AccessibilityInfo.isScreenReaderEnabled().then((v) => live && setOn(v));
    const sub = AccessibilityInfo.addEventListener('screenReaderChanged', setOn);
    return () => {
      live = false;
      sub.remove();
    };
  }, []);
  return on;
}

/**
 * The scrolling line at the very top of Home: schedule changes, what is on,
 * what is next, announcements and sponsors, one after the other, moving left
 * at reading speed (`ticker-core.ts` builds the list and does the sums).
 *
 * - Touching the strip holds it still; letting go carries on from there.
 * - A tap opens the item under the finger.
 * - Reduce Motion, or a screen reader: nothing moves. One item shows at a
 *   time and the next replaces it every few seconds (not under a screen
 *   reader, where the strip is an adjustable element: swipe up or down to
 *   step through the items, double tap to open the one read out).
 *
 * The loop is drawn twice end to end, so the seam never shows.
 */
export function Ticker({ items }: { items: TickerItem[] }) {
  const colors = useTheme();
  const router = useRouter();
  const reduce = useReducedMotion();
  const reader = useScreenReader();
  const still = reduce || reader;

  const open = useCallback((item: TickerItem | undefined) => {
    if (item) router.push(item.href as Href);
  }, [router]);

  if (!items.length) return null;

  return (
    <View
      testID="home-ticker"
      style={{
        marginHorizontal: Layout.cardGutter,
        marginBottom: 12,
        height: HEIGHT,
        borderRadius: Radius.pill,
        borderWidth: HAIRLINE,
        borderColor: colors.hairline,
        backgroundColor: colors.surface,
        flexDirection: 'row',
        alignItems: 'center',
        overflow: 'hidden',
      }}>
      <LiveNode />
      {still ? (
        <StillTicker items={items} onOpen={open} cycle={!reader} />
      ) : (
        // Keyed on the items: a changed list is a fresh row whose items all
        // report their widths again (see `tickerKey`).
        <MovingTicker key={tickerKey(items)} items={items} onOpen={open} />
      )}
    </View>
  );
}

/** The small pulsing node at the left end: a graph node, not a "breaking news" dot. */
function LiveNode() {
  const colors = useTheme();
  return (
    <View
      style={{ width: 34, height: HEIGHT, alignItems: 'center', justifyContent: 'center' }}
      {...DECORATIVE}>
      <View
        style={{
          width: 14,
          height: 14,
          borderRadius: 7,
          borderWidth: 1.5,
          borderColor: colors.accent,
          alignItems: 'center',
          justifyContent: 'center',
        }}>
        <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: colors.accent }} />
      </View>
      <View
        style={{
          position: 'absolute',
          right: 0,
          top: 8,
          bottom: 8,
          width: HAIRLINE,
          backgroundColor: colors.hairline,
        }}
      />
    </View>
  );
}

function ItemText({ item }: { item: TickerItem }) {
  const colors = useTheme();
  return (
    <Text variant="subhead" numberOfLines={1} allowFontScaling={false}>
      <Text
        variant="subhead"
        allowFontScaling={false}
        style={{ fontWeight: '700', color: item.kind === 'change' ? colors.alert : colors.tint }}>
        {item.tag}
      </Text>
      <Text variant="subhead" allowFontScaling={false} style={{ color: colors.textBody }}>
        {'  '}
        {item.text}
      </Text>
    </Text>
  );
}

function MovingTicker({
  items,
  onOpen,
}: {
  items: TickerItem[];
  onOpen: (item: TickerItem | undefined) => void;
}) {
  const colors = useTheme();
  const tx = useSharedValue(0);
  const [widths, setWidths] = useState<number[]>([]);
  const measured = widths.length === items.length && widths.every((w) => w > 0);
  const total = measured ? widths.reduce((a, b) => a + b, 0) : 0;
  const held = useRef(false);
  // Home stays mounted under the other tabs: only move while it is on show and
  // the app is in front, so a hidden strip does not draw every frame.
  const focused = useIsFocused();
  const active = useAppActive();
  const showing = focused && active;

  const run = useCallback(
    (from: number) => {
      if (total <= 0) return;
      const full = loopDuration(total);
      const rest = loopDuration(total + from);
      tx.value = from;
      tx.value = withSequence(
        withTiming(-total, { duration: rest, easing: Easing.linear }),
        withRepeat(
          withSequence(withTiming(0, { duration: 0 }), withTiming(-total, { duration: full, easing: Easing.linear })),
          -1,
          false,
        ),
      );
    },
    [total, tx],
  );

  // Starts once measured, and carries on from where it stopped when Home
  // comes back into view.
  useEffect(() => {
    if (!showing) return;
    if (!held.current) run(tx.value);
    return () => cancelAnimation(tx);
  }, [run, tx, showing]);

  const style = useAnimatedStyle(() => ({ transform: [{ translateX: tx.value }] }));

  const onItemLayout = (i: number) => (e: LayoutChangeEvent) => {
    const w = e.nativeEvent.layout.width;
    setWidths((prev) => {
      if (prev[i] === w) return prev;
      const next = prev.length === items.length ? [...prev] : Array<number>(items.length).fill(0);
      next[i] = w;
      return next;
    });
  };

  const row = (copy: number) =>
    items.map((item, i) => (
      <View
        key={`${copy}-${item.kind}-${item.id}`}
        onLayout={copy === 0 ? onItemLayout(i) : undefined}
        style={{ flexDirection: 'row', alignItems: 'center', paddingRight: GAP }}>
        <ItemText item={item} />
        <View
          style={{
            position: 'absolute',
            right: GAP / 2 - 2,
            width: 4,
            height: 4,
            borderRadius: 2,
            backgroundColor: colors.textTertiary,
          }}
          {...DECORATIVE}
        />
      </View>
    ));

  return (
    <Pressable
      style={{ flex: 1, height: HEIGHT, overflow: 'hidden', justifyContent: 'center' }}
      hitSlop={{ top: SLOP, bottom: SLOP }}
      onPressIn={() => {
        held.current = true;
        cancelAnimation(tx);
      }}
      onPressOut={() => {
        held.current = false;
        if (showing) run(tx.value);
      }}
      onPress={(e) => {
        const i = itemUnderTap(e.nativeEvent.locationX, -tx.value, widths);
        onOpen(items[i]);
      }}
      accessibilityRole="button"
      accessibilityLabel={`Latest: ${items.map((i) => `${i.tag}, ${i.text}`).join('. ')}`}
      accessibilityHint="Opens the item under your finger">
      <Animated.View style={[{ flexDirection: 'row', paddingLeft: TICKER_ROW_INSET }, style]}>
        {row(0)}
        {measured ? row(1) : null}
      </Animated.View>
    </Pressable>
  );
}

/**
 * Reduce Motion and screen readers: one item at a time, no sliding. Under a
 * screen reader it waits for the reader instead of changing on its own.
 */
function StillTicker({
  items,
  onOpen,
  cycle,
}: {
  items: TickerItem[];
  onOpen: (item: TickerItem | undefined) => void;
  cycle: boolean;
}) {
  const [index, setIndex] = useState(0);
  const at = items.length ? index % items.length : 0;
  const item = items[at];

  useEffect(() => {
    if (!cycle || items.length < 2) return;
    const id = setInterval(() => setIndex((i) => i + 1), STILL_MS);
    return () => clearInterval(id);
  }, [cycle, items.length]);

  if (!item) return null;
  return (
    <Pressable
      style={{ flex: 1, height: HEIGHT, justifyContent: 'center', paddingHorizontal: 12 }}
      hitSlop={{ top: SLOP, bottom: SLOP }}
      onPress={() => onOpen(item)}
      accessible
      accessibilityRole="adjustable"
      accessibilityLabel={`${item.tag}, ${item.text}`}
      accessibilityValue={{ text: `${at + 1} of ${items.length}` }}
      accessibilityHint="Swipe up or down for the other items. Double tap to open."
      accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }, { name: 'activate' }]}
      onAccessibilityAction={(e) => {
        if (e.nativeEvent.actionName === 'increment') setIndex(at + 1);
        else if (e.nativeEvent.actionName === 'decrement') setIndex(at - 1 + items.length);
        else onOpen(item);
      }}>
      <ItemText item={item} />
    </Pressable>
  );
}

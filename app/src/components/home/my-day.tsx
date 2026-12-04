import { useEffect, type ReactNode } from 'react';
import { Pressable, View } from 'react-native';
import Animated, {
  cancelAnimation,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated';

import { DECORATIVE } from '@/components/a11y';
import { Text } from '@/components/text';
import { buildMyDay, formatSpan, type DayItem } from '@/components/home/home-core';
import { HAIRLINE, HIT_TARGET, Radius, Spacing } from '@/constants/theme';
import { useMotionAllowed } from '@/hooks/use-motion-allowed';
import { useTheme } from '@/hooks/use-theme';
import { formatDuration, formatTime, type Session } from '@/lib/data/sessions';

/** The time column. Wide enough for "12:30 PM" at the default text size. */
const TIME_COLUMN = 64;
/** The rail the dots sit on. */
const RAIL = 16;
const DOT = 10;
const PROGRESS_HEIGHT = 3;

/**
 * "My day": one day of saved sessions as a vertical timeline, with the free
 * time between them and a marker where the clock is.
 *
 * The session that is on carries a thin progress bar instead of a separate
 * marker, and moves as `stamp` changes (the caller ticks it every 30 s). The
 * layout is `buildMyDay` in `home-core.ts`; this only draws it.
 *
 * `limit` trims the compact version on Home to the items around now, so the
 * card shows what is relevant rather than the first four of the morning.
 */
export function MyDayTimeline({
  sessions,
  stamp,
  onOpen,
  limit,
}: {
  sessions: Session[];
  stamp: string;
  onOpen: (id: string) => void;
  limit?: number;
}) {
  const colors = useTheme();
  const all = buildMyDay(sessions, stamp);
  const items = limit ? around(all, limit) : all;

  return (
    <View
      style={{
        backgroundColor: colors.surface,
        borderRadius: Radius.lg,
        borderWidth: HAIRLINE,
        borderColor: colors.hairline,
        paddingVertical: Spacing.sm,
        paddingHorizontal: 14,
      }}>
      {items.map((item, i) => (
        <Row
          key={item.kind === 'session' ? item.session.id : `${item.kind}-${i}`}
          item={item}
          first={i === 0}
          last={i === items.length - 1}
          onOpen={onOpen}
        />
      ))}
    </View>
  );
}

/** `limit` items, starting just before whatever is live or next. */
function around<S extends { startsAtLocal: string; endsAtLocal: string }>(
  items: DayItem<S>[],
  limit: number,
): DayItem<S>[] {
  const focus = items.findIndex(
    (it) =>
      it.kind === 'now' ||
      (it.kind === 'free' && it.current) ||
      (it.kind === 'session' && it.state !== 'past'),
  );
  const start = Math.max(0, Math.min(focus < 0 ? items.length - limit : focus - 1, items.length - limit));
  return items.slice(start, start + limit);
}

function Row({
  item,
  first,
  last,
  onOpen,
}: {
  item: DayItem<Session>;
  first: boolean;
  last: boolean;
  onOpen: (id: string) => void;
}) {
  const colors = useTheme();

  const rail = (dot: ReactNode) => (
    <View style={{ width: RAIL, alignItems: 'center', alignSelf: 'stretch' }} {...DECORATIVE}>
      <View
        style={{
          position: 'absolute',
          top: first ? 18 : 0,
          bottom: last ? undefined : 0,
          height: last ? 18 : undefined,
          width: 2,
          backgroundColor: colors.hairline,
        }}
      />
      <View style={{ marginTop: 13 }}>{dot}</View>
    </View>
  );

  if (item.kind === 'now') {
    return (
      <View
        style={{ flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 32 }}
        accessibilityLabel="Now">
        <View style={{ width: TIME_COLUMN }}>
          <Text variant="label" tone="tint">
            Now
          </Text>
        </View>
        <View style={{ width: RAIL, alignItems: 'center' }}>
          <NowDot />
        </View>
        <View style={{ flex: 1, height: 2, backgroundColor: colors.accent, borderRadius: 1 }} {...DECORATIVE} />
      </View>
    );
  }

  if (item.kind === 'free') {
    const label = `Free for ${formatSpan(item.minutes)}`;
    return (
      <View style={{ flexDirection: 'row', gap: 10, minHeight: 36 }} accessibilityLabel={label}>
        <View style={{ width: TIME_COLUMN, paddingTop: 9 }}>
          <Text variant="subhead" tone="tertiary">
            {formatTime(item.start)}
          </Text>
        </View>
        {rail(
          item.current ? (
            <NowDot />
          ) : (
            <View
              style={{
                width: DOT,
                height: DOT,
                borderRadius: DOT / 2,
                borderWidth: 2,
                borderColor: colors.border,
                backgroundColor: colors.surface,
              }}
            />
          ),
        )}
        <View style={{ flex: 1, paddingTop: 9, paddingBottom: 8 }}>
          <Text variant="subhead" tone={item.current ? 'tint' : 'tertiary'} style={{ fontStyle: 'italic' }}>
            {item.current ? `${label}, now` : label}
          </Text>
        </View>
      </View>
    );
  }

  const s = item.session;
  const live = item.state === 'live';
  const past = item.state === 'past';
  const meta = [formatDuration(s.startsAtLocal, s.endsAtLocal), s.roomName].filter(Boolean).join(', ');
  return (
    <Pressable
      onPress={() => onOpen(s.id)}
      accessibilityRole="button"
      accessibilityLabel={`${formatTime(s.startsAtLocal)}, ${s.title}${live ? ', on now' : ''}${meta ? `, ${meta}` : ''}`}
      style={({ pressed }) => ({
        flexDirection: 'row',
        gap: 10,
        minHeight: HIT_TARGET + 8,
        opacity: pressed ? 0.6 : past ? 0.55 : 1,
      })}>
      <View style={{ width: TIME_COLUMN, paddingTop: 9 }}>
        <Text variant="subhead" tone={live ? 'tint' : 'secondary'} style={{ fontWeight: '600' }}>
          {formatTime(s.startsAtLocal)}
        </Text>
      </View>
      {rail(
        live ? (
          <NowDot />
        ) : (
          <View
            style={{
              width: DOT,
              height: DOT,
              borderRadius: DOT / 2,
              backgroundColor: past ? colors.border : colors.accent,
            }}
          />
        ),
      )}
      <View style={{ flex: 1, paddingTop: 8, paddingBottom: 10, gap: 2 }}>
        <Text variant="heading" numberOfLines={2} style={{ fontSize: 15 }}>
          {s.title}
        </Text>
        {meta ? (
          <Text variant="subhead" tone="secondary" numberOfLines={1}>
            {meta}
          </Text>
        ) : null}
        {live ? <Progress value={item.progress} /> : null}
      </View>
    </Pressable>
  );
}

/** How far through the live session the clock is. Eases to each new value. */
function Progress({ value }: { value: number }) {
  const colors = useTheme();
  const reduce = useReducedMotion();
  const width = useSharedValue(reduce ? value : 0);
  useEffect(() => {
    width.value = reduce ? value : withTiming(value, { duration: 600 });
  }, [value, reduce, width]);
  const style = useAnimatedStyle(() => ({ width: `${Math.round(width.value * 100)}%` }));
  return (
    <View
      style={{
        height: PROGRESS_HEIGHT,
        borderRadius: PROGRESS_HEIGHT / 2,
        backgroundColor: colors.accentSoft,
        marginTop: 6,
        overflow: 'hidden',
      }}
      {...DECORATIVE}>
      <Animated.View style={[{ height: PROGRESS_HEIGHT, backgroundColor: colors.accent }, style]} />
    </View>
  );
}

/** The accent dot that marks now. It breathes, unless motion is reduced. */
export function NowDot({ color }: { color?: string }) {
  const colors = useTheme();
  // Breathes only while Home is on show and the app is in front.
  const motion = useMotionAllowed();
  const halo = useSharedValue(0);
  useEffect(() => {
    if (!motion) {
      cancelAnimation(halo);
      halo.value = 0;
      return;
    }
    halo.value = withRepeat(
      withSequence(withTiming(1, { duration: 1100 }), withTiming(0, { duration: 0 })),
      -1,
    );
    return () => cancelAnimation(halo);
  }, [motion, halo]);
  const haloStyle = useAnimatedStyle(() => ({
    opacity: 0.45 * (1 - halo.value),
    transform: [{ scale: 1 + halo.value * 1.4 }],
  }));
  const fill = color ?? colors.accent;
  return (
    <View style={{ width: DOT, height: DOT }} {...DECORATIVE}>
      {motion ? (
        <Animated.View
          style={[
            { position: 'absolute', width: DOT, height: DOT, borderRadius: DOT / 2, backgroundColor: fill },
            haloStyle,
          ]}
        />
      ) : null}
      <View style={{ width: DOT, height: DOT, borderRadius: DOT / 2, backgroundColor: fill }} />
    </View>
  );
}

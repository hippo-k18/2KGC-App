import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, AppState, Platform, Pressable, View } from 'react-native';
import * as Haptics from 'expo-haptics';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { usePathname, useRouter } from 'expo-router';
import AsyncStorage from '@react-native-async-storage/async-storage';

import { CategoryTile } from '@/components/category-tile';
import { SponsorLogo } from '@/components/sponsor-logo';
import { Icon } from '@/components/icon';
import { Text } from '@/components/text';
import { HAIRLINE, Layout, Radius } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useAnnouncements } from '@/lib/data/announcements';
import {
  BANNER_SHOW_MS,
  bannerTarget,
  markAfterShow,
  moreLabel,
  parseMark,
  planBanners,
  previewBanner,
  type BannerItem,
} from '@/lib/data/banner-core';
import { useSponsors } from '@/lib/data/directory';
import { scopedKey } from '@/lib/conference/conference';

/**
 * Per account and conference, on this phone only (live keys are unchanged).
 * See `banner-core.ts` for what the mark is.
 */
const MARK_KEY = (uid: string) => scopedKey(`kgc.bannerMark.${uid}`);
const ANNOUNCEMENTS_PATH = '/community/announcements';
const LOGO = 36;
/** A swipe up past this, or a flick, dismisses. */
const DISMISS_DRAG = 28;
const DISMISS_VELOCITY = 500;
/** A pull down past this expands the banner, as iOS notifications do. */
const EXPAND_DRAG = 36;
const haptic = (kind: 'show' | 'tick') => {
  if (Platform.OS === 'web') return;
  void (kind === 'show'
    ? Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)
    : Haptics.selectionAsync()
  ).catch(() => undefined);
};
const ENTER_SPRING = { damping: 20, stiffness: 260, mass: 0.8 } as const;

/**
 * Announcements and sponsor messages as a banner at the top of the screen
 * (T523), on iOS and Android, while the app is open.
 *
 * No push reaches a phone today, so this is the main way an announcement is
 * noticed. Mounted once, above every screen, for a signed-in attendee who is
 * past the gates (`_layout.tsx`). It catches up on what arrived while the app
 * was closed when it opens and whenever it returns to the foreground; the
 * rules for what shows, in what order and when it is marked are all in
 * `banner-core.ts`.
 *
 * Calm (T539): first entry to a conference shows nothing for what is already
 * there, a catch-up is one banner with "+N more", and at most one banner goes
 * up every 30 seconds (`banner-core.ts`).
 *
 * Gestures, as iOS notification banners:
 * - tap opens the item (the sponsor for a sponsor message, Announcements for
 *   anything else);
 * - swipe up dismisses it;
 * - pull down expands it in place to the whole message and stops its timer,
 *   the way pulling a notification down opens its long look; a tap then opens
 *   the item. We expand rather than open on a pull because a pull that lands
 *   on a banner is often meant for the screen under it, and expanding is
 *   undone with a swipe up, where an accidental open is a navigation.
 * - the close button dismisses it, for anyone who does not swipe.
 * It slides away by itself after five seconds unless expanded. It covers only
 * its own card: touches outside it reach the screen, including the top of a
 * list and its pull to refresh.
 *
 * Push stays optional and separate: nothing here registers for it.
 *
 * `EXPO_PUBLIC_BANNER_PREVIEW=1` (or `sponsor`, or `announcement`) puts up one
 * sample banner on launch for a screenshot. It stays until swiped or tapped,
 * is never stored and never moves the mark.
 */
export function InAppBanner({ uid }: { uid: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const { announcements, ready } = useAnnouncements();
  const { byId: sponsorsById } = useSponsors();

  /** `undefined` while the stored mark loads; nothing is planned until it has. */
  const [mark, setMark] = useState<number | null | undefined>(undefined);
  /** At most one banner at a time (T539). */
  const [current0, setCurrent] = useState<BannerItem | null>(null);
  const currentRef = useRef(current0);
  currentRef.current = current0;
  /** When the last banner went up, for the 30 s gap. */
  const lastShownAt = useRef<number | null>(null);
  const [active, setActive] = useState(AppState.currentState === 'active');
  /** Bumped on every return to the foreground, to plan again. */
  const [wake, setWake] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setMark(undefined);
    setCurrent(null);
    AsyncStorage.getItem(MARK_KEY(uid))
      .then((raw) => !cancelled && setMark(parseMark(raw)))
      .catch(() => !cancelled && setMark(null));
    return () => {
      cancelled = true;
    };
  }, [uid]);

  const storeMark = useCallback(
    (next: number | null) => {
      setMark(next);
      if (next !== null) void AsyncStorage.setItem(MARK_KEY(uid), String(next)).catch(() => undefined);
    },
    [uid],
  );

  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      setActive(state === 'active');
      if (state === 'active') setWake((n) => n + 1);
      // A banner on screen when the app went away has been shown (and
      // marked); coming back must not show it a second time.
      else setCurrent(null);
    });
    return () => sub.remove();
  }, []);

  useEffect(() => {
    const sample = previewBanner(process.env.EXPO_PUBLIC_BANNER_PREVIEW);
    if (sample) setCurrent(sample);
  }, []);

  const items = useMemo<BannerItem[]>(
    () =>
      announcements.map((a) => ({
        id: a.id,
        title: a.title,
        body: a.body,
        createdAtMs: a.createdAt?.toMillis?.() ?? null,
        ...(a.sponsorId ? { sponsorId: a.sponsorId } : {}),
      })),
    [announcements],
  );

  /** Bumped when the 30 s gap has passed with something waiting. */
  const [tick, setTick] = useState(0);

  // On every delivery, every foreground, every move of the mark, and when a
  // banner leaves or the gap ends. One banner at a time.
  useEffect(() => {
    if (mark === undefined || !active || currentRef.current) return;
    const plan = planBanners({
      items: ready ? items : null,
      mark,
      nowMs: Date.now(),
      lastShownAtMs: lastShownAt.current,
    });
    if (plan.mark !== null) storeMark(plan.mark);
    if (plan.show) {
      lastShownAt.current = Date.now();
      setCurrent(plan.show);
    }
    if (plan.retryAtMs !== null) {
      const t = setTimeout(() => setTick((n) => n + 1), Math.max(0, plan.retryAtMs - Date.now()) + 50);
      return () => clearTimeout(t);
    }
  }, [items, ready, mark, active, wake, tick, current0, storeMark]);

  const current = active ? current0 : null;

  // Shown is when it counts as seen: a crash later in the queue loses nothing.
  useEffect(() => {
    if (!current || mark === undefined) return;
    const next = markAfterShow(mark, current);
    if (next !== mark) storeMark(next);
    // Only on a new banner; the mark it writes must not re-run this.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current?.id]);

  const done = useCallback(() => setCurrent(null), []);

  // Somebody already reading Announcements does not need it slid over the list.
  const onTheList = pathname === ANNOUNCEMENTS_PATH;
  useEffect(() => {
    if (current && onTheList && !current.sponsorId && !current.more) done();
  }, [current, onTheList, done]);

  if (!current) return null;

  const sponsor = current.sponsorId ? (sponsorsById.get(current.sponsorId) ?? null) : null;
  const open = () => {
    const target = bannerTarget(current, (id) => sponsorsById.has(id));
    if (target.kind === 'sponsor') {
      router.push({ pathname: '/people/sponsor/[id]', params: { id: target.id } });
    } else if (!onTheList) {
      router.push(ANNOUNCEMENTS_PATH);
    }
  };

  return (
    <BannerCard
      key={current.id}
      item={current}
      sponsor={sponsor}
      sticky={current.id.startsWith('demo-banner-')}
      onOpen={open}
      onDone={done}
    />
  );
}

/** One banner: slides in, waits, slides out. Keyed per item so each starts fresh. */
function BannerCard({
  item,
  sponsor,
  sticky,
  onOpen,
  onDone,
}: {
  item: BannerItem;
  sponsor: { id: string; name: string; logoURL?: string } | null;
  /** The screenshot preview: no timer. */
  sticky: boolean;
  onOpen: () => void;
  onDone: () => void;
}) {
  const colors = useTheme();
  const insets = useSafeAreaInsets();
  const reduce = useReducedMotion();
  const height = useSharedValue(120);
  const enter = useSharedValue(0);
  const drag = useSharedValue(0);
  const leaving = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** Pulled down: the whole message, no timer (T539). */
  const [expanded, setExpanded] = useState(false);
  const expandedRef = useRef(false);
  /**
   * With VoiceOver or TalkBack on, the banner stays until it is opened or
   * dismissed: five seconds is less than it takes to hear it read and reach it.
   */
  const screenReader = useRef(false);

  const more = moreLabel(item.more);
  const eyebrow = sponsor ? sponsor.name : 'Announcement';
  const label = [eyebrow, item.title, item.body, more].filter(Boolean).join('. ');
  const opensSponsor = Boolean(sponsor) && !item.more;

  const finish = useCallback(() => onDone(), [onDone]);

  const leave = useCallback(() => {
    if (leaving.current) return;
    leaving.current = true;
    if (timer.current) clearTimeout(timer.current);
    enter.value = withTiming(
      0,
      { duration: reduce ? 150 : 240, easing: Easing.in(Easing.quad) },
      (ok) => {
        if (ok) scheduleOnRN(finish);
      },
    );
  }, [enter, reduce, finish]);

  const stopTimer = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  }, []);
  const startTimer = useCallback(() => {
    stopTimer();
    if (!sticky && !leaving.current && !screenReader.current && !expandedRef.current) {
      timer.current = setTimeout(leave, BANNER_SHOW_MS);
    }
  }, [sticky, leave, stopTimer]);
  const expand = useCallback(() => {
    if (expandedRef.current) return;
    expandedRef.current = true;
    setExpanded(true);
    stopTimer();
    haptic('tick');
  }, [stopTimer]);
  const dismiss = useCallback(() => {
    haptic('tick');
    leave();
  }, [leave]);

  useEffect(() => {
    enter.value = reduce ? withTiming(1, { duration: 180 }) : withSpring(1, ENTER_SPRING);
    if (!sticky) haptic('show');
    startTimer();
    let live = true;
    AccessibilityInfo.isScreenReaderEnabled()
      .then((on) => {
        if (!live || !on) return;
        screenReader.current = true;
        stopTimer();
        // Android reads it through `accessibilityLiveRegion`; iOS has no live
        // regions, so VoiceOver is told once here.
        if (Platform.OS === 'ios') AccessibilityInfo.announceForAccessibility(label);
      })
      .catch(() => {});
    return () => {
      live = false;
      stopTimer();
    };
    // Once per banner (the component is keyed by item).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const pan = Gesture.Pan()
    .activeOffsetY([-8, 8])
    .failOffsetX([-24, 24])
    .onBegin(() => {
      scheduleOnRN(stopTimer);
    })
    .onUpdate((e) => {
      // Up follows the finger; down follows with resistance, like a
      // notification being pulled open, and springs back on release.
      drag.value = e.translationY < 0 ? e.translationY : Math.min(e.translationY * 0.45, 48);
    })
    .onEnd((e) => {
      if (drag.value < -DISMISS_DRAG || e.velocityY < -DISMISS_VELOCITY) {
        scheduleOnRN(dismiss);
        return;
      }
      if (e.translationY > EXPAND_DRAG || e.velocityY > DISMISS_VELOCITY) scheduleOnRN(expand);
      drag.value = withSpring(0, ENTER_SPRING);
      scheduleOnRN(startTimer);
    });

  const style = useAnimatedStyle(() => {
    // Under Reduce Motion it fades in place instead of sliding.
    const off = -(height.value + insets.top + 16);
    return reduce
      ? { opacity: enter.value, transform: [{ translateY: Math.min(0, drag.value) }] }
      : { opacity: 1, transform: [{ translateY: off * (1 - enter.value) + drag.value }] };
  });


  return (
    <View
      pointerEvents="box-none"
      style={{ position: 'absolute', top: 0, left: 0, right: 0, zIndex: 1000, elevation: 1000 }}>
      <GestureDetector gesture={pan}>
        <Animated.View
          onLayout={(e) => {
            height.value = e.nativeEvent.layout.height;
          }}
          style={[
            {
              marginTop: insets.top + 6,
              marginHorizontal: Layout.cardGutter,
              borderRadius: Radius.lg,
              backgroundColor: colors.surface,
              borderWidth: HAIRLINE,
              borderColor: colors.hairline,
              // The banner floats over whatever screen is open, so unlike the
              // flat cards it needs a lift to read as above it.
              shadowColor: colors.shadow,
              shadowOpacity: 0.18,
              shadowRadius: 16,
              shadowOffset: { width: 0, height: 6 },
              elevation: 8,
            },
            style,
          ]}>
          <Pressable
            onPress={() => {
              onOpen();
              leave();
            }}
            testID="in-app-banner"
            accessibilityRole="button"
            accessibilityLabel={label}
            accessibilityHint={opensSponsor ? `Opens ${sponsor!.name}.` : 'Opens Announcements.'}
            accessibilityLiveRegion="polite"
            // The swipe up, for VoiceOver and TalkBack: a named action, and
            // VoiceOver's two-finger scrub.
            accessibilityActions={[
              { name: 'activate' },
              { name: 'dismiss', label: 'Dismiss' },
              { name: 'expand', label: 'Show all' },
            ]}
            onAccessibilityAction={(e) => {
              if (e.nativeEvent.actionName === 'dismiss') leave();
              else if (e.nativeEvent.actionName === 'expand') expand();
              else {
                onOpen();
                leave();
              }
            }}
            onAccessibilityEscape={leave}
            style={({ pressed }) => ({
              flexDirection: 'row',
              alignItems: 'center',
              gap: 12,
              padding: 12,
              borderRadius: Radius.lg,
              backgroundColor: pressed ? colors.surfacePressed : 'transparent',
            })}>
            {sponsor ? (
              <SponsorLogo name={sponsor.name} logoURL={sponsor.logoURL} id={sponsor.id} size={LOGO} />
            ) : (
              <CategoryTile icon="megaphone" tint="red" size={LOGO} />
            )}
            <View style={{ flex: 1, gap: 1 }}>
              <Text variant="caption" tone="secondary" numberOfLines={1} style={{ fontWeight: '600' }}>
                {eyebrow}
              </Text>
              <Text variant="heading" numberOfLines={expanded ? 4 : 1}>
                {item.title}
              </Text>
              {item.body ? (
                <Text variant="subhead" tone="secondary" numberOfLines={expanded ? 12 : 2}>
                  {item.body}
                </Text>
              ) : null}
              {more ? (
                <Text variant="caption" tone="tint" numberOfLines={1} style={{ fontWeight: '600', marginTop: 2 }}>
                  {more}
                </Text>
              ) : null}
            </View>
            {/* A clear close, for anyone who does not swipe. */}
            <Pressable
              onPress={dismiss}
              testID="in-app-banner-close"
              accessibilityRole="button"
              accessibilityLabel="Dismiss"
              hitSlop={10}
              style={({ pressed }) => ({
                alignSelf: 'flex-start',
                width: 28,
                height: 28,
                borderRadius: 14,
                alignItems: 'center',
                justifyContent: 'center',
                backgroundColor: pressed ? colors.surfacePressed : colors.background,
              })}>
              <Icon name="xmark" size={12} color={colors.textSecondary} />
            </Pressable>
          </Pressable>
          <View
            style={{
              alignSelf: 'center',
              width: 36,
              height: 4,
              borderRadius: 2,
              marginBottom: 6,
              backgroundColor: colors.hairline,
            }}
          />
        </Animated.View>
      </GestureDetector>
    </View>
  );
}

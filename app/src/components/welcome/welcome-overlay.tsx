import { useEffect, useRef, useState } from 'react';
import {
  Image,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
  useWindowDimensions,
} from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  Easing,
  interpolate,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { scheduleOnRN } from 'react-native-worklets';

import { MAX_INTERESTS, migrateInterests } from '@kgc/shared';

import { DECORATIVE } from '@/components/a11y';
import { Avatar } from '@/components/avatar';
import { shouldDismiss } from '@/components/bottom-sheet-core';
import { Button } from '@/components/button';
import { Icon } from '@/components/icon';
import { InterestPicker } from '@/components/interest-picker';
import { usePhotoEditor } from '@/components/photo-editor';
import { Text } from '@/components/text';
import { HAIRLINE, Radius, Spacing } from '@/constants/theme';
import { useKeyboardScroll } from '@/hooks/use-keyboard-scroll';
import { useScheme, useTheme } from '@/hooks/use-theme';
import { useAuth } from '@/lib/auth/auth-provider';
import { useEventSettings } from '@/lib/data/event-settings';
import { rememberMyProfile } from '@/lib/conference/my-profile';
import { saveProfile } from '@/lib/profile/save-profile';
import { WELCOME_TIMELINE, sheetDelay } from '@/lib/welcome/welcome-core';

const ICON = 112;
/** The icon's size above the sheet, as a share of its intro size. */
const ICON_END_SCALE = 0.62;
/** How far above the middle of the screen the icon's centre sits in the intro. */
const ICON_RISE = 56;
const SPRING = { damping: 16, stiffness: 140, mass: 1 } as const;
const SHEET_SPRING = { damping: 30, stiffness: 260, mass: 1 } as const;
const closeKeyboard = () => Keyboard.dismiss();

/**
 * The first-run welcome (T498), drawn over the app rather than routed to, so
 * it never navigates and cannot race the root's password redirect.
 *
 * About two seconds: the KGC app icon springs in on the navy of Home's hero
 * card, the blue graph fades up behind it, "Welcome to KGC" and the event line
 * rise underneath. Then the icon lifts and YOUR PROFILE rises as a sheet:
 * photo (tap to take or pick one), name, title, company and interests, edited
 * in place. Save keeps them; dragging the sheet down, or Not now, leaves them.
 * Either way it is not shown again (`useWelcome`).
 *
 * A tap anywhere during the animation skips to the sheet. Under Reduce Motion
 * nothing moves: the welcome fades in, then the sheet fades in over it.
 */
export function WelcomeOverlay({ onDone }: { onDone: () => void }) {
  const colors = useTheme();
  const scheme = useScheme();
  const reduce = useReducedMotion();
  const insets = useSafeAreaInsets();
  const screen = useWindowDimensions();
  const { event } = useEventSettings();
  const { user, profile, isDemo } = useAuth();
  const photo = usePhotoEditor();

  const [phase, setPhase] = useState<'intro' | 'sheet'>('intro');
  const [name, setName] = useState(profile?.name ?? '');
  const [title, setTitle] = useState(profile?.title ?? '');
  const [company, setCompany] = useState(profile?.company ?? '');
  // The keyboard (T539): the sheet never moves for it. The content scrolls
  // only as far as it takes to show the focused field just above the keys
  // (build 8 scrolled Name to the top on every focus, which jumped, and left
  // Company under the keys on an SE, T531). Dragging the content down pulls
  // the keyboard down with it; Next moves down the fields and Done closes.
  const kb = useKeyboardScroll();
  const nameRef = useRef<TextInput>(null);
  const titleRef = useRef<TextInput>(null);
  const companyRef = useRef<TextInput>(null);
  const [interests, setInterests] = useState<string[]>(migrateInterests(profile?.interests));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [leaving, setLeaving] = useState(false);

  const intro = useSharedValue(0);
  const logo = useSharedValue(0);
  const words = useSharedValue(0);
  const line = useSharedValue(0);
  const sheet = useSharedValue(0);
  const drag = useSharedValue(0);
  const out = useSharedValue(1);
  // Leaves room above the sheet for the icon, which settles there.
  const sheetHeight = Math.round(screen.height * 0.74);
  // The overlay's own height; the window's until it has been laid out.
  const [measuredH, setMeasuredH] = useState(0);
  const H = measuredH || screen.height;

  useEffect(() => {
    if (reduce) {
      intro.value = withTiming(1, { duration: 300 });
      logo.value = 1;
      words.value = 1;
      line.value = 1;
    } else {
      intro.value = withTiming(1, { duration: 500 });
      logo.value = withDelay(WELCOME_TIMELINE.logoIn, withSpring(1, SPRING));
      words.value = withDelay(WELCOME_TIMELINE.titleIn, withTiming(1, { duration: 420, easing: Easing.out(Easing.cubic) }));
      line.value = withDelay(WELCOME_TIMELINE.subtitleIn, withTiming(1, { duration: 420, easing: Easing.out(Easing.cubic) }));
    }
    const t = setTimeout(() => setPhase('sheet'), sheetDelay(reduce));
    return () => clearTimeout(t);
    // Once, on mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (phase !== 'sheet') return;
    // Skipping mid-animation lands every beat where it would have ended.
    logo.set(withTiming(1, { duration: 150 }));
    words.set(withTiming(1, { duration: 150 }));
    line.set(withTiming(1, { duration: 150 }));
    sheet.set(reduce ? withTiming(1, { duration: 250 }) : withSpring(1, SHEET_SPRING));
  }, [phase, reduce, logo, words, line, sheet]);

  const leave = () => setLeaving(true);

  useEffect(() => {
    if (!leaving) return;
    out.set(
      withTiming(0, { duration: reduce ? 200 : 280 }, (finished) => {
        if (finished) scheduleOnRN(onDone);
      }),
    );
    if (!reduce) sheet.set(withTiming(0, { duration: 280 }));
  }, [leaving, reduce, out, sheet, onDone]);

  async function save() {
    if (!user) return;
    if (!name.trim()) {
      setError('Enter your name.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await saveProfile(user.uid, profile, { name, title, company, interests });
      // First-time setup is also My profile (T522), so the other conference never asks.
      void rememberMyProfile({ name, title, company, interests }, profile);
      leave();
    } catch (e) {
      console.warn('[welcome] save failed:', (e as Error).message);
      setError('Could not save. Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  }

  // The grabber drags the sheet. With the keyboard up the same drag closes it
  // first, so a tap that wanders a few points no longer nudges the sheet.
  const pan = Gesture.Pan()
    .activeOffsetY(12)
    .failOffsetX([-24, 24])
    .onStart(() => {
      // A plain function: a worklet cannot capture the Keyboard module itself.
      scheduleOnRN(closeKeyboard);
    })
    .onUpdate((e) => {
      drag.value = Math.max(0, e.translationY);
    })
    .onEnd((e) => {
      if (shouldDismiss(drag.value, e.velocityY, sheetHeight)) {
        scheduleOnRN(setLeaving, true);
      } else {
        drag.value = withSpring(0, SHEET_SPRING);
      }
    });

  const rootStyle = useAnimatedStyle(() => ({ opacity: out.value }));
  const bgStyle = useAnimatedStyle(() => ({ opacity: intro.value }));
  const meshStyle = useAnimatedStyle(() => ({
    opacity: interpolate(logo.value, [0, 1], [0, 0.9], 'clamp'),
    transform: reduce ? [] : [{ scale: interpolate(logo.value, [0, 1], [1.12, 1]) }],
  }));
  // The icon, title and line lift together when the sheet comes up.
  // With the sheet up, the icon alone sits centred in the band above it; the
  // words fade, since the sheet's own title says what it is.
  // Placed by arithmetic rather than measured, so both platforms agree: the
  // icon's centre sits ICON_RISE above the middle, the words start below it.
  const iconCentre = H / 2 - ICON_RISE;
  const target = (insets.top + (H - sheetHeight)) / 2;
  const endLift = target - iconCentre;
  const liftStyle = useAnimatedStyle(() => {
    if (reduce) {
      // No travel: the icon fades out where it is and back in above the sheet.
      const there = sheet.value >= 0.5;
      return {
        opacity: Math.abs(2 * sheet.value - 1),
        transform: [{ translateY: there ? endLift : 0 }, { scale: there ? ICON_END_SCALE : 1 }],
      };
    }
    const lift = interpolate(sheet.value, [0, 1], [0, endLift], 'clamp');
    const shrink = interpolate(sheet.value, [0, 1], [1, ICON_END_SCALE], 'clamp');
    return { opacity: 1, transform: [{ translateY: lift }, { scale: shrink }] };
  });
  const wordsLiftStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: reduce ? 0 : interpolate(sheet.value, [0, 1], [0, endLift], 'clamp') }],
  }));
  const iconStyle = useAnimatedStyle(() => ({
    opacity: interpolate(logo.value, [0, 0.4], [0, 1], 'clamp'),
    transform: reduce ? [] : [{ scale: interpolate(logo.value, [0, 1], [0.55, 1]) }, { rotate: `${interpolate(logo.value, [0, 1], [-8, 0])}deg` }],
  }));
  const wordsStyle = useAnimatedStyle(() => ({
    opacity: words.value * (1 - sheet.value),
    transform: reduce ? [] : [{ translateY: interpolate(words.value, [0, 1], [14, 0]) }],
  }));
  const lineStyle = useAnimatedStyle(() => ({
    opacity: line.value * (1 - sheet.value),
    transform: reduce ? [] : [{ translateY: interpolate(line.value, [0, 1], [10, 0]) }],
  }));
  const sheetStyle = useAnimatedStyle(() => {
    if (reduce) return { opacity: sheet.value, transform: [{ translateY: drag.value }] };
    return {
      opacity: 1,
      transform: [{ translateY: (1 - sheet.value) * (sheetHeight + 40) + drag.value }],
    };
  });

  const field = {
    backgroundColor: colors.background,
    borderWidth: HAIRLINE,
    borderColor: colors.border,
    borderRadius: Radius.button,
    paddingHorizontal: 14,
    paddingVertical: 12,
    minHeight: 48,
    fontSize: 16,
    color: colors.text,
  };

  return (
    <Animated.View
      testID="welcome-overlay"
      onLayout={(e) => setMeasuredH(e.nativeEvent.layout.height)}
      style={[StyleSheet.absoluteFill, { zIndex: 1000, elevation: 1000 }, rootStyle]}>
      <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: colors.heroCard }, bgStyle]}>
        <Pressable
          testID="welcome-skip-area"
          onPress={() => setPhase('sheet')}
          disabled={phase === 'sheet'}
          accessible={false}
          style={StyleSheet.absoluteFill}>
          <Animated.View style={[StyleSheet.absoluteFill, meshStyle]} {...DECORATIVE}>
            <Image
              source={
                scheme === 'dark'
                  ? require('@/assets/images/hero-mesh-dark.png')
                  : require('@/assets/images/hero-mesh.png')
              }
              style={{ position: 'absolute', top: insets.top - 10, right: -30, width: 320, height: 250 }}
              resizeMode="contain"
            />
            <Image
              source={
                scheme === 'dark'
                  ? require('@/assets/images/hero-mesh-dark.png')
                  : require('@/assets/images/hero-mesh.png')
              }
              style={{
                position: 'absolute',
                bottom: insets.bottom + 40,
                left: -60,
                width: 300,
                height: 230,
                transform: [{ rotate: '180deg' }],
              }}
              resizeMode="contain"
            />
          </Animated.View>
          <Animated.View
            style={[
              { position: 'absolute', left: 0, right: 0, top: iconCentre - ICON / 2, alignItems: 'center' },
              liftStyle,
            ]}>
            <Animated.View style={iconStyle}>
              <Image
                source={require('@/assets/images/icon.png')}
                style={{ width: ICON, height: ICON, borderRadius: 26 }}
                accessibilityLabel={`${event.shortName} logo`}
              />
            </Animated.View>
          </Animated.View>
          <Animated.View
            style={[
              {
                position: 'absolute',
                left: 20,
                right: 20,
                top: iconCentre + ICON / 2 + Spacing.lg,
                alignItems: 'center',
                gap: Spacing.sm,
              },
              wordsLiftStyle,
            ]}>
            <Animated.View style={wordsStyle}>
              <Text
                variant="largeTitle"
                accessibilityRole="header"
                style={{ color: colors.onHero, textAlign: 'center' }}>
                Welcome to {event.shortName}
              </Text>
            </Animated.View>
            <Animated.View style={lineStyle}>
              <Text variant="callout" style={{ color: colors.heroMuted, textAlign: 'center' }}>
                {event.name}
              </Text>
            </Animated.View>
          </Animated.View>
        </Pressable>
        {phase === 'intro' ? (
          <Pressable
            testID="welcome-skip"
            onPress={() => setPhase('sheet')}
            accessibilityRole="button"
            accessibilityLabel="Skip"
            hitSlop={12}
            style={{ position: 'absolute', top: insets.top + 8, right: 20, padding: 8 }}>
            <Text variant="callout" style={{ color: colors.heroMuted, fontWeight: '600' }}>
              Skip
            </Text>
          </Pressable>
        ) : null}
      </Animated.View>

      {phase === 'sheet' ? (
        <Animated.View
          testID="welcome-sheet"
          accessibilityViewIsModal
          onAccessibilityEscape={leave}
          style={[
            {
              position: 'absolute',
              left: 0,
              right: 0,
              bottom: 0,
              height: sheetHeight,
              backgroundColor: colors.surface,
              borderTopLeftRadius: Radius.xl,
              borderTopRightRadius: Radius.xl,
              overflow: 'hidden',
            },
            sheetStyle,
          ]}>
          <KeyboardAvoidingView
            style={{ flex: 1 }}
            // iOS insets the scroll view itself (automaticallyAdjustKeyboardInsets
            // below): padding computed against a sheet that slides in left the
            // lower fields under the keyboard.
            enabled={Platform.OS !== 'ios'}
            behavior="height">
            <GestureDetector gesture={pan}>
              <View style={{ paddingTop: 8, paddingHorizontal: 20, paddingBottom: Spacing.sm }}>
                <View
                  style={{ alignSelf: 'center', width: 36, height: 5, borderRadius: 3, backgroundColor: colors.hairline }}
                />
                <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: Spacing.md }}>
                  <Text variant="title2" accessibilityRole="header" style={{ flex: 1 }}>
                    Your profile
                  </Text>
                  <Pressable
                    testID="welcome-not-now"
                    onPress={leave}
                    accessibilityRole="button"
                    hitSlop={12}
                    style={{ padding: 4 }}>
                    <Text tone="tint">Not now</Text>
                  </Pressable>
                </View>
                <Text variant="subhead" tone="secondary" style={{ marginTop: 4 }}>
                  {isDemo
                    ? "This is the shared demo account, so it can't be changed."
                    : 'This is how other attendees see you. You can change it later on Me.'}
                </Text>
              </View>
            </GestureDetector>
            <ScrollView
              ref={kb.ref}
              {...kb.scrollProps}
              testID="welcome-scroll"
              contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: insets.bottom + Spacing.xl, gap: Spacing.md }}>
              <View style={{ alignItems: 'center', gap: 6, paddingVertical: Spacing.sm }}>
                <Pressable
                  testID="welcome-photo"
                  onPress={photo.open}
                  disabled={isDemo}
                  accessibilityRole="button"
                  accessibilityLabel={profile?.photoURL ? 'Change photo' : 'Add a photo'}>
                  <Avatar
                    name={name || 'You'}
                    photoURL={profile?.photoURL}
                    size={96}
                    self
                    seed={user?.uid}
                    interests={interests}
                  />
                  {isDemo ? null : (
                    <View
                      style={{
                        position: 'absolute',
                        right: -2,
                        bottom: -2,
                        width: 32,
                        height: 32,
                        borderRadius: 16,
                        backgroundColor: colors.accent,
                        borderWidth: 3,
                        borderColor: colors.surface,
                        alignItems: 'center',
                        justifyContent: 'center',
                      }}
                      {...DECORATIVE}>
                      <Icon name="camera" size={15} color={colors.onAccent} />
                    </View>
                  )}
                </Pressable>
                {isDemo ? null : (
                  <Text variant="caption" tone={photo.error ? 'danger' : 'secondary'}>
                    {photo.busy
                      ? 'Uploading your photo'
                      : (photo.error ?? (profile?.photoURL ? 'Tap to change your photo' : 'Tap to add a photo'))}
                  </Text>
                )}
              </View>

              <TextInput
                ref={nameRef}
                value={name}
                onChangeText={setName}
                editable={!isDemo}
                style={field}
                placeholder="Your name"
                placeholderTextColor={colors.textTertiary}
                accessibilityLabel="Name"
                maxLength={120}
                testID="welcome-name"
                onFocus={kb.reveal(nameRef)}
                returnKeyType="next"
                submitBehavior="submit"
                onSubmitEditing={() => titleRef.current?.focus()}
              />
              <TextInput
                ref={titleRef}
                value={title}
                onChangeText={setTitle}
                editable={!isDemo}
                style={field}
                placeholder="What you do"
                placeholderTextColor={colors.textTertiary}
                accessibilityLabel="Job title"
                maxLength={120}
                testID="welcome-title"
                onFocus={kb.reveal(titleRef)}
                returnKeyType="next"
                submitBehavior="submit"
                onSubmitEditing={() => companyRef.current?.focus()}
              />
              <TextInput
                ref={companyRef}
                value={company}
                onChangeText={setCompany}
                editable={!isDemo}
                style={field}
                placeholder="Where you work"
                placeholderTextColor={colors.textTertiary}
                accessibilityLabel="Company"
                maxLength={120}
                testID="welcome-company"
                onFocus={kb.reveal(companyRef)}
                returnKeyType="done"
                submitBehavior="blurAndSubmit"
              />

              <Text variant="subhead" tone="secondary" style={{ fontWeight: '600', marginTop: Spacing.xs }}>
                {`Interests, ${interests.length}/${MAX_INTERESTS}`}
              </Text>
              <View pointerEvents={isDemo ? 'none' : 'auto'} style={isDemo ? { opacity: 0.6 } : undefined}>
                <InterestPicker value={interests} onChange={setInterests} testID="welcome-interests" />
              </View>

              {error ? (
                <Text tone="danger" variant="caption" accessibilityLiveRegion="polite">
                  {error}
                </Text>
              ) : null}
              {isDemo ? (
                <Button label="Done" large onPress={leave} testID="welcome-done" />
              ) : (
                <Button label="Save" large busy={busy} onPress={save} testID="welcome-save" />
              )}
            </ScrollView>
          </KeyboardAvoidingView>
        </Animated.View>
      ) : null}
      {photo.sheet}
    </Animated.View>
  );
}

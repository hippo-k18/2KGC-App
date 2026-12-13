import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  DarkTheme,
  DefaultTheme,
  Stack,
  ThemeProvider,
  usePathname,
  useRootNavigationState,
  useRouter,
} from 'expo-router';
import Head from 'expo-router/head';
import { StatusBar } from 'expo-status-bar';
import * as SplashScreen from 'expo-splash-screen';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Image, Platform, StyleSheet, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';

import { joinCodeNeeded } from '@kgc/shared';

import { EventClosedScreen, JoinCodeScreen } from '@/components/access-gate';
import { DismissKeyboard } from '@/components/dismiss-keyboard';
import { FeedbackLayer } from '@/components/feedback-layer';
import { InAppBanner } from '@/components/in-app-banner';
import { PointsToast } from '@/components/points-toast';
import { PushRegistrar } from '@/components/push-registrar';
import { Colors } from '@/constants/theme';
import { useScheme, useTheme } from '@/hooks/use-theme';
import { AvatarLookupProvider } from '@/lib/avatar/avatar-lookup';
import { AuthProvider, useAuth } from '@/lib/auth/auth-provider';
import { ConferencePicker } from '@/components/conference-picker';
import { DemoEntryScreen } from '@/components/demo-entry-screen';
import { MyProfileScreen } from '@/components/my-profile-screen';
import { Tutorial } from '@/components/tutorial';
import { pickerCards, rootView, tutorialStorageKey } from '@/lib/conference/conference-core';
import { ConferenceGate, useConference } from '@/lib/conference/conference-gate';
import { adoptKgcProfile, applyMyProfileOnSignIn, useMyProfile } from '@/lib/conference/my-profile';
import { setSampleLocalUser } from '@/lib/data/sample-local';
import { rootGate } from '@/lib/auth/password-gate';
import { useWelcome } from '@/lib/welcome/use-welcome';
import { ScrollProbe } from '@/lib/perf/scroll-probe';
import { WelcomeOverlay } from '@/components/welcome/welcome-overlay';
import { AppAccessProvider, useAppAccess } from '@/lib/data/app-access';
import { AppContentProvider } from '@/lib/data/app-content';
import { EventSettingsProvider, useEventSettings } from '@/lib/data/event-settings';
import { initAppearance } from '@/lib/appearance';
import { perfMark, perfReset } from '@/lib/perf/marks';
import { lockPortrait } from '@/lib/video/rotation';
// Defines the Live Activity's background refresh task at startup (T528).
import '@/lib/live-activity/background';

SplashScreen.preventAutoHideAsync();
// Fade the splash out rather than cutting to a Home still filling in (T574).
SplashScreen.setOptions({ fade: true, duration: 250 });
perfMark('js-start');
// Light unless this phone chose otherwise on Me (T480).
initAppearance();
// Portrait everywhere; a video player unlocks rotation while it is on screen
// (T540). app.json allows landscape only so that a player can use it.
lockPortrait();

/** Navigation themes, so native headers and tab bars use the brand palette. */
const navThemes = {
  light: {
    ...DefaultTheme,
    colors: {
      ...DefaultTheme.colors,
      primary: Colors.light.tint,
      background: Colors.light.background,
      card: Colors.light.background,
      text: Colors.light.text,
      border: Colors.light.hairline,
    },
  },
  dark: {
    ...DarkTheme,
    colors: {
      ...DarkTheme.colors,
      primary: Colors.dark.tint,
      background: Colors.dark.background,
      card: Colors.dark.background,
      text: Colors.dark.text,
      border: Colors.dark.hairline,
    },
  },
};

/**
 * How long to wait for Firebase Auth before showing the app anyway.
 *
 * `onAuthStateChanged` normally settles in well under a second. If it never
 * fires — a wedged emulator connection, no network on a venue guest wifi — the
 * old `if (loading) return null` rendered *nothing at all*, permanently, with
 * no error and no way out. A blank screen is the one failure an attendee cannot
 * report usefully.
 */
const AUTH_TIMEOUT_MS = 8000;

function RootNavigator() {
  const { loading, user, profile, mustChangePassword } = useAuth();
  const { state: accessState, access } = useAppAccess();
  const pathname = usePathname();
  const router = useRouter();
  const navReady = Boolean(useRootNavigationState()?.key);
  const welcome = useWelcome();
  const [timedOut, setTimedOut] = useState(false);
  const moved = useRef<string | null>(null);
  const { conference, entry, hideDemo, pick } = useConference();
  const isDemo = conference === 'demo';
  const my = useMyProfile();
  const [profileOpen, setProfileOpen] = useState(false);
  const tutorial = useTutorialSeen(entry ? (user?.uid ?? null) : null);
  useEffect(() => setProfileOpen(false), [user?.uid]);

  // Reactions, replies and messages on sample content live on the phone, per
  // account (T509): point that store at whoever is signed in.
  useEffect(() => setSampleLocalUser(user?.uid), [user?.uid]);

  // My profile (T522): once this conference's profile has loaded, write the
  // person's own typed profile here if it is waiting or was never set up.
  // The KGC account's profile is the source of My profile (addendum 2).
  const applied = useRef<string | null>(null);
  useEffect(() => {
    if (!user || !profile || applied.current === user.uid) return;
    applied.current = user.uid;
    void adoptKgcProfile(profile)
      .then(() => applyMyProfileOnSignIn(user.uid, profile))
      .catch((e: unknown) => console.warn('[my-profile] apply failed:', (e as Error).message));
  }, [user, profile]);

  // The demo has no password and no welcome of its own: the person set up
  // their profile once, on the KGC account, and it is copied in (addendum 2).
  const mustChange = !isDemo && mustChangePassword;
  const welcomeNeeded = isDemo ? false : welcome.needed;

  // The one decision (T498): temporary password, then the welcome, then the app.
  const gate = rootGate({
    signedIn: Boolean(user),
    mustChange,
    welcome: welcomeNeeded,
    pathname,
  });
  const redirectTo = gate.kind === 'redirect' ? gate.to : null;

  // Moved from an effect with the stack still mounted, once per destination
  // and starting path, never by swapping the stack for a <Redirect>.
  useEffect(() => {
    if (!redirectTo) {
      moved.current = null;
      return;
    }
    if (!navReady) return;
    const key = `${pathname}>${redirectTo}`;
    if (moved.current === key) return;
    moved.current = key;
    router.replace(redirectTo);
  }, [redirectTo, pathname, navReady, router]);

  useEffect(() => {
    if (!loading) return;
    const t = setTimeout(() => setTimedOut(true), AUTH_TIMEOUT_MS);
    return () => clearTimeout(t);
  }, [loading]);

  // The route is decided before any conference screen renders (T539): the
  // splash stays up until auth, the password flag, the first-run flags and
  // the conference choice are all known. Build 8 drew Home under the profile
  // sheet on a first sign-in, then swapped it for the tutorial.
  const [waitTimedOut, setWaitTimedOut] = useState(false);
  const view = rootView({
    authLoading: loading,
    authTimedOut: timedOut,
    entry,
    signedIn: Boolean(user),
    mustChange: isDemo ? false : mustChangePassword,
    welcome: welcomeNeeded,
    tutorialSeen: tutorial.seen,
    waitTimedOut,
  });
  const holding = view === 'splash' && !loading;
  useEffect(() => {
    if (!holding) {
      setWaitTimedOut(false);
      return;
    }
    const t = setTimeout(() => setWaitTimedOut(true), AUTH_TIMEOUT_MS);
    return () => clearTimeout(t);
  }, [holding]);

  useEffect(() => {
    if (view !== 'splash') void SplashScreen.hideAsync();
    perfMark(`view-${view}`);
  }, [view]);

  // Fall through to the router once we give up waiting: the tab guard will send
  // an unauthenticated user to /login, which is a screen they can act on.
  // Under the splash, a view of the same colour and mark, so a splash that
  // hides early shows nothing different.
  if (view === 'splash') return <BrandedHold />;

  /**
   * The gate in front of the temporary password.
   *
   * An account provisioned by a ticket purchase holds six random digits shown
   * on a web page and mailed in a receipt, and
   * `mustChangePassword` is true until the attendee has replaced it. Redirecting
   * here rather than inside each screen is the point: a per-screen check is one
   * a new route forgets to add, and `/messages` — the route where the shared
   * password does the most damage — is exactly the kind of thing reached by a
   * notification deep link rather than by tapping through the tabs.
   *
   * ⚠️ Only on an explicit `true`. `profile` is null while it loads and the
   * field is absent on every account created before 2026-09-02 and on every
   * account that never had a password; both must fall through. Treating
   * "unknown" as "must change" would strand the entire existing attendee list
   * behind a prompt asking for a temporary password they were never given.
   */
  //
  // Both directions are decided here and only here, on the server-confirmed
  // flag (`lib/auth/password-gate.ts`, T480 round 3). The form itself never
  // redirects, so the two can no longer bounce off each other. The move itself
  // is the effect above; while it is pending a plain cover hides whatever
  // route is underneath, so nothing else is shown with the flag up.

  /**
   * The access window, and the event code.
   *
   * Both replace the stack rather than redirecting into it. A redirect needs a
   * route, a route can be reached by a deep link, and a gate with a route is a
   * gate with a way round it — which is why the temporary-password screen above
   * also refuses to render anything else while its flag is up. Neither of these
   * has a route at all.
   *
   * ⚠️ Only for a signed-in attendee. Signed out, the login screen is the right
   * screen whatever the window says: somebody has to be able to sign in and
   * read the sentence with their own name on it, and `firestore.rules` is what
   * actually refuses the data either way. The closed screen carries a sign-out
   * control for the same reason — it is the only way off it.
   */
  // The entry (T522 addendum 2): signed in to the KGC account, past the
  // temporary password and the profile setup, then the tutorial once, then
  // the picker. Ahead of the access gates, which are about KGC 2027 itself:
  // a closed KGC 2027 must not keep anyone out of the Demo Conference.
  if (entry) {
    // The first-run profile on its own over the brand colour: nothing of a
    // conference is mounted under it, so nothing shows through its fade.
    if (view === 'welcome') {
      return (
        <View style={{ flex: 1, backgroundColor: SPLASH_BACKGROUND }}>
          <WelcomeOverlay onDone={welcome.finish} />
        </View>
      );
    }
    if (view === 'tutorial') return <Tutorial onDone={tutorial.finish} />;
    if (view === 'picker') {
      if (profileOpen) return <MyProfileScreen my={my} onClose={() => setProfileOpen(false)} />;
      return (
        <ConferencePicker
          cards={pickerCards(hideDemo)}
          onPick={(id) => {
            perfReset('home-content');
            perfMark('picker-pick');
            pick(id);
          }}
          my={my}
          onOpenProfile={() => setProfileOpen(true)}
        />
      );
    }
  }

  // The demo signs in with the KGC account, never with a form of its own.
  if (isDemo && !user) return <DemoEntryScreen />;

  if (user && accessState === 'closed') return <EventClosedScreen />;
  if (user && joinCodeNeeded(access, profile)) return <JoinCodeScreen uid={user.uid} />;

  return (
    <>
      <Stack>
        {/* Decides between /login and /home; no header, so it never flashes. */}
        <Stack.Screen name="index" options={{ headerShown: false }} />
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        {/*
          Messages sits outside the tab bar and draws its own header. Declaring
          it here does more than remove the duplicate bar the group used to render
          under: an undeclared route falls through to this stack's defaults, and
          the default header's back button names itself after the *previous
          route*, which is the group `(tabs)`. That is where the inbox's
          "(tabs), back" came from — a group name is not a place.
        */}
        <Stack.Screen name="messages" options={{ headerShown: false }} />
        {/* The venue map, pushed over any tab; draws its own header like Messages. */}
        {/*
          The map pans with one finger, so the full-width back swipe (on by
          default on iOS 26) would take a rightward pan as Back. The edge
          swipe still works (T539).
        */}
        <Stack.Screen name="map" options={{ headerShown: false, fullScreenGestureEnabled: false }} />
        {/* The QR scanner (T563), over any tab: contacts from People and Me, leads from Me. */}
        <Stack.Screen name="scan" options={{ headerShown: false, presentation: 'fullScreenModal' }} />
        {/* Full screen rather than a modal — it gates the app. */}
        <Stack.Screen name="login" options={{ headerShown: false }} />
        {/*
          No header, and therefore no back button, on purpose. This screen is
          reached by a redirect that fires again the moment anything navigates
          away from it, so a back affordance would be a control that visibly does
          nothing. Its Sign out link is the way off it.
        */}
        <Stack.Screen name="change-password" options={{ headerShown: false }} />
      </Stack>
      {/*
        Announcements and sponsor messages slide in over every screen (T523),
        once the attendee is past the password and welcome gates.
      */}
      {user && !redirectTo && gate.kind !== 'welcome' ? <InAppBanner uid={user.uid} /> : null}
      {/* "+10 points" after an action that earns them (T555). */}
      {user && !redirectTo && gate.kind !== 'welcome' ? <PointsToast /> : null}
      {/* Push (T562): registered, and the prompt shown, only once past the first-run profile. */}
      {user && !redirectTo && gate.kind !== 'welcome' ? <PushRegistrar uid={user.uid} /> : null}
      {redirectTo ? <GateCover /> : null}
      {gate.kind === 'welcome' ? <WelcomeOverlay onDone={welcome.finish} /> : null}
    </>
  );
}

/** Whether this person has seen the tutorial on this phone; undefined while it loads. */
function useTutorialSeen(uid: string | null): { seen: boolean | undefined; finish: () => void } {
  const [stored, setStored] = useState<{ uid: string; seen: boolean } | null>(null);
  useEffect(() => {
    if (!uid) return;
    let live = true;
    AsyncStorage.getItem(tutorialStorageKey(uid))
      .then((v) => live && setStored({ uid, seen: v === '1' }))
      .catch(() => live && setStored({ uid, seen: false }));
    return () => {
      live = false;
    };
  }, [uid]);
  const finish = () => {
    if (!uid) return;
    setStored({ uid, seen: true });
    void AsyncStorage.setItem(tutorialStorageKey(uid), '1').catch(() => undefined);
  };
  return { seen: uid && stored?.uid === uid ? stored.seen : undefined, finish };
}

/**
 * The provider sits outside everything, the sign-in screen included, so the
 * brand colour and event name saved on the dashboard reach the first screen a
 * person sees. `Themed` is a separate component because it reads that context.
 */
export default function RootLayout() {
  return (
    // Gesture handler's root view sits at the very top, as its docs require.
    // When it sat in the map's layout instead, below the native stack, the map's
    // pan, pinch and turn mostly did nothing on Android, and every drag flooded
    // logcat with "didn't get starting ACTION_DOWN" (T495 must fix 3).
    <GestureHandlerRootView style={{ flex: 1 }}>
      {/*
        The conference scope (T522) sits above everything that reads
        Firestore: every provider below runs against one project, and moving
        between projects remounts them all.
      */}
      <ConferenceGate>
        <EventSettingsProvider>
          <AppContentProvider>
            <Themed />
          </AppContentProvider>
        </EventSettingsProvider>
      </ConferenceGate>
    </GestureHandlerRootView>
  );
}

function Themed() {
  const scheme = useScheme();
  const { event } = useEventSettings();
  const tint = useTheme().tint;
  const navTheme = useMemo(
    () => ({ ...navThemes[scheme], colors: { ...navThemes[scheme].colors, primary: tint } }),
    [scheme, tint],
  );

  return (
    <AuthProvider>
      {/*
        Inside `AuthProvider`, because the rule on `settings/appAccess` asks for
        a signed-in reader — it deliberately does not ask for a ticket, so that
        a closed app can still read the document that says it is closed.
      */}
      <AppAccessProvider>
        <ThemeProvider value={navTheme}>
          {/*
            expo-router turns React Navigation's document title off, so without
            this the browser tab, history and share sheet show the bare URL. Web
            only: on iOS `Head` is the Handoff integration, which is not wanted.
          */}
          {Platform.OS === 'web' ? (
            <Head>
              <title>{`${event.shortName} ${event.year}`}</title>
            </Head>
          ) : null}
          <StatusBar style="auto" />
          {/*
            The feedback editor (Me > Send feedback, T481; no gesture since
            T539), and a tap outside a text field closes the keyboard (T480
            round 4).
          */}
          <FeedbackLayer>
            <DismissKeyboard>
              {/* Speaker headshots and company logos for every avatar (T496). */}
              <AvatarLookupProvider>
                <RootNavigator />
              </AvatarLookupProvider>
              <ScrollProbe />
            </DismissKeyboard>
          </FeedbackLayer>
        </ThemeProvider>
      </AppAccessProvider>
    </AuthProvider>
  );
}

/** The native splash's colour (app.json, expo-splash-screen). */
const SPLASH_BACKGROUND = '#222c4f';

/** The splash, drawn by React: same colour, same mark, same place. */
function BrandedHold() {
  return (
    <View testID="branded-hold" style={[StyleSheet.absoluteFill, styles.hold]}>
      <Image
        source={require('@/assets/images/splash-icon.png')}
        style={{ width: 200, height: 200 }}
        resizeMode="contain"
        accessible={false}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  hold: { backgroundColor: SPLASH_BACKGROUND, alignItems: 'center', justifyContent: 'center' },
});

/** Covers the screen for the frame or two a password redirect takes. */
function GateCover() {
  const colors = useTheme();
  return (
    <View
      testID="gate-cover"
      pointerEvents="auto"
      style={[StyleSheet.absoluteFill, { backgroundColor: colors.background }]}
    />
  );
}

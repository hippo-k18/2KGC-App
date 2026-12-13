import { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  BackHandler,
  Image,
  Keyboard,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Redirect } from 'expo-router';
import { signInWithEmailAndPassword } from 'firebase/auth';

import { EVENT } from '@/config/event';
import { useEventSettings } from '@/lib/data/event-settings';
import { useConference } from '@/lib/conference/conference-gate';
import { contactAddress, PRIVACY_URL, TERMS_URL } from '@/lib/legal';
import { DECORATIVE } from '@/components/a11y';
import { Button } from '@/components/button';
import { Icon } from '@/components/icon';
import { Text } from '@/components/text';
import { HAIRLINE, HIT_TARGET, Radius, Spacing } from '@/constants/theme';
import { useKeyboardScroll } from '@/hooks/use-keyboard-scroll';
import { useScheme, useTheme } from '@/hooks/use-theme';
import { useAuth } from '@/lib/auth/auth-provider';
import {
  CODE_LENGTH,
  CODE_TTL_MINUTES,
  EMAIL_SHAPE,
  requestSignInCode,
  signInWithCode,
} from '@/lib/auth/otp';
import { getFirebaseAuth } from '@/lib/firebase/client';
import { googleMode, signInWithGoogle, signInWithGoogleStandIn } from '@/lib/auth/google';
import { appleSignInAvailable, signInWithApple } from '@/lib/auth/apple';
import { AppleButton } from '@/components/apple-button';

/**
 * Sign-in. Sign in with Apple (iPhone, T553) and Sign in with Google first
 * (T477), then an emailed code, then a password.
 *
 * ── Apple ──────────────────────────────────────────────────────────────────
 *
 *   **Sign in with Apple** sits above Google on an iPhone, the same size, drawn
 *   by Apple's own button (App Review guideline 4.8 and the HIG). Not on
 *   Android: the emailed code and Google cover every address there.
 *
 * ── Google ─────────────────────────────────────────────────────────────────
 *
 *   **Sign in with Google** is the big button when the build has Google client
 *   ids (`lib/auth/google.ts`). Google's sheet opens, the server checks the
 *   token and signs the person in to the one account for that address, the
 *   same one a ticket purchase made. Without client ids the button is not
 *   shown and the emailed code is the primary button again.
 *
 * ── The other two paths ────────────────────────────────────────────────────
 *
 *   **Email me a sign-in code** (the default panel). Every real ticket holder
 *   signs in this way: accounts made from a purchase have no password. The
 *   code is requested from `apps/web` at `/api/auth/request-code` and redeemed
 *   at `/api/auth/verify-code`, one implementation in
 *   `@kgc/scripts/src/lib/otp-core.ts`.
 *
 *   **Sign in with a password** (a link under it). For an account somebody gave
 *   a password to, such as the shared demo login, or an attendee who chose one
 *   on `/change-password`.
 *
 * There is still no "Create account" button, and since T477 (owner,
 * 2026-12-01) none is needed: anybody who signs in with Google or redeems a
 * code gets a normal app account, ticket or not. Every app account is the
 * same.
 *
 * ── The property this screen must not break ────────────────────────────────
 *
 * The screen after "Email me a sign-in code" is **the same screen for every
 * address**. `requestSignInCode` deliberately answers identically whether or
 * not an address holds a ticket, which is what stops it being a query against
 * the delegate list. Nothing here may vary on that: not the copy, not the
 * destination, not the shape of a failure. See the header of `lib/auth/otp.ts`
 * for the three ways a UI can undo it.
 *
 * Ticket status is never disclosed here at all since T477: a correct code
 * signs in any address.
 *
 * ── The keyboard ───────────────────────────────────────────────────────────
 *
 * On an iPhone SE the keyboard covered the Sign in button (T208). The logo
 * block steps aside while the keyboard is up, and since T539 the form behaves
 * like every other form in the app (`use-keyboard-scroll.ts`): iOS insets the
 * scroll view by the keyboard natively, focusing a field scrolls only as far
 * as it takes to show the whole panel (the field, its button and the other
 * way in) above the keys, and dragging down pulls the keyboard away.
 * Android resizes the window for the keyboard itself.
 *
 * Nothing about passwords, and no printed credential. A sign-in form that
 * explains a temporary password is printing a hint to whoever is holding the
 * phone, which is the demo-panel mistake in a smaller box.
 */
/**
 * Click-through login for preview builds (T489, the owner's TestFlight ask):
 * the email box, "Email me a code" and "Sign in with a password" stay on the
 * screen but are greyed out and disabled, and one "Enter the app" button signs
 * in to the read-only demo login. Nothing signs in by itself, so Sign out lands
 * back here and stays here.
 *
 * The two values are compiled in only by the preview and share scripts (and a
 * TestFlight preview build's shell); every other build leaves them empty and
 * this screen behaves exactly as described above. They must never go in
 * `app/.env*`, `eas.json` or EAS environment variables (AGENTS.md). The account
 * is read-only by claim and rules (T224/T227), so it cannot send messages,
 * feedback or survey answers, and its password is already printed on the
 * handout for the shared preview, so the bundle discloses nothing new.
 */
const PREVIEW_DEMO_EMAIL = process.env.EXPO_PUBLIC_PREVIEW_DEMO_EMAIL ?? '';
const PREVIEW_DEMO_PASSWORD = process.env.EXPO_PUBLIC_PREVIEW_DEMO_PASSWORD ?? '';
const PREVIEW_DEMO = PREVIEW_DEMO_EMAIL !== '' && PREVIEW_DEMO_PASSWORD !== '';
/**
 * What VoiceOver and TalkBack add to each greyed-out control in a preview
 * build, so they are announced as there but unavailable rather than skipped
 * (T490: iOS left them out of the accessibility tree).
 */
const PREVIEW_HINT = PREVIEW_DEMO ? 'Not available in this preview. Use Enter the app.' : undefined;
/** The locked email box is read as one disabled element through this wrapper. */
const LOCKED_WRAPPER = PREVIEW_DEMO
  ? ({
      accessible: true,
      accessibilityLabel: 'Email address',
      accessibilityHint: PREVIEW_HINT,
      accessibilityState: { disabled: true },
    } as const)
  : null;
/** Props that grey out a text field and take it out of focus and the keyboard. */
const LOCKED_FIELD = PREVIEW_DEMO
  ? ({
      editable: false,
      focusable: false,
      accessibilityState: { disabled: true },
      style: { opacity: 0.45 },
    } as const)
  : null;

/** The KGC lockup's drawn width; the artwork is 400 by 207. */
const LOGO_WIDTH = 168;
const LOGO_HEIGHT = Math.round((LOGO_WIDTH * 207) / 400);

export default function LoginScreen() {
  const colors = useTheme();
  const scheme = useScheme();
  const insets = useSafeAreaInsets();
  const { event, branding } = useEventSettings();
  const { hideDemo } = useConference();
  const { user, loading } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  /**
   * Confirmations, kept apart from `error` so a resend never has to be phrased
   * as a failure. Nothing in here may describe the *address*; see the
   * anti-enumeration note in the file header.
   */
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /** Google's sheet is open or its token is being redeemed. Its own spinner. */
  const [googleBusy, setGoogleBusy] = useState(false);
  /** The same for Apple's sheet. */
  const [appleBusy, setAppleBusy] = useState(false);
  /** Sign in with Apple, once iOS has said it is available. */
  const [apple, setApple] = useState(false);
  useEffect(() => {
    let live = true;
    void appleSignInAvailable().then((ok) => live && setApple(ok));
    return () => {
      live = false;
    };
  }, []);

  /**
   * Which panel is on screen: `'email'` asks for the address, `'code'` takes
   * the six digits, `'password'` is the secondary path.
   *
   * ⚠️ `'code'` is reached **only after `requestSignInCode` has actually
   * returned**, never optimistically and never because the address "looked
   * known". A code box shown after a failed request is a screen that says a
   * code was sent when none was.
   */
  const [step, setStep] = useState<'email' | 'code' | 'password' | 'stand-in'>('email');
  /** Google's button, or `'off'` when this build has no client ids. */
  const google = googleMode();
  /**
   * The address the code was requested for, frozen at the moment of the
   * request. Read back on screen so an attendee who mistyped can see it, and
   * used for the verify call so that editing the field afterwards cannot
   * silently redeem a code against a different address.
   */
  const [codeFor, setCodeFor] = useState('');
  const [code, setCode] = useState('');

  const keyboardHeight = useIosKeyboardHeight();
  const kb = useKeyboardScroll();
  const formPanel = useRef<View>(null);
  const revealForm = kb.reveal(formPanel);
  // With the keyboard up, the logo block steps aside so the form, its button
  // and the link to the other way in all sit above the keys. On an iPhone 17
  // Pro the logo still left the link under the keyboard; on an SE it left the
  // button there.
  const compact = keyboardHeight > 0;

  // Android's Back steps back to the first panel, as the on-screen Back does,
  // rather than leaving the app from the middle of a sign-in (T480 round 4).
  useEffect(() => {
    if (step === 'email' || busy) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      show('email');
      return true;
    });
    return () => sub.remove();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, busy]);

  async function signInPreviewDemo() {
    setError(null);
    setBusy(true);
    try {
      await signInWithEmailAndPassword(getFirebaseAuth(), PREVIEW_DEMO_EMAIL, PREVIEW_DEMO_PASSWORD);
    } catch {
      setError('Could not open the demo. Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  }

  if (loading) return null;
  if (user) return <Redirect href="/home" />;

  const emailLooksValid = EMAIL_SHAPE.test(email.trim().toLowerCase());

  /**
   * Ask for a code, and, whatever the address turns out to be, land on the
   * same screen with the same words. `resend` only changes which message is
   * shown on success.
   */
  async function sendCode(resend = false) {
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      const address = email.trim().toLowerCase();
      const result = await requestSignInCode(address);
      if (!result.ok) {
        setError(result.message);
        return;
      }
      setCodeFor(address);
      setCode('');
      setStep('code');
      setNotice(resend ? 'New code sent. Use the latest one.' : null);
    } finally {
      setBusy(false);
    }
  }

  async function submitCode() {
    setError(null);
    setBusy(true);
    try {
      const result = await signInWithCode(codeFor, code);
      if (!result.ok) setError(result.message);
      // No navigation on success: `useAuth` flips and the redirect above fires.
    } finally {
      setBusy(false);
    }
  }

  async function continueWithGoogle() {
    setError(null);
    setNotice(null);
    if (google === 'stand-in') {
      setStep('stand-in');
      return;
    }
    setGoogleBusy(true);
    try {
      const result = await signInWithGoogle();
      if (!result.ok && !result.cancelled) setError(result.message);
      // No navigation on success: `useAuth` flips and the redirect above fires.
    } finally {
      setGoogleBusy(false);
    }
  }

  async function continueWithApple() {
    setError(null);
    setNotice(null);
    setAppleBusy(true);
    try {
      const result = await signInWithApple();
      if (!result.ok && !result.cancelled) setError(result.message);
      // No navigation on success: `useAuth` flips and the redirect above fires.
      // Without a ticket, Home offers to link one under another address.
    } finally {
      setAppleBusy(false);
    }
  }

  async function submitStandIn() {
    setError(null);
    setBusy(true);
    try {
      const result = await signInWithGoogleStandIn(email);
      if (!result.ok) setError(result.message);
    } finally {
      setBusy(false);
    }
  }

  function show(next: 'email' | 'password') {
    setStep(next);
    setCode('');
    setPassword('');
    setError(null);
    setNotice(null);
  }

  async function submit() {
    setError(null);
    setBusy(true);
    try {
      // Exactly what was typed. There is no mapping layer here any more — the
      // one that existed turned `demo` / `123` into a real credential on a live
      // project, which is a guessable password behind two characters of UI.
      await signInWithEmailAndPassword(getFirebaseAuth(), email.trim(), password);
      // No navigation here — `useAuth` flips and the redirect above fires.
    } catch (e) {
      const code = (e as { code?: string }).code ?? '';
      setError(
        code.includes('invalid-credential') || code.includes('wrong-password')
          ? 'That email and password do not match an account.'
          : code.includes('network')
            ? 'Cannot reach the server. Check your connection.'
            : 'Could not sign in. Try again.',
      );
    } finally {
      setBusy(false);
    }
  }

  const dark = scheme === 'dark';
  const page = dark ? colors.background : colors.surface;
  // The redesign's field: 52 high, radius 14, a 1pt border, on the page's
  // second tone. Height is a minimum so text never clips at large sizes.
  const field = {
    backgroundColor: dark ? colors.surface : colors.background,
    borderWidth: HAIRLINE,
    borderColor: colors.border,
    borderRadius: Radius.button,
    paddingHorizontal: 16,
    minHeight: 52,
    fontSize: 17,
    color: colors.text,
  };

  // A bare text link is a 20pt line box. The box is grown rather than given
  // `hitSlop`, which the web build ignores.
  const textLink = {
    minHeight: HIT_TARGET,
    alignItems: 'center',
    justifyContent: 'center',
  } as const;

  const label = (text: string) => (
    <Text variant="subhead" tone="secondary" style={{ fontWeight: '600' }}>
      {text}
    </Text>
  );

  return (
    <ScrollView
      ref={kb.ref}
      {...kb.scrollProps}
      style={{ backgroundColor: page }}
      contentInsetAdjustmentBehavior="never"
      contentContainerStyle={{
        flexGrow: 1,
        paddingTop: insets.top,
        paddingBottom: insets.bottom + Spacing.md,
      }}>
      {/* The KGC graph mesh, faint, behind the top of the page. */}
      <Image
        source={
          dark
            ? require('@/assets/images/signin-mesh-dark.png')
            : require('@/assets/images/signin-mesh.png')
        }
        style={{ position: 'absolute', top: 0, left: 0, right: 0, width: '100%', height: 300 }}
        resizeMode="cover"
        {...DECORATIVE}
      />

      {/*
        Back to the first panel from the code, password and test-Google
        panels, so a mistyped address or a change of mind is one tap away
        (T480 round 4). Pinned to the top-left like a pushed screen's back.
      */}
      {step === 'email' ? null : (
        <Pressable
          onPress={() => show('email')}
          disabled={busy}
          accessibilityRole="button"
          accessibilityLabel="Back to sign-in options"
          hitSlop={Spacing.sm}
          style={({ pressed }) => ({
            position: 'absolute',
            top: insets.top + 4,
            left: 12,
            zIndex: 1,
            minHeight: HIT_TARGET,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 2,
            paddingRight: Spacing.sm,
            opacity: pressed || busy ? 0.4 : 1,
          })}>
          {Platform.OS === 'android' ? (
            <Icon name="arrow.left" size={24} color={colors.tint} />
          ) : (
            <>
              <Icon name="chevron.left" size={22} color={colors.tint} />
              <Text variant="body" tone="tint">
                Back
              </Text>
            </>
          )}
        </Pressable>
      )}

      <View style={{ paddingHorizontal: 28, paddingTop: compact ? (step === 'email' ? 24 : 24 + HIT_TARGET) : 96, gap: 20 }}>
        {compact ? null : (
          <>
            {/*
              The organizer's own logo when one is saved on App Branding. The
              lockup is dark ink, so in dark mode it sits on the white logo
              plate rather than vanishing into the page.
            */}
            <View
              style={
                dark
                  ? { alignSelf: 'flex-start', padding: 10, borderRadius: Radius.md, backgroundColor: colors.logoPlate }
                  : { alignSelf: 'flex-start' }
              }>
              <Image
                source={
                  branding.logoUrl ? { uri: branding.logoUrl } : require('@/assets/images/kgc-logo.png')
                }
                style={{ width: LOGO_WIDTH, height: LOGO_HEIGHT }}
                resizeMode="contain"
                accessible
                accessibilityLabel={
                  event.name === EVENT.name ? 'KGC, The Knowledge Graph Conference' : event.name
                }
              />
            </View>
            <View style={{ gap: 6 }}>
              <Text variant="title" accessibilityRole="header" style={{ fontSize: 28 }}>
                Sign in to {event.shortName}
              </Text>
              {branding.tagline ? (
                <Text variant="callout" tone="secondary">
                  {branding.tagline}
                </Text>
              ) : null}
              {step === 'email' ? (
                <Text variant="paragraph" tone="secondary" style={{ lineHeight: 22 }}>
                  {/* "3 to 7 May 2027", as the design writes the range, not "3–7". */}
                  {event.datesLong.replace(/\s*[–-]\s*/, ' to ')}, {event.venue}.{' '}
                  If you have a ticket, use the email on it.
                  {hideDemo ? '' : ' No ticket yet? Sign in anyway and try the Demo Conference.'}
                </Text>
              ) : null}
            </View>
          </>
        )}
      </View>

      <View ref={formPanel} collapsable={false} style={{ paddingHorizontal: 28, paddingTop: 28, gap: 12 }}>
        {step === 'code' ? (
          <>
            <View style={{ gap: 6 }}>
              <Text variant="heading" style={{ fontSize: 17 }}>
                Enter your {CODE_LENGTH}-digit code
              </Text>
              {/* Whether this address has a ticket is never confirmed here. */}
              <Text variant="callout" tone="secondary">
                Sent to {codeFor}. Code expires in {CODE_TTL_MINUTES} minutes.
              </Text>
            </View>
            <TextInput
              onFocus={revealForm}
              value={code}
              onChangeText={(t) => setCode(t.replace(/\D/g, '').slice(0, CODE_LENGTH))}
              // No `letterSpacing`: Fabric recycles this native view for the next
              // TextInput and does not reset it, which spaced out every later
              // placeholder ("S e s s i o n s") after a code sign-in (T479).
              // Nothing else unusual is set here for the same reason.
              style={{ ...field, fontSize: 24, textAlign: 'center' }}
              placeholder="000000"
              placeholderTextColor={colors.textTertiary}
              keyboardType="number-pad"
              textContentType="oneTimeCode"
              autoComplete="one-time-code"
              autoFocus
              accessibilityLabel={`${CODE_LENGTH}-digit sign-in code`}
              onSubmitEditing={submitCode}
              returnKeyType="go"
            />
            {notice ? (
              <Text variant="callout" tone="secondary" accessibilityLiveRegion="polite">
                {notice}
              </Text>
            ) : null}
            {error ? (
              <Text tone="danger" accessibilityLiveRegion="polite">
                {error}
              </Text>
            ) : null}
            <Button
              label="Sign in"
              large
              busy={busy}
              disabled={code.length !== CODE_LENGTH}
              onPress={submitCode}
            />
            <View style={{ alignItems: 'center' }}>
              <Button
                label="Send another code"
                variant="text"
                disabled={busy}
                onPress={() => sendCode(true)}
              />
              <Pressable
                onPress={() => show('email')}
                disabled={busy}
                accessibilityRole="button"
                accessibilityLabel="Use a different email address"
                style={textLink}>
                <Text variant="callout" tone="secondary">
                  Use a different address
                </Text>
              </Pressable>
            </View>
          </>
        ) : step === 'stand-in' ? (
          <>
            {/* Emulator builds only (EXPO_PUBLIC_GOOGLE_STAND_IN). Stands in for
                Google's account sheet, which a simulator cannot show. */}
            <Text variant="heading" style={{ fontSize: 17 }}>
              Test Google account
            </Text>
            <Text variant="callout" tone="secondary">
              Type the Google address to sign in as.
            </Text>
            <TextInput
              onFocus={revealForm}
              value={email}
              onChangeText={setEmail}
              style={field}
              placeholder="you@gmail.com"
              placeholderTextColor={colors.textTertiary}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="email-address"
              accessibilityLabel="Google address"
              onSubmitEditing={() => {
                if (emailLooksValid) void submitStandIn();
              }}
              returnKeyType="go"
            />
            {error ? (
              <Text tone="danger" accessibilityLiveRegion="polite">
                {error}
              </Text>
            ) : null}
            <Button
              label="Continue"
              large
              busy={busy}
              disabled={!emailLooksValid}
              onPress={submitStandIn}
            />
            <Button label="Back" variant="text" disabled={busy} onPress={() => show('email')} />
          </>
        ) : step === 'password' ? (
          <>
            {label('Email')}
            <TextInput
              onFocus={revealForm}
              value={email}
              onChangeText={setEmail}
              style={field}
              placeholder="you@company.com"
              placeholderTextColor={colors.textTertiary}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="email-address"
              textContentType="emailAddress"
              accessibilityLabel="Email address"
              returnKeyType="next"
            />
            {/*
              Its own key and an explicit keyboardType: on Android, Fabric
              recycled the email field's native view for this one and the
              email keyboard type outlived secureTextEntry, so the password
              showed in plain text and Gboard offered it as a suggestion
              (T490). Every secure field in the app gets the same treatment.
            */}
            <TextInput
              onFocus={revealForm}
              key="login-password"
              value={password}
              onChangeText={setPassword}
              style={field}
              secureTextEntry
              keyboardType="default"
              placeholder="Password"
              placeholderTextColor={colors.textTertiary}
              autoCapitalize="none"
              autoCorrect={false}
              autoComplete="current-password"
              textContentType="password"
              importantForAutofill="yes"
              accessibilityLabel="Password"
              onSubmitEditing={submit}
              returnKeyType="go"
            />
            {error ? (
              <Text tone="danger" accessibilityLiveRegion="polite">
                {error}
              </Text>
            ) : null}
            <Button
              label="Sign in"
              large
              busy={busy}
              disabled={!email || !password}
              onPress={submit}
              style={{ marginTop: 4 }}
            />
            <Button
              label="Email me a code instead"
              accessibilityLabel="Email me a sign-in code instead"
              variant="text"
              disabled={busy}
              onPress={() => show('email')}
            />
          </>
        ) : (
          <>
            {/*
              Apple and Google stay usable in a preview build (T553): only the
              email paths are locked there, so a tester can try either sheet.
            */}
            {apple ? (
              <AppleButton busy={appleBusy} disabled={busy || googleBusy} onPress={continueWithApple} />
            ) : null}
            {google !== 'off' ? (
              <GoogleButton busy={googleBusy} disabled={busy || appleBusy} onPress={continueWithGoogle} />
            ) : null}
            {apple || google !== 'off' ? <OrRule /> : null}
            <View style={PREVIEW_DEMO ? { opacity: 0.45 } : undefined}>{label('Email')}</View>
            <View {...LOCKED_WRAPPER}>
              <TextInput
                onFocus={revealForm}
                value={email}
                onChangeText={setEmail}
                placeholder="you@company.com"
                placeholderTextColor={colors.textTertiary}
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="email-address"
                textContentType="emailAddress"
                autoComplete="email"
                accessibilityLabel="Email address"
                onSubmitEditing={() => {
                  if (emailLooksValid) void sendCode();
                }}
                returnKeyType="send"
                {...LOCKED_FIELD}
                style={[field, LOCKED_FIELD?.style]}
              />
            </View>
            {error ? (
              <Text tone="danger" accessibilityLiveRegion="polite">
                {error}
              </Text>
            ) : null}
            {/* Disabled until the address has an @ and a dot after it. */}
            <Button
              label="Email me a code"
              accessibilityLabel="Email me a sign-in code"
              variant={google === 'off' && !apple ? 'primary' : 'secondary'}
              large
              busy={busy}
              disabled={!emailLooksValid || googleBusy || appleBusy || PREVIEW_DEMO}
              accessibilityHint={PREVIEW_HINT}
              onPress={() => sendCode()}
              style={{ marginTop: 4 }}
            />
            <Button
              label="Sign in with a password"
              variant="text"
              disabled={busy || PREVIEW_DEMO}
              accessibilityHint={PREVIEW_HINT}
              onPress={() => show('password')}
            />
          </>
        )}

        {/* Preview builds only: last in the stack, under the greyed-out sign-in (T498). */}
        {PREVIEW_DEMO ? (
          <Button
            label="Enter the app"
            large
            busy={busy}
            onPress={signInPreviewDemo}
            testID="login-enter-app"
            style={{ marginTop: 8 }}
          />
        ) : null}
      </View>

      {/* Help and the policies, at the foot of the page. */}
      <View style={{ marginTop: 'auto', paddingTop: Spacing.xl, paddingHorizontal: 28, alignItems: 'center', gap: 2 }}>
        <Pressable
          onPress={() => void Linking.openURL(`mailto:${contactAddress(branding.supportEmail)}`)}
          accessibilityRole="link"
          accessibilityLabel={`Email ${contactAddress(branding.supportEmail)} for help`}
          style={textLink}>
          <Text variant="subhead" tone="tertiary" style={{ textAlign: 'center' }}>
            Trouble signing in? Write to{' '}
            <Text variant="subhead" tone="tint">
              {contactAddress(branding.supportEmail)}
            </Text>
          </Text>
        </Pressable>
        <View style={{ flexDirection: 'row', justifyContent: 'center', gap: 20 }}>
          <Pressable
            onPress={() => void Linking.openURL(PRIVACY_URL)}
            accessibilityRole="link"
            style={textLink}>
            <Text variant="subhead" tone="tint">
              Privacy policy
            </Text>
          </Pressable>
          <Pressable
            onPress={() => void Linking.openURL(TERMS_URL)}
            accessibilityRole="link"
            style={textLink}>
            <Text variant="subhead" tone="tint">
              Terms
            </Text>
          </Pressable>
        </View>
      </View>
    </ScrollView>
  );
}


/**
 * The on-screen keyboard's height on iOS, 0 while it is hidden and always 0
 * elsewhere (Android resizes the window instead, and web has no keyboard).
 * `keyboardWillShow` rather than `Did` so the layout moves with the keys.
 */
function useIosKeyboardHeight(): number {
  const [height, setHeight] = useState(0);
  useEffect(() => {
    if (Platform.OS !== 'ios') return;
    const show = Keyboard.addListener('keyboardWillShow', (e) =>
      setHeight(e.endCoordinates.height),
    );
    const hide = Keyboard.addListener('keyboardWillHide', () => setHeight(0));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);
  return height;
}


/**
 * Google's button, drawn to its branding rules: the four-colour G on a plain
 * white (or, in dark mode, near-black) face with a hairline border, and the
 * words "Sign in with Google".
 */
function GoogleButton({
  busy,
  disabled,
  hint,
  onPress,
}: {
  busy: boolean;
  disabled: boolean;
  hint?: string;
  onPress: () => void;
}) {
  const colors = useTheme();
  return (
    <Pressable
      onPress={onPress}
      disabled={busy || disabled}
      accessibilityRole="button"
      accessibilityLabel="Sign in with Google"
      accessibilityHint={hint}
      accessibilityState={{ disabled: busy || disabled, busy }}
      style={({ pressed }) => ({
        minHeight: 52,
        borderRadius: Radius.button,
        borderWidth: 1,
        borderColor: colors.googleBorder,
        backgroundColor: colors.googleFace,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 12,
        paddingHorizontal: 16,
        opacity: pressed ? 0.85 : 1,
      })}>
      {busy ? (
        <ActivityIndicator color={colors.googleText} />
      ) : (
        <Image source={require('@/assets/images/google-g.png')} style={{ width: 20, height: 20 }} {...DECORATIVE} />
      )}
      <Text
        variant="heading"
        style={{ fontSize: 17, fontWeight: '600', color: colors.googleText }}>
        Sign in with Google
      </Text>
    </Pressable>
  );
}

/** A thin rule with "or" in the middle, between Google and the email box. */
function OrRule() {
  const colors = useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginVertical: 4 }} {...DECORATIVE}>
      <View style={{ flex: 1, height: HAIRLINE, backgroundColor: colors.border }} />
      <Text variant="subhead" tone="tertiary">
        or
      </Text>
      <View style={{ flex: 1, height: HAIRLINE, backgroundColor: colors.border }} />
    </View>
  );
}

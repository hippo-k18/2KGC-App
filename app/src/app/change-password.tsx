import { useState } from 'react';
import { KeyboardAvoidingView, Platform, TextInput, View } from 'react-native';
import { Redirect } from 'expo-router';
import { EmailAuthProvider, reauthenticateWithCredential, updatePassword } from 'firebase/auth';
import { doc, serverTimestamp, updateDoc } from 'firebase/firestore';

import { COLLECTIONS } from '@kgc/shared';
import { Button } from '@/components/button';
import { Screen } from '@/components/screen';
import { Text } from '@/components/text';
import { HAIRLINE, Radius, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { logout, useAuth } from '@/lib/auth/auth-provider';
import { passwordSetFlags } from '@/lib/auth/password-flags';
import { getDb, getFirebaseAuth } from '@/lib/firebase/client';

/**
 * Replace the temporary password, before the app will show anything else.
 *
 * ── Why this screen exists at all ───────────────────────────────────────────
 *
 * A ticket purchase provisions an Auth account holding six random digits, shown
 * on the confirmation page and mailed in the receipt
 * (`@kgc/scripts/src/lib/temporary-password.ts`). One million combinations is
 * not a credential anybody should keep, and the only thing that stops it being
 * one for the rest of the event is this screen. `mustChangePassword` on the profile is
 * the flag, the root navigator refuses to render any other route while it is
 * true, and this is the single place that lowers it.
 *
 * So the interesting requirement is not the form. It is that there is **no way
 * past it** except changing the password or signing out — no skip, no "later",
 * and no back gesture, because a prompt that can be dismissed is a prompt that
 * leaves a six-digit password live on an account that has read access to the
 * attendee's own messages.
 *
 * ── The order of the two writes, which is not arbitrary ─────────────────────
 *
 * Firebase Auth first, Firestore second, and the flag is cleared only after
 * `updatePassword` has actually resolved.
 *
 * Reversed, a failed password change would leave the flag down and the
 * temporary password live — the exact state this screen exists to prevent, reached by the
 * screen meant to prevent it. In the order below the bad case is the harmless
 * one: the password is changed, the flag write fails, and the attendee is asked
 * once more on next launch. Annoying, and safe. The copy on a flag-write
 * failure says the password *was* changed, because it was, and telling somebody
 * their new password did not take when it did is how they end up locked out
 * typing the old one.
 *
 * ── Re-authentication ───────────────────────────────────────────────────────
 *
 * `updatePassword` refuses on a session older than a few minutes with
 * `auth/requires-recent-login`. Anybody arriving here has just signed in, so the
 * common path never sees it — but "just signed in" stops being true if the app
 * is backgrounded on this screen overnight, which is exactly the kind of thing
 * that happens. Rather than dead-ending, the catch re-authenticates with the
 * current password, which the attendee has to hand because they typed it a
 * moment ago, and retries once.
 */
export default function ChangePasswordScreen() {
  const colors = useTheme();
  const { user, profile, loading } = useAuth();

  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (loading) return null;
  if (!user) return <Redirect href="/login" />;
  // Reachable by deep link after the flag is already down. Nothing to do here
  // then, and a form offering to change a password nobody asked about is worse
  // than a redirect.
  //
  // That redirect lives in the root navigator now, with the other direction,
  // and acts only on the server-confirmed flag (`lib/auth/password-gate.ts`).
  // Doing it here too, on the cached profile, is what let a refused write
  // bounce the two screens off each other (T480 rounds 2 and 3).

  /**
   * Firebase's own floor, stated here rather than imported from the web app.
   * The number is a property of Auth, and the app must not depend on a module
   * whose whole subject is the temporary password — the app never needs to know
   * the value, only that six characters is the minimum.
   */
  const MIN_LENGTH = 6;

  /**
   * Whether this attendee is choosing a **first** password or replacing one.
   *
   * An account minted by the six-digit email code is created with an address
   * and no credential at all, so there is nothing to type into "current
   * password" and nothing to reauthenticate against. `verifySignInCode` stamps
   * `mustSetPassword` alongside `mustChangePassword` to say so.
   *
   * Getting this wrong in either direction is a lockout: a required field
   * nobody can fill on one side, and on the other a form that lets somebody
   * skip proving they hold the current password.
   */
  const settingFirst = profile?.mustSetPassword === true;

  const tooShort = next.length > 0 && next.length < MIN_LENGTH;
  const mismatch = confirm.length > 0 && next !== confirm;
  const unchanged = next.length > 0 && current.length > 0 && next === current;
  const canSubmit =
    !busy &&
    (settingFirst || current.length > 0) &&
    next.length >= MIN_LENGTH &&
    next === confirm &&
    (settingFirst || next !== current);

  async function submit() {
    if (!canSubmit) return;
    const auth = getFirebaseAuth();
    const me = auth.currentUser;
    if (!me || !me.email) {
      setError('You are signed out. Sign in again.');
      return;
    }

    setBusy(true);
    setError(null);

    try {
      try {
        await updatePassword(me, next);
      } catch (err) {
        const code = (err as { code?: string }).code;
        if (code !== 'auth/requires-recent-login') throw err;
        // The session went stale while this screen was open.
        if (settingFirst) {
          // There is no current password to reauthenticate with, so the only
          // way back is a fresh code. Say that, rather than throwing an error
          // whose remedy is a field this screen is not showing.
          setBusy(false);
          setError(
            'This sign-in has expired. Sign in again with a new code.',
          );
          return;
        }
        // The attendee has the current password in the box above, so this is
        // recoverable without sending them back to sign in.
        await reauthenticateWithCredential(me, EmailAuthProvider.credential(me.email, current));
        await updatePassword(me, next);
      }

      // Only now, and deliberately after the line above. See the header.
      try {
        // Only the flag the rules let a client lower; see `passwordSetFlags`.
        await updateDoc(doc(getDb(), COLLECTIONS.users, me.uid), passwordSetFlags(serverTimestamp()));
      } catch {
        setBusy(false);
        setError(
          'Password changed. The app may ask for it again next time.',
        );
        return;
      }

      // Nothing to navigate: the server has accepted the flag, its confirming
      // snapshot reaches the root navigator, and the gate sends the attendee
      // to Home. One decision-maker, so nothing here can disagree with it.
    } catch (err) {
      const code = (err as { code?: string }).code;
      setBusy(false);
      setError(
        code === 'auth/wrong-password' || code === 'auth/invalid-credential'
          ? 'Wrong temporary password. It is in your ticket email.'
          : code === 'auth/weak-password'
            ? `Pick something longer: at least ${MIN_LENGTH} characters.`
            : code === 'auth/too-many-requests'
              ? 'Too many attempts. Wait a minute and try again.'
              : 'Could not change the password. Check your connection and try again.',
      );
    }
  }

  const field = {
    backgroundColor: colors.surface,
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
    <KeyboardAvoidingView
      style={{ flex: 1 }}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Screen grouped contentStyle={{ flexGrow: 1, justifyContent: 'center', gap: Spacing.lg }}>
        <View style={{ gap: 8, paddingHorizontal: 4 }}>
          <Text variant="title" accessibilityRole="header">
            Choose your password
          </Text>
          <Text variant="callout" tone="secondary">
            {settingFirst
              ? 'Set a password to sign in without a code.'
              : 'Replace the temporary password from your ticket email.'}
          </Text>
        </View>

        <View style={{ gap: Spacing.sm }}>
          {/*
            Not rendered at all when there is no password to replace, rather
            than rendered and disabled. A greyed-out required field is a dead
            end an attendee will try to fill; an absent one asks nothing.
          */}
          {settingFirst ? null : (
            <TextInput
              key="password-current"
              value={current}
              onChangeText={setCurrent}
              style={field}
              placeholder="Temporary password (6 digits)"
              placeholderTextColor={colors.textTertiary}
              secureTextEntry
              keyboardType="default"
              autoCapitalize="none"
              autoCorrect={false}
              autoComplete="current-password"
              textContentType="password"
              importantForAutofill="yes"
              accessibilityLabel="Temporary password from your ticket email"
            />
          )}
          <TextInput
            key="password-next"
            value={next}
            onChangeText={setNext}
            style={field}
            placeholder="New password"
            placeholderTextColor={colors.textTertiary}
            secureTextEntry
            keyboardType="default"
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="new-password"
            textContentType="newPassword"
            importantForAutofill="yes"
            accessibilityLabel="New password"
          />
          <TextInput
            key="password-confirm"
            value={confirm}
            onChangeText={setConfirm}
            style={field}
            placeholder="New password again"
            placeholderTextColor={colors.textTertiary}
            secureTextEntry
            keyboardType="default"
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="new-password"
            textContentType="newPassword"
            importantForAutofill="yes"
            accessibilityLabel="Repeat the new password"
            onSubmitEditing={submit}
            returnKeyType="go"
          />
        </View>

        {/*
          One message at a time, and only once the attendee has typed enough for
          it to be a statement about their input rather than about an empty box.
        */}
        {tooShort ? (
          <Text variant="subhead" tone="secondary" accessibilityLiveRegion="polite">
            At least {MIN_LENGTH} characters.
          </Text>
        ) : unchanged ? (
          <Text variant="subhead" tone="secondary" accessibilityLiveRegion="polite">
            That is the temporary password. Pick a different one.
          </Text>
        ) : mismatch ? (
          <Text variant="subhead" tone="secondary" accessibilityLiveRegion="polite">
            Passwords do not match.
          </Text>
        ) : null}

        {error ? (
          <Text variant="subhead" tone="danger" accessibilityLiveRegion="polite">
            {error}
          </Text>
        ) : null}

        <Button
          label="Save my new password"
          onPress={submit}
          disabled={!canSubmit}
          busy={busy}
        />
        {/* The way off this screen for somebody who is on the wrong account
            or wants to stop here (T480 round 4). It has no back button. */}
        <Button
          variant="text"
          label="Sign out"
          disabled={busy}
          onPress={() => void logout()}
          style={{ alignSelf: 'center' }}
        />
      </Screen>
    </KeyboardAvoidingView>
  );
}

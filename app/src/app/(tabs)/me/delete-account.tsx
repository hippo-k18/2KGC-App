import { useRef, useState } from 'react';
import { ScrollView, TextInput, View } from 'react-native';
import { useRouter } from 'expo-router';

import { Button } from '@/components/button';
import { PushedHeader } from '@/components/pushed-header';
import { Text } from '@/components/text';
import { HAIRLINE, Layout, Radius, Spacing } from '@/constants/theme';
import { useAndroidKeyboardInset } from '@/hooks/use-android-keyboard-inset';
import { useTabBarInset } from '@/hooks/use-tab-bar-inset';
import { useTheme } from '@/hooks/use-theme';
import { logout, useAuth } from '@/lib/auth/auth-provider';
import { deleteMyAccount } from '@/lib/auth/delete-account';

/**
 * Me › Delete account (App Store guideline 5.1.1(v)).
 *
 * Says what goes and what stays before anything happens, and asks for DELETE
 * typed out, so a stray tap cannot remove an account. The same list is on the
 * website's `/account/delete`, and both end in the same server code.
 */
const CONFIRM_WORD = 'DELETE';

export default function DeleteAccountScreen() {
  const tabBarInset = useTabBarInset();
  const keyboard = useAndroidKeyboardInset();
  const scroller = useRef<ScrollView>(null);
  const colors = useTheme();
  const { user } = useAuth();
  const router = useRouter();
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const ready = typed.trim().toUpperCase() === CONFIRM_WORD && !busy;

  async function confirm() {
    if (!user || !ready) return;
    setBusy(true);
    setError('');
    const result = await deleteMyAccount(user);
    if (!result.ok) {
      setBusy(false);
      setError(result.message);
      return;
    }
    await logout().catch(() => {});
    router.replace('/login');
  }

  return (
    <>
      <PushedHeader title="Delete account" backTitle="Me" backHref="/me" />
      {/*
        The confirm field and the button under it must stay above the
        keyboard (T465: on iPhone 16 the field sat half under it). iOS insets
        the scroll view by the keyboard and the field scrolls the button into
        view when it is focused; Android, which draws edge-to-edge and never
        resizes for the keyboard, pads the screen by the overlap instead.
      */}
      <View
        ref={keyboard.ref}
        style={{ flex: 1, backgroundColor: colors.background, paddingBottom: keyboard.inset }}>
        <ScrollView
          ref={scroller}
          automaticallyAdjustKeyboardInsets
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{
            padding: Spacing.md,
            gap: Spacing.md,
            // Clear of the iOS tab bar: on an SE the delete button stayed
            // under it even at the end of the scroll (T465). 0 on Android.
            paddingBottom: Spacing.xxl + tabBarInset,
          }}>
          <View style={{ gap: Spacing.xs, paddingHorizontal: Layout.titleGutter - Layout.cardGutter }}>
            <Text variant="title" accessibilityRole="header">
              Delete account
            </Text>
            <Text variant="heading">This deletes your app account</Text>
          </View>

          <View style={{ gap: Spacing.xs, paddingHorizontal: Layout.titleGutter - Layout.cardGutter }}>
            <Text
              variant="subhead"
              tone="secondary"
              accessibilityRole="header"
              style={{ fontWeight: '600' }}>
              Deleted
            </Text>
            <Text variant="paragraph" tone="body">Your account and sign-in, your profile and directory entry, your saved sessions and contacts, your notifications, and your reactions and upvotes.</Text>
          </View>

          <View style={{ gap: Spacing.xs, paddingHorizontal: Layout.titleGutter - Layout.cardGutter }}>
            <Text
              variant="subhead"
              tone="secondary"
              accessibilityRole="header"
              style={{ fontWeight: '600' }}>
              Kept
            </Text>
            <Text variant="paragraph" tone="body">
              Your posts, replies, questions and messages stay so other people&apos;s conversations still make sense. They show as written by &ldquo;Deleted user&rdquo;.
            </Text>
            <Text variant="paragraph" tone="body">Your ticket and payment record are kept. Your ticket still works at the door.</Text>
          </View>

          <Text
            variant="paragraph"
            tone="secondary"
            style={{ paddingHorizontal: Layout.titleGutter - Layout.cardGutter }}>
            You cannot undo this. If you buy a ticket again later with the same email, you get a new, empty account.
          </Text>

          <View style={{ gap: Spacing.sm }}>
            <Text
              variant="subhead"
              tone="secondary"
              style={{ fontWeight: '600', paddingHorizontal: Layout.titleGutter - Layout.cardGutter }}>
              Type {CONFIRM_WORD} to confirm
            </Text>
            <TextInput
              value={typed}
              onChangeText={setTyped}
              autoCapitalize="characters"
              autoCorrect={false}
              placeholder={CONFIRM_WORD}
              placeholderTextColor={colors.textTertiary}
              accessibilityLabel={`Type ${CONFIRM_WORD} to confirm`}
              onFocus={() => setTimeout(() => scroller.current?.scrollToEnd({ animated: true }), 350)}
              style={{
                backgroundColor: colors.surface,
                borderWidth: HAIRLINE,
                borderColor: colors.border,
                borderRadius: Radius.button,
                paddingHorizontal: 14,
                paddingVertical: 12,
                minHeight: 48,
                fontSize: 16,
                color: colors.text,
              }}
            />
          </View>

          {error ? (
            <Text tone="danger" variant="caption" accessibilityLiveRegion="polite">
              {error}
            </Text>
          ) : null}

          <Button
            variant="destructive"
            label="Delete my account"
            onPress={confirm}
            disabled={!ready}
            busy={busy}
          />
        </ScrollView>
      </View>
    </>
  );
}

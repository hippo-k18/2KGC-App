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
import { linkTicket } from '@/lib/auth/apple';
import { useAuth } from '@/lib/auth/auth-provider';
import { CODE_LENGTH, CODE_TTL_MINUTES, EMAIL_SHAPE, requestSignInCode } from '@/lib/auth/otp';

/**
 * Me › Link a ticket (T553). For somebody who signed in with Apple and let
 * Apple hide their address: the relay address matches no ticket, so they type
 * the address the ticket was bought with, get a code there, and the account
 * for that address becomes the one their Apple ID signs in to.
 *
 * The code request is the ordinary sign-in code request, so this screen says
 * the same thing for every address (`lib/auth/otp.ts`): whether an address
 * holds a ticket is shown only after the code proves the mailbox.
 */
export default function LinkTicketScreen() {
  const tabBarInset = useTabBarInset();
  const keyboard = useAndroidKeyboardInset();
  const scroller = useRef<ScrollView>(null);
  const colors = useTheme();
  const router = useRouter();
  const { user } = useAuth();
  const [email, setEmail] = useState('');
  const [codeFor, setCodeFor] = useState('');
  const [code, setCode] = useState('');
  const [step, setStep] = useState<'email' | 'code' | 'done'>('email');
  const [hasTicket, setHasTicket] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const address = email.trim().toLowerCase();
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
  const gutter = { paddingHorizontal: Layout.titleGutter - Layout.cardGutter };

  async function sendCode() {
    setError('');
    setBusy(true);
    try {
      const result = await requestSignInCode(address);
      if (!result.ok) {
        setError(result.message);
        return;
      }
      setCodeFor(address);
      setCode('');
      setStep('code');
    } finally {
      setBusy(false);
    }
  }

  async function link() {
    if (!user) return;
    setError('');
    setBusy(true);
    try {
      const result = await linkTicket(user, codeFor, code);
      if (!result.ok) {
        setError(result.message);
        return;
      }
      setHasTicket(result.hasTicket);
      setStep('done');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PushedHeader title="Link a ticket" backTitle="Me" backHref="/me" />
      <View
        ref={keyboard.ref}
        style={{ flex: 1, backgroundColor: colors.background, paddingBottom: keyboard.inset }}>
        <ScrollView
          ref={scroller}
          automaticallyAdjustKeyboardInsets
          keyboardDismissMode="interactive"
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ padding: Spacing.md, gap: Spacing.md, paddingBottom: Spacing.xxl + tabBarInset }}>
          <View style={{ gap: Spacing.xs, ...gutter }}>
            <Text variant="title" accessibilityRole="header">
              Link a ticket
            </Text>
            <Text variant="paragraph" tone="secondary">
              {step === 'done'
                ? hasTicket
                  ? 'Your ticket is on this account now. Sign in with Apple to come back to it.'
                  : 'Linked. No ticket was found for that address, so there is no badge yet.'
                : 'Bought your ticket with a different email? Enter it and we will send a code there. Once you enter the code, Sign in with Apple opens that account.'}
            </Text>
          </View>

          {step === 'email' ? (
            <>
              <TextInput
                value={email}
                onChangeText={setEmail}
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="email-address"
                textContentType="emailAddress"
                autoComplete="email"
                placeholder="Ticket email"
                placeholderTextColor={colors.textTertiary}
                accessibilityLabel="Email address on the ticket"
                returnKeyType="send"
                onSubmitEditing={() => {
                  if (EMAIL_SHAPE.test(address) && !busy) void sendCode();
                }}
                style={field}
              />
              {error ? (
                <Text tone="danger" accessibilityLiveRegion="polite">
                  {error}
                </Text>
              ) : null}
              <Button label="Email me a code" onPress={sendCode} busy={busy} disabled={!EMAIL_SHAPE.test(address)} />
            </>
          ) : step === 'code' ? (
            <>
              <Text variant="callout" tone="secondary" style={gutter}>
                Sent to {codeFor}. Code expires in {CODE_TTL_MINUTES} minutes.
              </Text>
              <TextInput
                value={code}
                onChangeText={(t) => setCode(t.replace(/\D/g, '').slice(0, CODE_LENGTH))}
                keyboardType="number-pad"
                textContentType="oneTimeCode"
                autoComplete="one-time-code"
                autoFocus
                placeholder="000000"
                placeholderTextColor={colors.textTertiary}
                accessibilityLabel={`${CODE_LENGTH}-digit code`}
                returnKeyType="go"
                onSubmitEditing={() => {
                  if (code.length === CODE_LENGTH && !busy) void link();
                }}
                style={{ ...field, fontSize: 24, textAlign: 'center' }}
              />
              {error ? (
                <Text tone="danger" accessibilityLiveRegion="polite">
                  {error}
                </Text>
              ) : null}
              <Button label="Link ticket" onPress={link} busy={busy} disabled={code.length !== CODE_LENGTH} />
              <Button label="Use a different address" variant="text" disabled={busy} onPress={() => setStep('email')} />
            </>
          ) : (
            <Button label="Show my badge" onPress={() => router.replace('/me/badge')} />
          )}
        </ScrollView>
      </View>
    </>
  );
}

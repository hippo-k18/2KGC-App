import { ActivityIndicator, Alert, Platform, View } from 'react-native';
import { router } from 'expo-router';

import { connectQrPayload } from '@kgc/shared';

import { Button } from '@/components/button';
import { QrCode } from '@/components/qr-code';
import { Text } from '@/components/text';
import { HAIRLINE, Layout, Radius, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useAuth } from '@/lib/auth/auth-provider';
import { useMyConnectCode } from '@/lib/networking/contacts';

/**
 * The connect QR (T563), on My badge's Connect tab: Whova's "my QR code" for
 * swapping contacts.
 *
 * It is not the badge. It holds a random token of its own, so a door reader
 * cannot check anyone in with it and a photo of it gets nobody through the
 * door. Scanning it lets the other person ask to connect; nothing is shared
 * until the owner of this code accepts, apart from the scanner's own card.
 */
export function ConnectCard({ plate }: { plate: number }) {
  const colors = useTheme();
  const { profile, user } = useAuth();
  const { token, error, busy, reset, retry } = useMyConnectCode();

  function confirmReset() {
    if (Platform.OS === 'web') return void reset();
    Alert.alert(
      'Make a new code?',
      'Your current code stops working. People you are already connected with stay connected.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'New code', style: 'destructive', onPress: () => void reset() },
      ],
    );
  }

  return (
    <View style={{ gap: Spacing.md }}>
      <View
        style={{
          backgroundColor: colors.surface,
          borderRadius: Radius.lg,
          borderWidth: HAIRLINE,
          borderColor: colors.hairline,
          padding: Spacing.md,
          alignItems: 'center',
          gap: Spacing.md,
        }}>
        <View style={{ alignItems: 'center', gap: 2 }}>
          <Text variant="title3">{profile?.name ?? user?.email ?? 'You'}</Text>
          {profile?.title || profile?.company ? (
            <Text tone="secondary">{[profile?.title, profile?.company].filter(Boolean).join(', ')}</Text>
          ) : null}
        </View>
        <View style={{ backgroundColor: colors.logoPlate, borderRadius: Radius.md, padding: Spacing.sm }}>
          {token ? (
            <QrCode
              value={connectQrPayload(token)}
              size={plate}
              accessibilityLabel="Your contact QR code. Let someone scan it to connect."
            />
          ) : (
            <View style={{ width: plate, height: plate, alignItems: 'center', justifyContent: 'center' }}>
              {error ? null : <ActivityIndicator />}
            </View>
          )}
        </View>
        {error ? (
          <View style={{ gap: Spacing.sm, alignItems: 'center' }}>
            <Text tone="danger" style={{ textAlign: 'center' }}>
              {error}
            </Text>
            <Button label="Try again" variant="secondary" onPress={retry} />
          </View>
        ) : null}
      </View>

      <Button
        label="Scan someone’s code"
        icon="qrcode.viewfinder"
        onPress={() => router.push({ pathname: '/scan', params: { mode: 'connect' } })}
        testID="badge-scan-contact"
      />

      <Text
        variant="subhead"
        tone="secondary"
        style={{ paddingHorizontal: Layout.titleGutter - Layout.cardGutter }}>
        Let someone scan this to swap contact details. They send you their name, email, company and
        job title, and you choose whether to share yours. This code cannot check you in.
      </Text>
      {token ? (
        <Button label="Make a new code" variant="text" busy={busy} onPress={confirmReset} />
      ) : null}
    </View>
  );
}

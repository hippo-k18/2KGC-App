import { useState, type ReactNode } from 'react';
import { Pressable, View } from 'react-native';

import { BottomSheet } from '@/components/bottom-sheet';
import { Icon, type IconName } from '@/components/icon';
import { Text } from '@/components/text';
import { HAIRLINE, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useAuth } from '@/lib/auth/auth-provider';
import { pickPhoto, preparePhoto, removeProfilePhoto, setProfilePhoto } from '@/lib/photo/photo';

/** Long enough for the sheet to finish closing before the system picker opens. */
const PICKER_DELAY_MS = 260;

/**
 * Change your profile photo in place (T498): a small sheet with Take a photo,
 * Choose from your photos and Remove photo. It replaces the separate "Add a
 * photo" screen; the welcome sheet, Edit profile and the Me row all open it.
 *
 * The photo is cropped square, shrunk and uploaded as soon as it is picked
 * (`lib/photo/photo.ts`), so there is no second Save for it.
 */
export function usePhotoEditor(): {
  open: () => void;
  busy: boolean;
  error: string | null;
  sheet: ReactNode;
} {
  const colors = useTheme();
  const { user, profile, isDemo } = useAuth();
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = (job: () => Promise<void>) => {
    setVisible(false);
    setTimeout(() => {
      void job().finally(() => setBusy(false));
    }, PICKER_DELAY_MS);
  };

  const choose = (from: 'camera' | 'library') =>
    run(async () => {
      if (!user) return;
      setError(null);
      const picked = await pickPhoto(from);
      if (!picked.ok) {
        if (!picked.cancelled) setError(picked.message);
        return;
      }
      if (!picked.uri) return;
      setBusy(true);
      let local: string;
      try {
        local = await preparePhoto(picked.uri);
      } catch (e) {
        console.warn('[photo] prepare failed:', (e as Error).message);
        setError('That photo could not be read. Try another one.');
        return;
      }
      const res = await setProfilePhoto(user.uid, local, profile);
      if (!res.ok) setError(res.message);
    });

  const remove = () =>
    run(async () => {
      if (!user) return;
      setError(null);
      setBusy(true);
      const res = await removeProfilePhoto(user.uid, profile);
      if (!res.ok) setError(res.message);
    });

  const row = (label: string, icon: IconName, onPress: () => void, testID: string, tone?: 'danger') => (
    <Pressable
      key={testID}
      testID={testID}
      onPress={onPress}
      accessibilityRole="button"
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: 14,
        minHeight: 52,
        paddingHorizontal: 20,
        backgroundColor: pressed ? colors.surfacePressed : 'transparent',
        borderBottomWidth: HAIRLINE,
        borderBottomColor: colors.hairline,
      })}>
      <Icon name={icon} size={20} color={tone === 'danger' ? colors.danger : colors.tint} />
      <Text tone={tone ?? 'primary'}>{label}</Text>
    </Pressable>
  );

  const sheet = (
    <BottomSheet
      visible={visible}
      onClose={() => setVisible(false)}
      testID="photo-sheet"
      backdropLabel="Close photo options"
      style={{ paddingBottom: Spacing.xl }}>
      <Text
        variant="subhead"
        tone="secondary"
        accessibilityRole="header"
        style={{ paddingHorizontal: 20, paddingBottom: Spacing.sm, fontWeight: '600' }}>
        Profile photo
      </Text>
      <View>
        {row('Take a photo', 'camera', () => choose('camera'), 'photo-camera')}
        {row('Choose from your photos', 'photo.on.rectangle', () => choose('library'), 'photo-library')}
        {profile?.photoURL ? row('Remove photo', 'trash', remove, 'photo-remove', 'danger') : null}
      </View>
      <Pressable
        onPress={() => setVisible(false)}
        accessibilityRole="button"
        style={{ minHeight: 52, justifyContent: 'center', paddingHorizontal: 20 }}>
        <Text tone="tint">Cancel</Text>
      </Pressable>
    </BottomSheet>
  );

  return {
    open: () => {
      // The demo login cannot upload (the rules refuse it), so it gets no sheet.
      if (!user || isDemo) return;
      setError(null);
      setVisible(true);
    },
    busy,
    error,
    sheet,
  };
}

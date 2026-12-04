import { useState } from 'react';
import { Image, View } from 'react-native';
import { useRouter } from 'expo-router';

import { Avatar } from '@/components/avatar';
import { Button } from '@/components/button';
import { Screen } from '@/components/screen';
import { Text } from '@/components/text';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useAuth } from '@/lib/auth/auth-provider';
import { pickPhoto, preparePhoto, setProfilePhoto } from '@/lib/photo/photo';
import { skipPhotoPrompt } from '@/lib/photo/prompt';

const PREVIEW = 160;

/**
 * "Add a photo so people can find you" (T496).
 *
 * Opened once after sign-in for anyone with no photo (`lib/photo/prompt.ts`)
 * and from Me or Edit profile at any time. Take a selfie or pick one, see it
 * in the circle it will appear in, then save. Not now is always there and is
 * remembered on this phone.
 */
export default function AddPhotoScreen() {
  const colors = useTheme();
  const router = useRouter();
  const { user, profile, isDemo } = useAuth();
  const [picked, setPicked] = useState<string | null>(null);
  const [busy, setBusy] = useState<'pick' | 'save' | null>(null);
  const [error, setError] = useState<string | null>(null);

  const close = () => (router.canGoBack() ? router.back() : router.replace('/home'));

  async function choose(from: 'camera' | 'library') {
    setError(null);
    setBusy('pick');
    const res = await pickPhoto(from);
    if (res.ok && res.uri) {
      try {
        setPicked(await preparePhoto(res.uri));
      } catch (e) {
        console.warn('[photo] prepare failed:', (e as Error).message);
        setError('That photo could not be read. Try another one.');
      }
    } else if (!res.ok && !res.cancelled) {
      setError(res.message);
    }
    setBusy(null);
  }

  async function save() {
    if (!user || !picked) return;
    setError(null);
    setBusy('save');
    const res = await setProfilePhoto(user.uid, picked, profile);
    setBusy(null);
    if (res.ok) close();
    else setError(res.message);
  }

  async function notNow() {
    if (user) await skipPhotoPrompt(user.uid);
    close();
  }

  return (
    <Screen
      grouped
      contentStyle={{
        flexGrow: 1,
        justifyContent: 'center',
        gap: Spacing.lg,
        padding: Spacing.lg,
      }}>
      <View style={{ alignItems: 'center', gap: Spacing.md }}>
        {picked ? (
          <Image
            testID="add-photo-preview"
            source={{ uri: picked }}
            style={{
              width: PREVIEW,
              height: PREVIEW,
              borderRadius: PREVIEW / 2,
              backgroundColor: colors.surfacePressed,
            }}
            accessibilityIgnoresInvertColors
            accessibilityLabel="Your new photo"
          />
        ) : (
          <Avatar
            name={profile?.name ?? 'You'}
            seed={user?.uid}
            interests={profile?.interests}
            variant={profile?.avatarVariant}
            size={PREVIEW}
            self
            graphOnly
          />
        )}
        <Text variant="title" accessibilityRole="header" style={{ textAlign: 'center' }}>
          {picked ? 'Use this photo?' : 'Add a photo so people can find you'}
        </Text>
        <Text variant="callout" tone="secondary" style={{ textAlign: 'center' }}>
          {picked
            ? 'This is how you will appear on People, in messages and next to your posts.'
            : 'A clear photo of your face helps people you meet recognise you at the event.'}
        </Text>
      </View>

      {isDemo ? (
        <Text variant="callout" tone="secondary" style={{ textAlign: 'center' }}>
          The demo account cannot add a photo.
        </Text>
      ) : picked ? (
        <View style={{ gap: Spacing.sm }}>
          <Button
            label="Use this photo"
            onPress={save}
            busy={busy === 'save'}
            testID="add-photo-save"
          />
          <Button
            label="Choose another"
            variant="secondary"
            onPress={() => setPicked(null)}
            disabled={busy !== null}
          />
        </View>
      ) : (
        <View style={{ gap: Spacing.sm }}>
          <Button
            label="Take a selfie"
            icon="camera"
            onPress={() => choose('camera')}
            disabled={busy !== null}
            testID="add-photo-camera"
          />
          <Button
            label="Choose from your photos"
            icon="photo.on.rectangle"
            variant="secondary"
            onPress={() => choose('library')}
            busy={busy === 'pick'}
            testID="add-photo-library"
          />
        </View>
      )}

      {error ? (
        <Text
          tone="danger"
          variant="callout"
          accessibilityLiveRegion="polite"
          style={{ textAlign: 'center' }}>
          {error}
        </Text>
      ) : null}

      <Button
        label="Not now"
        variant="text"
        onPress={notNow}
        disabled={busy === 'save'}
        testID="add-photo-skip"
      />
    </Screen>
  );
}

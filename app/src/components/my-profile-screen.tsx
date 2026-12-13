import { useEffect, useRef, useState } from 'react';
import { Alert, Image, Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { parseLinkedIn, parseX } from '@kgc/shared';

import { Button } from '@/components/button';
import { Text } from '@/components/text';
import { Brand, Colors } from '@/constants/theme';
import { useKeyboardScroll } from '@/hooks/use-keyboard-scroll';
import { useScheme } from '@/hooks/use-theme';
import { allConferences } from '@/lib/conference/conference';
import type { ConferenceId } from '@/lib/conference/conference-core';
import { initialsOf, type MyProfile } from '@/lib/conference/my-profile-core';
import { saveMyProfileEverywhere, signedInConferences, signOutEverywhere } from '@/lib/conference/my-profile';

/**
 * "Your profile", opened from the avatar on the conference picker (T522).
 *
 * My profile is the KGC account's profile (T522 addendum 2), kept on this
 * phone only while that account is signed in. Saving here writes it to every
 * conference account signed in on this phone, each in its own project; one
 * not yet opened gets it on first entry. Sign out, here or on Me, signs out
 * of everything and returns to the sign-in screen.
 */

/** The round avatar on the picker: photo or initials, 52 pt. */
export function MyProfileAvatar({ my, onPress }: { my: MyProfile | null | undefined; onPress: () => void }) {
  const scheme = useScheme();
  const colors = Colors[scheme];
  const initials = initialsOf(my?.name);
  return (
    <Pressable
      testID="picker-profile"
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel="Your profile"
      hitSlop={8}
      style={({ pressed }) => [
        styles.avatar,
        {
          backgroundColor: initials ? Brand.blue : colors.surface,
          borderColor: colors.hairline,
          opacity: pressed ? 0.8 : 1,
        },
      ]}
    >
      {my?.photoURL ? (
        <Image source={{ uri: my.photoURL }} style={styles.avatarImage} />
      ) : initials ? (
        <Text variant="heading" style={{ color: '#FFFFFF' }}>
          {initials}
        </Text>
      ) : (
        <Text variant="title3" tone="secondary">
          ?
        </Text>
      )}
    </Pressable>
  );
}

const names = (ids: ConferenceId[]) => ids.map((id) => allConferences()[id].name).join(' and ');

export function MyProfileScreen({ my, onClose }: { my: MyProfile | null | undefined; onClose: () => void }) {
  const scheme = useScheme();
  const colors = Colors[scheme];
  const insets = useSafeAreaInsets();
  const [name, setName] = useState(my?.name ?? '');
  const [title, setTitle] = useState(my?.title ?? '');
  const [company, setCompany] = useState(my?.company ?? '');
  const [bio, setBio] = useState(my?.bio ?? '');
  const [linkedin, setLinkedin] = useState(my?.linkedin ?? '');
  const [x, setX] = useState(my?.x ?? '');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [signedIn, setSignedIn] = useState<ConferenceId[]>([]);

  useEffect(() => {
    void signedInConferences().then(setSignedIn);
  }, []);

  async function save() {
    if (!name.trim()) return setMessage('Enter your name.');
    const li = parseLinkedIn(linkedin);
    const xx = parseX(x);
    if (!li.ok) return setMessage(li.error);
    if (!xx.ok) return setMessage(xx.error);
    setBusy(true);
    setMessage(null);
    try {
      const { delivered } = await saveMyProfileEverywhere({
        name,
        title,
        company,
        bio,
        interests: my?.interests ?? [],
        linkedin,
        x,
      });
      setMessage(
        delivered.length
          ? `Saved in ${names(delivered)}.`
          : 'Saved. It fills in your profile when you open a conference.',
      );
    } catch (e) {
      setMessage((e as Error).message || 'Could not save. Try again.');
    } finally {
      setBusy(false);
    }
  }

  function confirmSignOut() {
    Alert.alert('Sign out everywhere?', 'This signs you out of your KGC account and every conference on this phone.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Sign out',
        style: 'destructive',
        onPress: () => {
          void signOutEverywhere().then(() => {
            setSignedIn([]);
            setMessage('Signed out of every conference on this phone.');
          });
        },
      },
    ]);
  }

  // The keyboard (T539): as on the first-run sheet. Next moves down the
  // single-line fields; About is multi-line, so its return key is a newline.
  const kb = useKeyboardScroll();
  const refs = useRef<Record<string, TextInput | null>>({});
  const ORDER = ['Name', 'Title', 'Company', 'LinkedIn', 'X'];
  const field = (
    label: string,
    value: string,
    set: (v: string) => void,
    extra: Partial<React.ComponentProps<typeof TextInput>> = {},
  ) => (
    <View style={{ gap: 6 }}>
      <Text variant="subhead" tone="secondary">
        {label}
      </Text>
      <TextInput
        ref={(r) => {
          refs.current[label] = r;
        }}
        value={value}
        onChangeText={set}
        onFocus={kb.reveal({ get current() { return refs.current[label] ?? null; } })}
        {...(ORDER.includes(label)
          ? ORDER.indexOf(label) < ORDER.length - 1
            ? {
                returnKeyType: 'next' as const,
                submitBehavior: 'submit' as const,
                onSubmitEditing: () => refs.current[ORDER[ORDER.indexOf(label) + 1]]?.focus(),
              }
            : { returnKeyType: 'done' as const, submitBehavior: 'blurAndSubmit' as const }
          : {})}
        accessibilityLabel={label}
        placeholderTextColor={colors.textTertiary}
        style={[
          styles.input,
          {
            color: colors.text,
            backgroundColor: colors.surface,
            borderColor: colors.border,
          },
        ]}
        {...extra}
      />
    </View>
  );

  return (
    <View testID="my-profile-screen" style={{ flex: 1, backgroundColor: colors.background }}>
      <View style={[styles.header, { paddingTop: insets.top + 8, borderColor: colors.hairline }]}>
        <Pressable onPress={onClose} accessibilityRole="button" hitSlop={10}>
          <Text variant="body" tone="tint">
            Close
          </Text>
        </Pressable>
        <Text variant="heading" accessibilityRole="header">
          Your profile
        </Text>
        <View style={{ width: 44 }} />
      </View>
      <ScrollView
        ref={kb.ref}
        {...kb.scrollProps}
        contentContainerStyle={{
          padding: 20,
          gap: 16,
          paddingBottom: insets.bottom + 32,
        }}
      >
        <View style={{ alignItems: 'center', gap: 8 }}>
          <MyProfileAvatar
            my={{
              ...(my ?? {
                title: '',
                company: '',
                bio: '',
                interests: [],
                linkedin: '',
                x: '',
                updatedAt: 0,
              }),
              name,
            }}
            onPress={() => {}}
          />
          <Text variant="subhead" tone="secondary" style={{ textAlign: 'center' }}>
            Your KGC account profile. Each conference you open uses it.
          </Text>
        </View>
        {field('Name', name, setName, {
          autoComplete: 'name',
          textContentType: 'name',
        })}
        {field('Title', title, setTitle)}
        {field('Company', company, setCompany, {
          textContentType: 'organizationName',
        })}
        {field('LinkedIn', linkedin, setLinkedin, {
          autoCapitalize: 'none',
          autoCorrect: false,
          keyboardType: 'url',
          placeholder: 'linkedin.com/in/yourname',
        })}
        {field('X', x, setX, {
          autoCapitalize: 'none',
          autoCorrect: false,
          placeholder: '@yourname',
        })}
        {field('About you', bio, setBio, {
          multiline: true,
          style: [
            styles.input,
            styles.bio,
            {
              color: colors.text,
              backgroundColor: colors.surface,
              borderColor: colors.border,
            },
          ],
        })}
        {message ? (
          <Text variant="callout" tone="secondary" testID="my-profile-message">
            {message}
          </Text>
        ) : null}
        <Button
          label="Save"
          onPress={() => void save()}
          busy={busy}
          disabled={busy}
          testID="my-profile-save"
        />
        {signedIn.length ? (
          <Pressable testID="my-profile-signout" onPress={confirmSignOut} accessibilityRole="button" style={{ paddingVertical: 12 }}>
            <Text variant="body" tone="danger" style={{ textAlign: 'center' }}>
              Sign out everywhere
            </Text>
          </Pressable>
        ) : null}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  avatar: {
    width: 52,
    height: 52,
    borderRadius: 26,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    borderWidth: StyleSheet.hairlineWidth,
  },
  avatarImage: { width: 52, height: 52 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingBottom: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  input: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 16,
  },
  bio: { minHeight: 96, textAlignVertical: 'top' },
});

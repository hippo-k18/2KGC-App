import { useEffect, useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, TextInput, View } from 'react-native';
import { useRouter } from 'expo-router';
import { deleteDoc, doc, serverTimestamp, setDoc } from 'firebase/firestore';

import { COLLECTIONS, EVENT_ID } from '@kgc/shared';

import { Avatar } from '@/components/avatar';
import { AvatarPicker } from '@/components/avatar-picker';
import { Button } from '@/components/button';
import { DataErrorBanner } from '@/components/data-error';
import { FilterChip } from '@/components/filter-chip';
import { PushedHeader } from '@/components/pushed-header';
import { Text } from '@/components/text';
import { HAIRLINE, Layout, Radius, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useAuth } from '@/lib/auth/auth-provider';
import { useTracks } from '@/lib/data/tracks';
import { getDb } from '@/lib/firebase/client';
import { directoryEntryFields } from '@/lib/data/directory-entry-core';
import { normaliseVariant } from '@/lib/avatar/graph-avatar-core';
import { removeProfilePhoto } from '@/lib/photo/photo';

/**
 * Editing your own profile.
 *
 * Until now nothing in the app could write a profile, so every attendee was
 * whatever the registration import said they were — the directory was frozen
 * seed data and a typo in someone's name was permanent.
 *
 * Two writes, not one. The profile is the record; `directory/{uid}` is the
 * public projection other attendees actually read, and it does not update
 * itself while the mirror trigger is unbuilt. Saving a new job title that never
 * reaches the directory looks exactly like a save that failed.
 *
 * Interests are picked from the event's tracks rather than typed. Free text
 * would give "Ontologies", "ontology" and "Ontologies & Taxonomies" as three
 * different filters, which makes the People tab's interest row useless.
 */
export default function EditProfileScreen() {
  const colors = useTheme();
  const router = useRouter();
  const { user, profile, isDemo } = useAuth();
  const [removing, setRemoving] = useState(false);
  const { tracks, error: tracksError, retry: retryTracks } = useTracks();

  const [name, setName] = useState('');
  const [title, setTitle] = useState('');
  const [company, setCompany] = useState('');
  const [bio, setBio] = useState('');
  const [interests, setInterests] = useState<string[]>([]);
  const [avatarVariant, setAvatarVariant] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hydrated, setHydrated] = useState(false);

  // Seed the form once the profile arrives, but never again — re-seeding on a
  // later snapshot would wipe what the user is halfway through typing.
  useEffect(() => {
    if (!profile || hydrated) return;
    setName(profile.name ?? '');
    setTitle(profile.title ?? '');
    setCompany(profile.company ?? '');
    setBio(profile.bio ?? '');
    setInterests(profile.interests ?? []);
    setAvatarVariant(normaliseVariant(profile.avatarVariant));
    setHydrated(true);
  }, [profile, hydrated]);

  const toggleInterest = (t: string) =>
    setInterests((prev) =>
      prev.includes(t) ? prev.filter((i) => i !== t) : prev.length >= 20 ? prev : [...prev, t],
    );

  async function save() {
    if (!user) return;
    const trimmed = name.trim();
    if (!trimmed) {
      setError('Enter your name.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await setDoc(
        doc(getDb(), COLLECTIONS.users, user.uid),
        {
          name: trimmed,
          title: title.trim(),
          company: company.trim(),
          bio: bio.trim(),
          interests,
          avatarVariant,
          onboarded: true,
          updatedAt: serverTimestamp(),
        },
        { merge: true },
      );

      // Keep the public projection in step. The rules bound every field here,
      // so an over-long name or a 21st interest is rejected server-side too.
      const entry = doc(getDb(), COLLECTIONS.directory, user.uid);
      if (profile?.visibleInDirectory) {
        // Every field, the photo included: this replaces the listing (T496).
        await setDoc(entry, {
          ...directoryEntryFields(user.uid, EVENT_ID, {
            name: trimmed,
            title,
            company,
            interests,
            avatarVariant,
            photoURL: profile.photoURL,
          }),
          updatedAt: serverTimestamp(),
        });
      } else {
        // Hidden means absent, so an edit must not quietly re-list you.
        await deleteDoc(entry).catch(() => undefined);
      }

      // `router.back()` was wrong, and wrong in a way that depended on where you
      // came from. This screen is pushed from three places — the Me row, and the
      // avatar in the Home and Agenda headers — and only the first one leaves
      // `/me` underneath it in the Me tab's stack. Opened from either header,
      // popping this screen pops the *parent* navigator instead and lands you
      // back on Home, so saving your profile looked like the app throwing you
      // out. `dismissTo` pops to `/me` when it is there and replaces this screen
      // with it when it is not, which makes the destination the same either way
      // — and the same one the header's own back button promises.
      //
      // The param is the confirmation. Every write above is silent on success,
      // and a form that navigates away without a word is indistinguishable from
      // one that failed: `/me` reads it and says so. See `me/index.tsx`.
      router.dismissTo('/me?saved=1');
    } catch (e) {
      setError('Could not save. Check your connection and try again.');
      console.warn('[profile] save failed:', (e as Error).message);
    } finally {
      setBusy(false);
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
    <>
      <PushedHeader title="Edit profile" backTitle="Me" backHref="/me" />
      <KeyboardAvoidingView
        style={{ flex: 1, backgroundColor: colors.background }}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        keyboardVerticalOffset={90}>
        <ScrollView
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ padding: Spacing.md, gap: Spacing.md, paddingBottom: Spacing.xxl }}>
          <Text
            variant="title"
            accessibilityRole="header"
            style={{ paddingHorizontal: Layout.titleGutter - Layout.cardGutter }}>
            Edit profile
          </Text>
          <View style={{ alignItems: 'center', gap: Spacing.sm }}>
            <Avatar
              name={name || 'You'}
              photoURL={profile?.photoURL}
              company={company}
              size={88}
              self
              seed={user?.uid}
              interests={interests}
              variant={avatarVariant}
            />
            {isDemo ? null : (
              <View style={{ flexDirection: 'row', gap: Spacing.lg }}>
                <Button
                  label={profile?.photoURL ? 'Change photo' : 'Add a photo'}
                  variant="text"
                  icon="camera"
                  onPress={() => router.push('/add-photo')}
                  testID="profile-photo"
                />
                {profile?.photoURL ? (
                  <Button
                    label="Remove photo"
                    variant="text"
                    busy={removing}
                    onPress={async () => {
                      if (!user) return;
                      setRemoving(true);
                      const res = await removeProfilePhoto(user.uid, profile);
                      setRemoving(false);
                      if (!res.ok) setError(res.message);
                    }}
                  />
                ) : null}
              </View>
            )}
          </View>

          <Labelled label="Avatar">
            <AvatarPicker
              name={name || 'You'}
              seed={user?.uid ?? name}
              interests={interests}
              value={avatarVariant}
              onChange={setAvatarVariant}
              hasPhoto={Boolean(profile?.photoURL)}
            />
          </Labelled>

          <Labelled label="Name">
            <TextInput
              value={name}
              onChangeText={setName}
              style={field}
              placeholder="Your name"
              placeholderTextColor={colors.textTertiary}
              accessibilityLabel="Name"
              maxLength={120}
            />
          </Labelled>

          <Labelled label="Job title">
            <TextInput
              value={title}
              onChangeText={setTitle}
              style={field}
              // A prompt, not a specimen. "Principal Ontologist" is a real job
              // title, so an empty box read as one somebody had already filled
              // in, while Company and About below asked a question.
              placeholder="What you do"
              placeholderTextColor={colors.textTertiary}
              accessibilityLabel="Job title"
              maxLength={120}
            />
          </Labelled>

          <Labelled label="Company">
            <TextInput
              value={company}
              onChangeText={setCompany}
              style={field}
              placeholder="Where you work"
              placeholderTextColor={colors.textTertiary}
              accessibilityLabel="Company"
              maxLength={120}
            />
          </Labelled>

          <Labelled label="About">
            <TextInput
              value={bio}
              onChangeText={setBio}
              style={[field, { minHeight: 110, textAlignVertical: 'top' }]}
              placeholder="What you work on"
              placeholderTextColor={colors.textTertiary}
              accessibilityLabel="About you"
              multiline
              maxLength={600}
            />
          </Labelled>

          <Labelled label={`Interests, ${interests.length}/20`}>
            {/* The chips *are* the tracks, so a refused read leaves this section
                empty and the attendee concludes the event has no topics to pick
                from — and saves a profile with no interests, which is what the
                People tab's filter row is built out of. */}
            {tracksError ? (
              <DataErrorBanner
                error={tracksError}
                subject="the list of topics"
                onRetry={retryTracks}
              />
            ) : null}
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.sm }}>
              {tracks.map((t) => (
                <FilterChip
                  key={t.id}
                  label={t.name}
                  dotColor={t.color}
                  selected={interests.includes(t.name)}
                  onPress={() => toggleInterest(t.name)}
                />
              ))}
            </View>
          </Labelled>

          {error ? (
            <Text tone="danger" variant="caption" accessibilityLiveRegion="polite">
              {error}
            </Text>
          ) : null}

          <Button label="Save" accessibilityLabel="Save profile" onPress={save} busy={busy} />

          <Text variant="caption" tone="tertiary">
            {profile?.visibleInDirectory
              ? 'Other attendees can see this.'
              : 'You are hidden from the directory.'}
          </Text>
        </ScrollView>
      </KeyboardAvoidingView>
    </>
  );
}

function Labelled({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <View style={{ gap: Spacing.sm }}>
      <Text
        variant="subhead"
        tone="secondary"
        style={{ fontWeight: '600', paddingHorizontal: Layout.titleGutter - Layout.cardGutter }}>
        {label}
      </Text>
      {children}
    </View>
  );
}

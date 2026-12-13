import { useEffect, useRef, useState } from 'react';
import { ScrollView, TextInput, View, type LayoutChangeEvent } from 'react-native';
import { useRouter } from 'expo-router';

import { MAX_INTERESTS, isProfileComplete, migrateInterests, parseLinkedIn, parseX } from '@kgc/shared';

import { Avatar } from '@/components/avatar';
import { Button } from '@/components/button';
import { InterestPicker } from '@/components/interest-picker';
import { usePhotoEditor } from '@/components/photo-editor';
import { PushedHeader } from '@/components/pushed-header';
import { Text } from '@/components/text';
import { HAIRLINE, Layout, Radius, Spacing } from '@/constants/theme';
import { useKeyboardScroll } from '@/hooks/use-keyboard-scroll';
import { useTheme } from '@/hooks/use-theme';
import { useAuth } from '@/lib/auth/auth-provider';
import { rememberMyProfile } from '@/lib/conference/my-profile';
import { saveProfile } from '@/lib/profile/save-profile';
import { notePoints } from '@/lib/engagement/points-events';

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
 * Interests are picked from a fixed list (`@kgc/shared` interests.ts) rather
 * than typed. Free text would give "Ontologies", "ontology" and "Ontologies &
 * Taxonomies" as three different filters, which makes the People tab's
 * interest row useless. A profile saved with old labels opens translated.
 */
export default function EditProfileScreen() {
  const colors = useTheme();
  const router = useRouter();
  const { user, profile, isDemo } = useAuth();
  const photo = usePhotoEditor();

  const [name, setName] = useState('');
  const [title, setTitle] = useState('');
  const [company, setCompany] = useState('');
  const [bio, setBio] = useState('');
  const [interests, setInterests] = useState<string[]>([]);
  const [linkedin, setLinkedin] = useState('');
  const [x, setX] = useState('');
  const [linkedinError, setLinkedinError] = useState<string | null>(null);
  const [xError, setXError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hydrated, setHydrated] = useState(false);
  // Where the link fields sit in the scroll view, so a refused Save can take
  // the attendee to the one that is wrong (T512).
  // The keyboard (T539): the same behaviour as the first-run sheet. Native
  // insets, the focused field scrolled just above the keys, drag to dismiss.
  const kb = useKeyboardScroll();
  const scroller = kb.ref;
  const nameInput = useRef<TextInput>(null);
  const titleInput = useRef<TextInput>(null);
  const companyInput = useRef<TextInput>(null);
  const bioInput = useRef<TextInput>(null);
  const linkedinInput = useRef<TextInput>(null);
  const xInput = useRef<TextInput>(null);
  const fieldY = useRef<{ linkedin: number; x: number }>({ linkedin: 0, x: 0 });

  // Seed the form once the profile arrives, but never again — re-seeding on a
  // later snapshot would wipe what the user is halfway through typing.
  useEffect(() => {
    if (!profile || hydrated) return;
    setName(profile.name ?? '');
    setTitle(profile.title ?? '');
    setCompany(profile.company ?? '');
    setBio(profile.bio ?? '');
    setInterests(migrateInterests(profile.interests));
    setLinkedin(profile.social?.linkedin ?? '');
    setX(profile.social?.x ?? '');
    setHydrated(true);
  }, [profile, hydrated]);

  async function save() {
    if (!user) return;
    const trimmed = name.trim();
    if (!trimmed) {
      setError('Enter your name.');
      return;
    }
    // LinkedIn and X (T509): checked here so the message sits under the field
    // that is wrong; `saveProfile` checks again and the rules a third time.
    const li = parseLinkedIn(linkedin);
    const xx = parseX(x);
    setLinkedinError(li.ok ? null : li.error);
    setXError(xx.ok ? null : xx.error);
    if (!li.ok || !xx.ok) {
      // The field is often a screen above Save, so say it here too and go
      // there: a Save that does nothing visible looks broken (T510).
      setError(
        !li.ok && !xx.ok
          ? 'Check the LinkedIn and X links above.'
          : !li.ok
            ? 'Check the LinkedIn link above.'
            : 'Check the X link above.',
      );
      const y = !li.ok ? fieldY.current.linkedin : fieldY.current.x;
      scroller.current?.scrollTo({ y: Math.max(0, y - Spacing.md), animated: true });
      (!li.ok ? linkedinInput : xInput).current?.focus();
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await saveProfile(user.uid, profile, {
        name: trimmed,
        title,
        company,
        bio,
        interests,
        linkedin,
        x,
      });
      // A complete profile earns points once (T555); the toast decides.
      if (isProfileComplete({ name: trimmed, title, company, bio, interests, photoURL: profile?.photoURL })) {
        notePoints('profileComplete');
      }
      // My profile on this device (T522): the other conference gets it too.
      void rememberMyProfile({ name: trimmed, title, company, bio, interests, linkedin, x }, profile);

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
      <View style={{ flex: 1, backgroundColor: colors.background }}>
        <ScrollView
          ref={scroller}
          {...kb.scrollProps}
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
            />
            {isDemo ? null : (
              <Button
                label={profile?.photoURL ? 'Change photo' : 'Add a photo'}
                variant="text"
                icon="camera"
                busy={photo.busy}
                onPress={photo.open}
                testID="profile-photo"
              />
            )}
            {photo.error ? (
              <Text tone="danger" variant="caption" accessibilityLiveRegion="polite">
                {photo.error}
              </Text>
            ) : null}
            {photo.sheet}
          </View>

          <Labelled label="Name">
            <TextInput
              ref={nameInput}
              value={name}
              onChangeText={setName}
              onFocus={kb.reveal(nameInput)}
              returnKeyType="next"
              submitBehavior="submit"
              onSubmitEditing={() => titleInput.current?.focus()}
              style={field}
              placeholder="Your name"
              placeholderTextColor={colors.textTertiary}
              accessibilityLabel="Name"
              maxLength={120}
            />
          </Labelled>

          <Labelled label="Job title">
            <TextInput
              ref={titleInput}
              value={title}
              onChangeText={setTitle}
              onFocus={kb.reveal(titleInput)}
              returnKeyType="next"
              submitBehavior="submit"
              onSubmitEditing={() => companyInput.current?.focus()}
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
              ref={companyInput}
              value={company}
              onChangeText={setCompany}
              onFocus={kb.reveal(companyInput)}
              returnKeyType="next"
              submitBehavior="submit"
              onSubmitEditing={() => bioInput.current?.focus()}
              style={field}
              placeholder="Where you work"
              placeholderTextColor={colors.textTertiary}
              accessibilityLabel="Company"
              maxLength={120}
            />
          </Labelled>

          <Labelled label="About">
            <TextInput
              ref={bioInput}
              value={bio}
              onChangeText={setBio}
              onFocus={kb.reveal(bioInput)}
              style={[field, { minHeight: 110, textAlignVertical: 'top' }]}
              placeholder="What you work on"
              placeholderTextColor={colors.textTertiary}
              accessibilityLabel="About you"
              multiline
              maxLength={600}
            />
          </Labelled>

          <Labelled label="LinkedIn" onLayout={(e) => (fieldY.current.linkedin = e.nativeEvent.layout.y)}>
            <TextInput
              ref={linkedinInput}
              value={linkedin}
              onFocus={kb.reveal(linkedinInput)}
              returnKeyType="next"
              submitBehavior="submit"
              onSubmitEditing={() => xInput.current?.focus()}
              onChangeText={(v) => {
                setLinkedin(v);
                if (linkedinError) {
                  setLinkedinError(null);
                  setError(null);
                }
              }}
              style={[field, linkedinError ? { borderColor: colors.danger } : null]}
              placeholder="linkedin.com/in/your-name"
              placeholderTextColor={colors.textTertiary}
              accessibilityLabel="LinkedIn profile link"
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="url"
              textContentType="URL"
              maxLength={400}
              testID="profile-linkedin"
            />
            {linkedinError ? (
              <Text tone="danger" variant="caption" accessibilityLiveRegion="polite">
                {linkedinError}
              </Text>
            ) : null}
          </Labelled>

          <Labelled label="X" onLayout={(e) => (fieldY.current.x = e.nativeEvent.layout.y)}>
            <TextInput
              ref={xInput}
              value={x}
              onFocus={kb.reveal(xInput)}
              returnKeyType="done"
              submitBehavior="blurAndSubmit"
              onChangeText={(v) => {
                setX(v);
                if (xError) {
                  setXError(null);
                  setError(null);
                }
              }}
              style={[field, xError ? { borderColor: colors.danger } : null]}
              placeholder="@yourname"
              placeholderTextColor={colors.textTertiary}
              accessibilityLabel="X handle or profile link"
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="url"
              textContentType="URL"
              maxLength={400}
              testID="profile-x"
            />
            {xError ? (
              <Text tone="danger" variant="caption" accessibilityLiveRegion="polite">
                {xError}
              </Text>
            ) : null}
          </Labelled>

          <Labelled label={`Interests, ${interests.length}/${MAX_INTERESTS}`}>
            <InterestPicker value={interests} onChange={setInterests} testID="profile-interests" />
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
      </View>
    </>
  );
}

function Labelled({
  label,
  children,
  onLayout,
}: {
  label: string;
  children: React.ReactNode;
  onLayout?: (e: LayoutChangeEvent) => void;
}) {
  return (
    <View style={{ gap: Spacing.sm }} onLayout={onLayout}>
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

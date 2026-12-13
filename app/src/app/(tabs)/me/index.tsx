import { useEffect, useState } from 'react';
import { Alert, Linking, Platform, Pressable, Switch, View } from 'react-native';
import Animated from 'react-native-reanimated';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { deleteDoc, doc, serverTimestamp, setDoc } from 'firebase/firestore';

import { COLLECTIONS, EVENT_ID } from '@kgc/shared';

import { DECORATIVE } from '@/components/a11y';
import { Avatar } from '@/components/avatar';
import { combineFailures, DataErrorBanner } from '@/components/data-error';
import { ICON_TILE, IconTile, ListRow, SectionHeader } from '@/components/list-row';
import { Icon } from '@/components/icon';
import { usePhotoEditor } from '@/components/photo-editor';
import { SegmentedControl } from '@/components/segmented-control';
import { TabHeader } from '@/components/tab-header';
import { useCollapsingTitle } from '@/hooks/use-collapsing-title';
import { Text } from '@/components/text';
import { Brand, HAIRLINE, Layout, Radius, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useBadge } from '@/lib/data/badge';
import { useEventSettings } from '@/lib/data/event-settings';
import { logout, useAuth } from '@/lib/auth/auth-provider';
import { useCanLinkTicket } from '@/lib/auth/apple';
import { useSavedSessions } from '@/lib/data/saved-sessions';
import { useGamification } from '@/lib/data/engagement';
import { useAppAccess } from '@/lib/data/app-access';
import { totalUnread, useThreads } from '@/lib/data/messages';
import { useBlocked } from '@/lib/data/safety';
import { getDb } from '@/lib/firebase/client';
import { directoryEntryFields } from '@/lib/data/directory-entry-core';
import { contactAddress, PRIVACY_URL, TERMS_URL } from '@/lib/legal';
import { setAppearance, useAppearance, type AppearanceChoice } from '@/lib/appearance';
import { appVersionLabel } from '@/lib/app-version';
import { allConferences } from '@/lib/conference/conference';
import { useConference } from '@/lib/conference/conference-gate';
import { useFeedback } from '@/components/feedback-layer';
import { LiveActivitySetting } from '@/components/live-activity-setting';
import { PUSH_AVAILABLE } from '@/lib/push/registration';
import { NetworkingSection } from '@/components/networking-section';

const APPEARANCE_CHOICES: AppearanceChoice[] = ['light', 'dark', 'system'];
const APPEARANCE_LABELS = ['Light', 'Dark', 'Automatic'] as const;

/**
 * Me — profile, the things you need in a hurry, and privacy.
 *
 * This tab replaces Whova's Messages tab. The trade is deliberate: an inbox is
 * empty for most attendees all week, whereas the badge QR, the wifi password
 * and the privacy switches are things people reach for repeatedly and currently
 * have nowhere to live.
 */
export default function MeScreen() {
  const collapse = useCollapsingTitle();
  const colors = useTheme();
  const { event, branding } = useEventSettings();
  const router = useRouter();
  const { conference, switchConference } = useConference();
  const conferenceName = allConferences()[conference].name;
  const { openFeedback } = useFeedback();
  const photo = usePhotoEditor();
  const { user, profile, profileError, retryProfile, isDemo } = useAuth();
  const { saved, error: savedError, retry: retrySaved } = useSavedSessions();
  const { threads, error: threadsError, retry: retryThreads } = useThreads(user?.uid);
  const { blocked } = useBlocked();
  const unread = totalUnread(threads, user?.uid, blocked);
  const { messagingEnabled } = useAppAccess();
  const { settings: gamification } = useGamification();
  // The category an organizer gave this attendee. It lives on their registration.
  const { badge, badges, loading: badgeLoading } = useBadge();
  // An Apple sign-in with no ticket here may have one under another address.
  const canLink = useCanLinkTicket(user);
  const showLink = canLink && !badgeLoading && badges.length === 0;
  const appearance = useAppearance();

  const failure = combineFailures([
    { error: profileError, subject: 'your profile', retry: retryProfile },
    { error: savedError, subject: 'your saved sessions', retry: retrySaved },
    { error: threadsError, subject: 'your unread message count', retry: retryThreads },
  ]);

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  /*
   * Confirming a save that happened on another screen.
   *
   * `me/profile.tsx` writes the profile *and* the directory projection, both
   * silently, and then leaves. Nothing on the way out said the write landed, and
   * a name that happens to look the same afterwards is not evidence — a save
   * that failed looked exactly like one that worked. It now returns here with
   * `?saved=1` and this says so.
   *
   * The param is cleared as soon as it is read, so a reload of `/me` — or coming
   * back to the tab an hour later — does not re-announce a save from earlier;
   * and the notice retires itself, because a confirmation that stays on screen
   * stops being about the thing you just did.
   */
  const { saved: savedParam } = useLocalSearchParams<{ saved?: string }>();
  const [savedNotice, setSavedNotice] = useState(false);

  useEffect(() => {
    if (!savedParam) return;
    setSavedNotice(true);
    router.setParams({ saved: undefined });
    const timer = setTimeout(() => setSavedNotice(false), 6000);
    return () => clearTimeout(timer);
  }, [savedParam, router]);

  async function setFlag(
    field: 'visibleInDirectory' | 'messagingEnabled' | 'leaderboardOptOut',
    value: boolean,
  ) {
    if (!user) return;
    setSaving(true);
    setError(null);
    try {
      // `setDoc(..., merge)` rather than `updateDoc`: a real attendee arriving
      // through sign-in may not have a profile document yet, and `updateDoc`
      // fails with `not-found` on one that does not exist.
      await setDoc(
        doc(getDb(), COLLECTIONS.users, user.uid),
        { [field]: value, updatedAt: serverTimestamp() },
        { merge: true },
      );

      // Directory visibility has to move the projection itself, not just the
      // flag. The `mirrorDirectory` trigger will own this once Cloud Functions
      // exist; until then the client does it, because the alternative is a
      // switch that claims to hide you and does not.
      if (field === 'visibleInDirectory') {
        const entry = doc(getDb(), COLLECTIONS.directory, user.uid);
        if (value) {
          await setDoc(entry, {
            // `name` must be a non-empty string — the rules enforce it, because
            // an entry with no name crashes the People tab for every attendee.
            ...directoryEntryFields(
              user.uid,
              EVENT_ID,
              profile ?? {},
              user.email?.split('@')[0] || 'Attendee',
            ),
            updatedAt: serverTimestamp(),
          });
        } else {
          await deleteDoc(entry);
        }
      }
    } catch (e) {
      // Surfaced rather than swallowed: a privacy control that fails silently
      // is the failure mode that matters most here.
      setError('Could not save that. Check your connection and try again.');
      console.warn('[me] privacy toggle failed:', (e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  /**
   * Asked first on a phone: the header button sits where a stray tap lands,
   * and getting back in means a new emailed code. Alerts do nothing on web,
   * so there it signs out straight away, as the row always did.
   */
  function confirmSignOut() {
    if (Platform.OS === 'web') {
      void logout();
      return;
    }
    Alert.alert('Sign out?', user?.email ? `You are signed in as ${user.email}.` : undefined, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Sign out', style: 'destructive', onPress: () => void logout() },
    ]);
  }

  const switchColors = {
    trackColor: { true: colors.accent, false: colors.fill },
    ios_backgroundColor: colors.fill,
  };

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      {/*
        Sign out in the header, where it is found without scrolling (T480
        round 4: the owner looked for it and did not find it at the foot of
        the tab). The Account section below keeps its row too.
      */}
      <TabHeader
        title="Me"
        collapse={collapse}
        trailing={
          <Pressable
            onPress={confirmSignOut}
            accessibilityRole="button"
            accessibilityLabel="Sign out"
            hitSlop={Spacing.sm}
            style={({ pressed }) => ({
              minHeight: 40,
              justifyContent: 'center',
              paddingHorizontal: Spacing.xs,
              opacity: pressed ? 0.4 : 1,
            })}>
            <Text variant="body" tone="tint" style={{ fontWeight: '600' }}>
              Sign out
            </Text>
          </Pressable>
        }
      />
      {/*
        Automatic insets: without them Terms, the last row, sat under the iOS
        tab bar (T456).
      */}
      <Animated.ScrollView
        {...collapse.scrollProps}
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={{ paddingBottom: Spacing.xxl }}>
        {failure ? (
          <View style={{ paddingTop: Spacing.sm }}>
            <DataErrorBanner {...failure} />
          </View>
        ) : null}

        <View style={{ paddingHorizontal: Layout.cardGutter }}>
          {savedNotice ? (
            <View
              accessibilityLiveRegion="polite"
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: Spacing.sm,
                backgroundColor: colors.accentSoft,
                borderRadius: Radius.lg,
                paddingHorizontal: Spacing.md,
                paddingVertical: Spacing.sm,
                marginTop: Spacing.sm,
              }}>
              <Icon name="checkmark.circle.fill" size={18} color={colors.tint} />
              <Text variant="callout" tone="tint" style={{ flex: 1 }}>
                Profile saved
              </Text>
            </View>
          ) : null}

          <ProfileCard
            name={profile?.name ?? 'Your profile'}
            photoURL={profile?.photoURL}
            company={profile?.company}
            seed={user?.uid}
            interests={profile?.interests}
            role={[profile?.title, profile?.company].filter(Boolean).join(', ')}
            tags={[
              profile?.roles?.includes('organizer') ? 'Organizer' : null,
              badge?.category ?? null,
            ]}
            onEdit={() => router.push('/me/profile')}
            onBadge={() => router.push('/me/badge')}
          />

        </View>

        {profile && !profile.photoURL && !isDemo ? (
          // Always here while there is no photo, so skipping it on the welcome
          // sheet never loses it (T496, T498).
          <View style={{ paddingHorizontal: Layout.cardGutter, paddingTop: Spacing.md }}>
            <ListRow
              testID="me-add-photo"
              leading={<IconTile icon="camera" />}
              leadingSize={ICON_TILE}
              title="Add a photo"
              subtitle={photo.busy ? 'Uploading your photo' : (photo.error ?? 'So people you meet can find you')}
              onPress={photo.open}
              chevron
              first
              last
            />
          </View>
        ) : null}

        <SectionHeader>My conference</SectionHeader>
        <View style={{ paddingHorizontal: Layout.cardGutter }}>
          {/* Back to the conference picker (T522). This account stays signed in here. */}
          <ListRow
            leading={<IconTile icon="arrow.left.arrow.right" />}
            leadingSize={ICON_TILE}
            title="Switch conference"
            value={conferenceName}
            onPress={switchConference}
            chevron
            first
          />
          <ListRow
            leading={<IconTile icon="calendar" />}
            leadingSize={ICON_TILE}
            title="My schedule"
            value={`${saved.size} ${saved.size === 1 ? 'session' : 'sessions'}`}
            onPress={() => router.push('/me/schedule')}
            chevron
          />
          <ListRow
            leading={<IconTile icon="doc.text" />}
            leadingSize={ICON_TILE}
            title="Certificates"
            onPress={() => router.push('/me/certificates')}
            chevron
          />
          {messagingEnabled ? (
            <ListRow
              leading={<IconTile icon="bubble.left" />}
              leadingSize={ICON_TILE}
              title="Messages"
              value={unread ? `${unread} unread` : undefined}
              onPress={() => router.push({ pathname: '/messages', params: { from: 'me' } })}
              chevron
            />
          ) : null}
          {/* Push (T562). KGC 2027 only: the Demo Conference sends none. */}
          {conference === 'kgc-2027' && PUSH_AVAILABLE ? (
            <ListRow
              testID="me-notifications"
              leading={<IconTile icon="bell" />}
              leadingSize={ICON_TILE}
              title="Notifications"
              onPress={() => router.push('/me/notifications')}
              chevron
            />
          ) : null}
          <ListRow
            leading={<IconTile icon="mappin" />}
            leadingSize={ICON_TILE}
            title="Venue"
            value={event.venue}
            last
          />
        </View>

        <NetworkingSection />

        <SectionHeader>Privacy</SectionHeader>
        <View style={{ paddingHorizontal: Layout.cardGutter }}>
          <ListRow
            title="Show me in the directory"
            first
            last={!messagingEnabled && !gamification.enabled}
            trailing={
              <Switch
                value={profile?.visibleInDirectory ?? false}
                disabled={saving}
                onValueChange={(v) => setFlag('visibleInDirectory', v)}
                accessibilityLabel="Show me in the attendee directory"
                {...switchColors}
              />
            }
          />
          {/*
            Hidden, not disabled, while the organizers have messaging off for
            the whole event: a personal switch over something nobody can do is
            a control with no effect either way.
          */}
          {messagingEnabled ? (
            <ListRow
              title="Allow direct messages"
              // True on its own: turning it off records the preference and
              // stops the dashboard's broadcasts; nothing stops another
              // attendee writing to you, because there is no rule on `threads`
              // that would.
              subtitle="Applies to messages from the organizers"
              last={!gamification.enabled}
              trailing={
                <Switch
                  value={profile?.messagingEnabled ?? false}
                  disabled={saving}
                  onValueChange={(v) => setFlag('messagingEnabled', v)}
                  accessibilityLabel="Allow direct messages"
                  {...switchColors}
                />
              }
            />
          ) : null}
          {/*
            The leaderboard (T555). Off hides your name from the board; your
            score stays, and only you can see it on the leaderboard screen.
          */}
          {gamification.enabled ? (
            <ListRow
              title="Show me on the leaderboard"
              subtitle="When off, your points stay private to you"
              last
              trailing={
                <Switch
                  value={profile?.leaderboardOptOut !== true}
                  disabled={saving}
                  onValueChange={(v) => setFlag('leaderboardOptOut', !v)}
                  accessibilityLabel="Show me on the leaderboard"
                  testID="leaderboard-switch"
                  {...switchColors}
                />
              }
            />
          ) : null}
          {error ? (
            <Text
              tone="danger"
              variant="subhead"
              accessibilityLiveRegion="polite"
              style={{ paddingHorizontal: Spacing.xs, paddingTop: Spacing.sm }}>
              {error}
            </Text>
          ) : null}
          {messagingEnabled ? null : (
            <Text
              variant="subhead"
              tone="tertiary"
              style={{ paddingHorizontal: Spacing.xs, paddingTop: Spacing.sm }}>
              Messaging is off for this event.
            </Text>
          )}
        </View>

        <SectionHeader>Appearance</SectionHeader>
        <View style={{ paddingHorizontal: Layout.cardGutter }}>
          <SegmentedControl
            options={APPEARANCE_LABELS}
            value={APPEARANCE_CHOICES.indexOf(appearance)}
            onChange={(i) => setAppearance(APPEARANCE_CHOICES[i])}
            label="Appearance"
          />
        </View>

        <LiveActivitySetting />

        <SectionHeader>Account</SectionHeader>
        <View style={{ paddingHorizontal: Layout.cardGutter }}>
          <ListRow title="Email" value={user?.email ?? 'Signed in'} valueOneLine first />
          {showLink ? (
            <ListRow title="Link a ticket" chevron onPress={() => router.push('/me/link-ticket')} />
          ) : null}
          <ListRow title="Sign out" accent onPress={confirmSignOut} />
          <ListRow
            title="Delete account"
            destructive
            last
            onPress={() => router.push('/me/delete-account')}
          />
        </View>

        {/* Required by both stores: a way to reach the organizers, and the policies. */}
        <SectionHeader>Help</SectionHeader>
        <View style={{ paddingHorizontal: Layout.cardGutter }}>
          <ListRow
            title="Contact us"
            subtitle={contactAddress(branding.supportEmail)}
            first
            onPress={() => void Linking.openURL(`mailto:${contactAddress(branding.supportEmail)}`)}
            chevron
          />
          <ListRow
            title="Send feedback"
            testID="me-send-feedback"
            onPress={openFeedback}
            chevron
          />
          <ListRow
            title="Privacy policy"
            onPress={() => void Linking.openURL(PRIVACY_URL)}
            chevron
          />
          <ListRow title="Terms" last onPress={() => void Linking.openURL(TERMS_URL)} chevron />
        </View>

        {/* Which build this is, for testers reporting a problem. */}
        <Text
          variant="subhead"
          tone="secondary"
          selectable
          style={{ textAlign: 'center', paddingTop: Spacing.lg }}>
          {conference === 'demo' ? `${appVersionLabel()} · ${conferenceName}` : appVersionLabel()}
        </Text>
      </Animated.ScrollView>
      {photo.sheet}
    </View>
  );
}

/**
 * The profile card at the top of Me: avatar, name, role, any badge label, an
 * Edit link, then the full-width navy "Show my badge" row with a white QR tile.
 */
function ProfileCard({
  name,
  photoURL,
  company,
  seed,
  interests,
  role,
  tags,
  onEdit,
  onBadge,
}: {
  name: string;
  photoURL?: string;
  company?: string;
  seed?: string;
  interests?: string[];
  role: string;
  tags: (string | null)[];
  onEdit: () => void;
  onBadge: () => void;
}) {
  const colors = useTheme();
  const labels = tags.filter(Boolean) as string[];
  return (
    <View
      style={{
        marginTop: Spacing.sm,
        padding: Spacing.md,
        gap: Spacing.md,
        borderRadius: Radius.xl,
        borderWidth: HAIRLINE,
        borderColor: colors.hairline,
        backgroundColor: colors.surface,
      }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
        <Avatar
          name={name}
          photoURL={photoURL}
          company={company}
          size={60}
          self
          seed={seed}
          interests={interests}
        />
        <View style={{ flex: 1, gap: 3 }}>
          <Text variant="title3" style={{ fontSize: 19 }}>
            {name}
          </Text>
          {role ? (
            <Text variant="callout" tone="secondary" style={{ fontSize: 14 }}>
              {role}
            </Text>
          ) : null}
          {labels.length ? (
            <Text variant="label" tone="tint">
              {labels.join(', ')}
            </Text>
          ) : null}
        </View>
        <Pressable
          onPress={onEdit}
          accessibilityRole="button"
          accessibilityLabel="Edit your profile"
          hitSlop={12}
          style={({ pressed }) => ({ opacity: pressed ? 0.5 : 1, paddingVertical: 4 })}>
          <Text variant="callout" tone="tint" style={{ fontWeight: '500' }}>
            Edit
          </Text>
        </Pressable>
      </View>
      <Pressable
        onPress={onBadge}
        accessibilityRole="button"
        accessibilityLabel="Show my badge"
        style={({ pressed }) => ({
          flexDirection: 'row',
          alignItems: 'center',
          gap: 14,
          padding: 12,
          borderRadius: Radius.button,
          backgroundColor: colors.heroCard,
          opacity: pressed ? 0.85 : 1,
        })}>
        <View
          style={{
            width: 44,
            height: 44,
            borderRadius: 10,
            backgroundColor: colors.logoPlate,
            alignItems: 'center',
            justifyContent: 'center',
          }}
          {...DECORATIVE}>
          <Icon name="qrcode" size={30} weight="regular" color={Brand.blue} />
        </View>
        <View style={{ flex: 1, gap: 2 }}>
          <Text variant="heading" style={{ color: colors.onHero }}>
            Show my badge
          </Text>
          <Text variant="subhead" style={{ color: colors.heroMuted }}>
            Scan at check-in
          </Text>
        </View>
        <Icon name="chevron.right" size={14} color={colors.heroMuted} />
      </Pressable>
    </View>
  );
}

import { Pressable, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { doc } from 'firebase/firestore';

import { COLLECTIONS, type DirectoryDoc, type WithId } from '@kgc/shared';

import { Avatar } from '@/components/avatar';
import { SocialLinks, socialLinksToShow } from '@/components/social-links';
import { Button } from '@/components/button';
import { DataError } from '@/components/data-error';
import { EmptyState } from '@/components/empty-state';
import { Icon } from '@/components/icon';
import { PushedHeader } from '@/components/pushed-header';
import { SafetyMenu } from '@/components/safety-sheet';
import { Screen } from '@/components/screen';
import { SkeletonBlock, SkeletonScreen } from '@/components/skeleton';
import { Text } from '@/components/text';
import { BUTTON_HEIGHT, HAIRLINE, Layout, Radius, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useAuth } from '@/lib/auth/auth-provider';
import { useAppAccess } from '@/lib/data/app-access';
import { canMessagePerson, directMessageRoute } from '@/lib/data/dm-core';
import { fixtureAttendee, useSavedContacts } from '@/lib/data/directory';
import { useBlocked } from '@/lib/data/safety';
import { useSuggestionReason } from '@/lib/data/suggestions';
import { useDocument } from '@/lib/data/use-document';
import { getDb } from '@/lib/firebase/client';

type Entry = WithId<DirectoryDoc>;

/**
 * The card's avatar and its primary action, as constants rather than literals,
 * because the loading placeholder has to draw the same two boxes. A skeleton that
 * disagrees with the real layout by a few points makes the content jump when it
 * arrives, which is the jitter the placeholder exists to prevent.
 */
const AVATAR_PLACEHOLDER = 96;
const MESSAGE_BUTTON_HEIGHT = BUTTON_HEIGHT;

/**
 * An attendee's public card.
 *
 * Everything here comes from the `directory` projection, not from `users` —
 * the full profile carries an email address and notification preferences that
 * no other attendee has any business reading, and the security rules enforce
 * that. If someone has opted out, this document does not exist and the screen
 * says so rather than leaking the fact that they are registered.
 */
export default function PersonScreen() {
  const { uid } = useLocalSearchParams<{ uid: string }>();
  const colors = useTheme();
  const router = useRouter();
  const { user } = useAuth();
  const { messagingEnabled } = useAppAccess();

  // `useDocument`, not a bare `onSnapshot`. The listener this replaces had no
  // error callback — the omission that unmounts the entire app rather than one
  // screen — and no error state either, so a refused read parked the card on a
  // permanently blank body. "Profile not available: this attendee is not listed
  // in the directory" is the *correct* answer for a genuine opt-out and a false
  // one for a denial, and the two were indistinguishable.
  // A sample attendee comes from the bundle and never touches Firestore.
  const sample = fixtureAttendee(uid);
  const read = useDocument<Entry>(
    () => (uid && !sample ? doc(getDb(), COLLECTIONS.directory, uid) : null),
    [uid],
    (id, d) => ({ id, ...d }) as Entry,
  );
  const person = sample ?? read.data;
  const status = sample ? 'ready' : read.status;
  const error = sample ? null : read.error;
  const retry = read.retry;
  // Settled and absent — an opt-out, which is a real answer and not an error.
  const missing = status === 'ready' && !person;

  // Above the early returns — see the note in `agenda/[id].tsx`. Both states
  // below are reachable from a cold link, and neither had a way out.
  const { blocked } = useBlocked();
  const isBlocked = Boolean(uid && blocked.has(uid));
  const { isSaved, toggle: toggleBookmark } = useSavedContacts();
  // Set when this person is one of your suggestions, from the same ranking as
  // Home's carousel, so the reason shown there is the reason shown here.
  const whyMeet = useSuggestionReason(uid);
  // Report and Block live here even when the profile is gone or hidden, so
  // someone who was blocked can always be unblocked from the same place.
  const header = (
    <PushedHeader
      backTitle="People"
      backHref="/people"
      headerRight={() =>
        uid && !sample ? (
          <SafetyMenu
            target={{ type: 'user', uid }}
            authorId={uid}
            authorName={person?.name}
            subject="this profile"
            // Only a photo the person uploaded can be reported as theirs; a
            // headshot or logo shown in its place is not on their listing.
            photoUid={person?.photoURL ? uid : undefined}
          />
        ) : null
      }
    />
  );

  if (error) {
    return (
      <>
        {header}
        <Screen grouped>
          <DataError error={error} subject="this profile" onRetry={retry} />
        </Screen>
      </>
    );
  }
  if (missing) {
    return (
      <>
        {header}
        <Screen grouped>
          <EmptyState
            icon="person.slash"
            title="Profile not available"
            message="This attendee is not listed in the directory."
          />
        </Screen>
      </>
    );
  }
  if (!person) {
    // A card-shaped placeholder rather than the empty `View` this replaces —
    // same reasoning as `agenda/[id].tsx`: the wait is floored by the SDK's
    // ten-second offline timeout, and a blank that long reads as a crash.
    return (
      <>
        {header}
        <Screen grouped>
          <SkeletonScreen
            label="this profile"
            slowNotice="Still loading. Check your connection.">
            <View style={{ alignItems: 'center', gap: Spacing.sm, paddingTop: Spacing.sm }}>
              <SkeletonBlock width={AVATAR_PLACEHOLDER} height={AVATAR_PLACEHOLDER} radius={Radius.pill} />
              <SkeletonBlock width="45%" height={22} />
              <SkeletonBlock width="65%" height={16} />
            </View>
            <SkeletonBlock height={MESSAGE_BUTTON_HEIGHT} radius={Radius.button} />
            <View style={{ gap: Spacing.sm }}>
              <SkeletonBlock width="25%" height={12} />
              <SkeletonBlock width="80%" height={28} radius={Radius.sm} />
            </View>
          </SkeletonScreen>
        </Screen>
      </>
    );
  }

  const isMe = person.uid === user?.uid;
  // A sample person's conversation stays on this phone (T509), so Message is
  // offered to them too. Bookmarking would write an invented uid to Firestore.
  const canMessage = canMessagePerson({ me: user?.uid, other: person.uid, messagingEnabled, blocked: isBlocked });
  // The bookmark moved here from the star on each People row: the redesign's
  // rows carry a chevron and nothing else. Bookmarking yourself means nothing.
  const canBookmark = !sample && !isMe && Boolean(user);
  const bookmarked = isSaved(person.uid);

  return (
    <>
      {header}
      <Screen padded={false} contentStyle={{ gap: 0, paddingBottom: Spacing.xxl }}>
        <View style={{ alignItems: 'center', gap: 6, paddingHorizontal: 24, paddingTop: 8 }}>
          <View style={{ marginBottom: 8 }}>
            <Avatar
              name={person.name}
              photoURL={person.photoURL}
              company={person.company}
              size={AVATAR_PLACEHOLDER}
              self={isMe}
              seed={person.uid}
              interests={person.interests}
            />
          </View>
          <Text variant="title" accessibilityRole="header" style={{ textAlign: 'center' }}>
            {person.name}
          </Text>
          {person.title || person.company ? (
            <Text variant="callout" tone="secondary" style={{ textAlign: 'center' }}>
              {[person.title, person.company].filter(Boolean).join(', ')}
            </Text>
          ) : null}
          {/* LinkedIn and X from their listing (T509); nothing if they added neither. */}
          {socialLinksToShow(person.social?.linkedin, person.social?.x).length ? (
            <View style={{ paddingTop: 10 }}>
              <SocialLinks linkedin={person.social?.linkedin} x={person.social?.x} name={person.name} />
            </View>
          ) : null}
        </View>

        {whyMeet && !isBlocked ? (
          <Text
            variant="subhead"
            tone="tint"
            style={{ textAlign: 'center', paddingHorizontal: Layout.titleGutter, paddingTop: 10 }}>
            Why meet: {whyMeet}
          </Text>
        ) : null}

        {isBlocked ? (
          <Text
            variant="callout"
            tone="secondary"
            style={{ textAlign: 'center', paddingHorizontal: Layout.titleGutter, paddingTop: 16 }}>
            You blocked {person.name}.
          </Text>
        ) : null}

        {canMessage || canBookmark ? (
          <View
            style={{
              flexDirection: 'row',
              gap: 10,
              paddingHorizontal: Layout.cardGutter,
              paddingTop: 20,
            }}>
            {canMessage && user ? (
              <Button
                label="Message"
                icon="bubble.left"
                accessibilityLabel={`Message ${person.name}`}
                onPress={() => {
                  const route = directMessageRoute(user.uid, person.uid);
                  router.push({ pathname: route.pathname, params: route.params });
                }}
                style={{ flex: 1 }}
              />
            ) : null}
            {canBookmark ? (
              <BookmarkButton
                name={person.name}
                bookmarked={bookmarked}
                onPress={() => toggleBookmark(person.uid)}
                fill={!canMessage}
              />
            ) : null}
          </View>
        ) : null}

        {person.interests?.length ? (
          <View style={{ gap: 10, paddingHorizontal: Layout.titleGutter, paddingTop: 24 }}>
            <Text variant="title3" accessibilityRole="header">
              Interests
            </Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.sm }}>
              {person.interests.map((i) => (
                <View
                  key={i}
                  style={{
                    backgroundColor: colors.accentSoft,
                    borderRadius: Radius.sm,
                    paddingHorizontal: 10,
                    paddingVertical: 5,
                  }}>
                  <Text variant="subhead" tone="tint" style={{ fontWeight: '500' }}>
                    {i}
                  </Text>
                </View>
              ))}
            </View>
          </View>
        ) : null}
      </Screen>
    </>
  );
}

/**
 * The secondary toggle beside Message. Not `Button`, which has no selected
 * state to announce: VoiceOver has to hear whether the bookmark is on.
 */
function BookmarkButton({
  name,
  bookmarked,
  onPress,
  fill,
}: {
  name: string;
  bookmarked: boolean;
  onPress: () => void;
  /** Take the whole row when there is no Message button beside it. */
  fill?: boolean;
}) {
  const colors = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected: bookmarked }}
      accessibilityLabel={bookmarked ? `Remove ${name} from your bookmarks` : `Bookmark ${name}`}
      style={({ pressed }) => ({
        flex: fill ? 1 : undefined,
        minHeight: BUTTON_HEIGHT,
        paddingHorizontal: 16,
        paddingVertical: 8,
        borderRadius: Radius.button,
        borderWidth: HAIRLINE,
        borderColor: bookmarked ? colors.accentSoft : colors.border,
        backgroundColor: bookmarked
          ? colors.accentSoft
          : pressed
            ? colors.surfacePressed
            : colors.surface,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 8,
      })}>
      <Icon name={bookmarked ? 'bookmark.fill' : 'bookmark'} size={18} color={colors.tint} />
      <Text variant="heading" tone="tint" style={{ flexShrink: 1, textAlign: 'center' }}>
        {bookmarked ? 'Bookmarked' : 'Bookmark'}
      </Text>
    </Pressable>
  );
}

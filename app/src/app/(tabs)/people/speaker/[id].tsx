import { View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { doc } from 'firebase/firestore';

import { COLLECTIONS, type SpeakerDoc, type WithId } from '@kgc/shared';

import { Avatar } from '@/components/avatar';
import { SocialLinks, socialLinksToShow } from '@/components/social-links';
import { DataError } from '@/components/data-error';
import { EmptyState } from '@/components/empty-state';
import { PushedHeader } from '@/components/pushed-header';
import { Screen } from '@/components/screen';
import { SessionCard } from '@/components/session-card';
import { SkeletonBlock, SkeletonScreen } from '@/components/skeleton';
import { Text } from '@/components/text';
import { Layout, Radius, Spacing } from '@/constants/theme';
import { useDocument } from '@/lib/data/use-document';
import { useSessions } from '@/lib/data/sessions';
import { fixtureSpeaker } from '@/lib/data/directory';
import { getDb } from '@/lib/firebase/client';

type Entry = WithId<SpeakerDoc>;

const AVATAR = 96;

/**
 * A speaker's card, and the sessions they are on.
 *
 * This route did not exist, and its absence was the largest dead end in the
 * app: the People tab's Speakers segment made a row pressable only when the
 * speaker also held a ticket (`userId`, which resolves to an attendee profile),
 * and **none of the forty-five speakers has one**. So every row in the segment
 * was inert — forty-five people with a written bio and a list of sessions,
 * behind a row that did nothing when you tapped it.
 *
 * `userId` is still worth honouring where it exists, and the row keeps sending
 * those to `/people/[uid]`: an attendee card carries interests and a Message
 * button, which this screen deliberately does not, because a speaker with no
 * ticket has no account to message.
 */
export default function SpeakerScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();

  // A sample speaker comes from the bundle and never touches Firestore.
  const sample = fixtureSpeaker(id);
  const read = useDocument<Entry>(
    () => (id && !sample ? doc(getDb(), COLLECTIONS.speakers, id) : null),
    [id],
    (docId, d) => ({ id: docId, ...d }) as Entry,
  );
  const speaker = sample ?? read.data;
  const status = sample ? 'ready' : read.status;
  const error = sample ? null : read.error;
  const retry = read.retry;

  // The whole agenda is already loaded and cached for the Agenda tab, so
  // filtering it here costs nothing. Reading `sessionIds` one document at a time
  // would be up to six extra round trips for a screen that is mostly a bio.
  const { sessions } = useSessions();
  const mine = speaker?.sessionIds?.length
    ? (sessions ?? []).filter((s) => speaker.sessionIds.includes(s.id))
    : [];

  const missing = status === 'ready' && !speaker;
  const header = <PushedHeader backTitle="People" backHref="/people" />;

  if (error) {
    return (
      <>
        {header}
        <Screen grouped>
          <DataError error={error} subject="this speaker" onRetry={retry} />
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
            title="Speaker not found"
            message="This speaker is no longer on the programme."
          />
        </Screen>
      </>
    );
  }
  if (!speaker) {
    return (
      <>
        {header}
        <Screen grouped>
          <SkeletonScreen
            label="this speaker"
            slowNotice="Still loading. Check your connection.">
            <View style={{ alignItems: 'center', gap: Spacing.sm, paddingTop: Spacing.sm }}>
              <SkeletonBlock width={AVATAR} height={AVATAR} radius={Radius.pill} />
              <SkeletonBlock width="45%" height={22} />
              <SkeletonBlock width="65%" height={16} />
            </View>
            <SkeletonBlock height={80} radius={Radius.md} />
          </SkeletonScreen>
        </Screen>
      </>
    );
  }

  return (
    <>
      {header}
      <Screen padded={false} contentStyle={{ gap: 0, paddingBottom: Spacing.xxl }}>
        <View style={{ alignItems: 'center', gap: 6, paddingHorizontal: 24, paddingTop: 8 }}>
          <View style={{ marginBottom: 8 }}>
            <Avatar name={speaker.name} photoURL={speaker.photoURL} size={AVATAR} seed={speaker.id} company={speaker.company} />
          </View>
          <Text variant="title" accessibilityRole="header" style={{ textAlign: 'center' }}>
            {speaker.name}
          </Text>
          {speaker.title || speaker.company ? (
            <Text variant="callout" tone="secondary" style={{ textAlign: 'center' }}>
              {[speaker.title, speaker.company].filter(Boolean).join(', ')}
            </Text>
          ) : null}
          {socialLinksToShow(speaker.social?.linkedin, speaker.social?.x).length ? (
            <View style={{ paddingTop: 10 }}>
              <SocialLinks linkedin={speaker.social?.linkedin} x={speaker.social?.x} name={speaker.name} />
            </View>
          ) : null}
        </View>

        {speaker.bio ? (
          <View style={{ gap: 8, paddingHorizontal: Layout.titleGutter, paddingTop: 24 }}>
            <Text variant="title3" accessibilityRole="header">
              About
            </Text>
            <Text variant="paragraph" tone="body">
              {speaker.bio}
            </Text>
          </View>
        ) : null}

        {mine.length > 0 ? (
          <View>
            <Text
              variant="title3"
              accessibilityRole="header"
              style={{ paddingHorizontal: Layout.titleGutter, paddingTop: 24, paddingBottom: 8 }}>
              {mine.length === 1 ? 'Session' : 'Sessions'}
            </Text>
            <View style={{ paddingHorizontal: Layout.cardGutter }}>
              {mine.map((s, i) => (
                <SessionCard
                  key={s.id}
                  session={s}
                  showDay
                  first={i === 0}
                  last={i === mine.length - 1}
                  onPress={() => router.push({ pathname: '/agenda/[id]', params: { id: s.id } })}
                />
              ))}
            </View>
          </View>
        ) : null}
      </Screen>
    </>
  );
}

import { Pressable, View } from 'react-native';
import { useRouter } from 'expo-router';

import { sessionSponsor, type SponsorDoc, type WithId } from '@kgc/shared';

import { DECORATIVE } from '@/components/a11y';
import { DataError } from '@/components/data-error';
import { EmptyState } from '@/components/empty-state';
import { Icon } from '@/components/icon';
import { groupEdge, SectionHeader } from '@/components/list-row';
import { SponsoredChip } from '@/components/sponsors/sponsored-chip';
import { PushedHeader } from '@/components/pushed-header';
import { Screen } from '@/components/screen';
import { SkeletonBlock, SkeletonScreen } from '@/components/skeleton';
import { Text } from '@/components/text';
import { ZoomJoinButton } from '@/components/zoom-join-button';
import { HAIRLINE, Layout, Radius, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useSponsors } from '@/lib/data/directory';
import { useSessions } from '@/lib/data/sessions';
import { useWatchLists, type WatchCandidateSession } from '@/lib/data/watch';
import type { WatchEntry } from '@/lib/data/watch-core';

/**
 * Everything there is to watch, in one place.
 *
 * ── Why this reads no video document at all ─────────────────────────────────
 *
 * `list` is refused on `sessions/{id}/watch`, deliberately: a query across it
 * would be denied outright the moment one session in range was restricted,
 * which is a video library that fails for exactly the people who paid for it.
 * And a `get` per row would be seventy reads and seventy rule evaluations to
 * draw a list.
 *
 * So this screen is built from the session documents the agenda already has in
 * memory. `streamState`, `hasRecording`, the two ticket-name lists and the
 * recording's closing date are on the session for this screen; the links are
 * not, and the player is one tap away on the session's own screen where the
 * gated read actually happens.
 *
 * That means a tag here is the session's word and not the rules'. It is right
 * in every case the dashboard has stamped, and where the reader's own ticket
 * could not be read it says nothing rather than barring somebody on a guess —
 * the same rule `useSessionSeat` follows on the agenda.
 *
 * ── Three lists, and one talk can be in two of them ─────────────────────────
 *
 * A session that streamed this morning and has its recording up belongs under
 * both Live and Recordings at different hours of the day, and somebody looking
 * for the recording should not have to know it was ever live.
 *
 * ── Several live at once ────────────────────────────────────────────────────
 *
 * Parallel tracks stream in parallel. Live now lists every session whose
 * `streamState` is `live`, by start time and then room, and each row opens
 * that session's own stream; nothing picks one (T523).
 */
export default function WatchScreen() {
  const router = useRouter();
  const { sessions, error, loading, retry } = useSessions();
  const { live, upcoming, recordings, anything } = useWatchLists(sessions);
  // One sponsors listener for every row's "Sponsored by" (T523).
  const { byId: sponsorsById } = useSponsors();

  const header = <PushedHeader backTitle="Home" backHref="/home" />;

  if (error) {
    return (
      <>
        {header}
        <Screen grouped>
          <DataError error={error} subject="what is streaming" onRetry={retry} />
        </Screen>
      </>
    );
  }

  if (loading) {
    return (
      <>
        {header}
        <Screen grouped>
          <SkeletonScreen label="what is streaming" slowNotice="Still loading. Check your connection.">
            <SkeletonBlock width="40%" height={26} />
            <SkeletonBlock height={64} radius={Radius.lg} />
            <SkeletonBlock height={64} radius={Radius.lg} />
          </SkeletonScreen>
        </Screen>
      </>
    );
  }

  const open = (id: string) => router.push({ pathname: '/agenda/[id]', params: { id } });

  return (
    <>
      {header}
      <Screen padded={false} contentStyle={{ gap: 0, paddingBottom: Spacing.xxl }}>
        <View style={{ paddingHorizontal: Layout.titleGutter, paddingTop: 6, gap: 6 }}>
          <Text variant="title" accessibilityRole="header">
            Watch
          </Text>
        </View>

        {anything ? null : (
          // Not an error and not a blank: the organizers have not put anything
          // online yet, and that is a sentence rather than an empty box.
          <EmptyState
            icon="video.fill"
            title="Nothing online yet"
          />
        )}

        <WatchSection
          heading="Live now"
          rows={live}
          empty={anything ? 'Nothing streaming now.' : ''}
          onOpen={open}
          sponsorsById={sponsorsById}
        />
        <WatchSection
          heading="Coming up"
          rows={upcoming}
          empty={anything ? 'Nothing scheduled.' : ''}
          onOpen={open}
          sponsorsById={sponsorsById}
        />
        <WatchSection
          heading="Recordings"
          rows={recordings}
          empty={anything ? 'No recordings yet.' : ''}
          onOpen={open}
          sponsorsById={sponsorsById}
        />
      </Screen>
    </>
  );
}

/**
 * One group.
 *
 * An empty group keeps its heading and says why it is empty, but only once
 * something on the event is online at all — on an event with no streaming the
 * three headings and three apologies would be the whole screen, which is the
 * product narrating its own settings at somebody who can do nothing about it.
 */
function WatchSection({
  heading,
  rows,
  empty,
  onOpen,
  sponsorsById,
}: {
  heading: string;
  rows: WatchEntry<WatchCandidateSession>[];
  /** '' hides the group entirely when it is empty. */
  empty: string;
  onOpen: (id: string) => void;
  sponsorsById: ReadonlyMap<string, WithId<SponsorDoc>>;
}) {
  if (rows.length === 0 && !empty) return null;

  return (
    <View>
      <SectionHeader>{heading}</SectionHeader>

      {rows.length === 0 ? (
        <Text
          variant="subhead"
          tone="tertiary"
          style={{ paddingHorizontal: Layout.titleGutter }}>
          {empty}
        </Text>
      ) : (
        <View style={{ paddingHorizontal: Layout.cardGutter }}>
          {rows.map((row, i, arr) => (
            <WatchRow
              key={row.item.session.id}
              title={row.item.session.title}
              subtitle={[row.item.when, row.item.session.roomName].filter(Boolean).join(', ')}
              // Everything the reader has to know before tapping, on one line:
              // whether their ticket covers it, and when it closes.
              meta={[row.tag, row.note].filter(Boolean).join(', ')}
              sponsor={sessionSponsor(row.item.session, sponsorsById)}
              // A live Zoom session joins from here as well as from its page
              // (T540). The flag on the session says Zoom; the passcode is
              // fetched from www only when the button is pressed.
              zoomSessionId={
                row.item.session.streamState === 'live' && row.item.session.streamProvider === 'zoom'
                  ? row.item.session.id
                  : null
              }
              first={i === 0}
              last={i === arr.length - 1}
              onPress={() => onOpen(row.item.session.id)}
            />
          ))}
        </View>
      )}
    </View>
  );
}

/**
 * `ListRow`'s look, with room under the text for the "Sponsored by" chip.
 * The chip is a sibling of the row's press target, not inside it, so each is
 * one clear button to a screen reader.
 */
function WatchRow({
  title,
  subtitle,
  meta,
  sponsor,
  zoomSessionId,
  first,
  last,
  onPress,
}: {
  title: string;
  subtitle: string;
  meta: string;
  sponsor: WithId<SponsorDoc> | null;
  zoomSessionId: string | null;
  first: boolean;
  last: boolean;
  onPress: () => void;
}) {
  const colors = useTheme();
  return (
    <View style={[{ backgroundColor: colors.surface }, groupEdge(colors.hairline, first, last)]}>
      <Pressable
        onPress={onPress}
        accessibilityRole="button"
        accessibilityLabel={[title, subtitle, meta].filter(Boolean).join(', ')}
        style={({ pressed }) => ({
          flexDirection: 'row',
          alignItems: 'center',
          gap: 12,
          paddingHorizontal: 14,
          paddingTop: 10,
          paddingBottom: sponsor ? 6 : 10,
          minHeight: 48,
          backgroundColor: pressed ? colors.surfacePressed : 'transparent',
        })}>
        <View style={{ flex: 1, gap: 2 }}>
          <Text variant="body" numberOfLines={2} style={{ fontWeight: '600', fontSize: 15 }}>
            {title}
          </Text>
          {subtitle ? (
            <Text variant="subhead" tone="secondary" numberOfLines={2}>
              {subtitle}
            </Text>
          ) : null}
          {meta ? (
            <Text variant="subhead" tone="tertiary" numberOfLines={2}>
              {meta}
            </Text>
          ) : null}
        </View>
        <Icon name="chevron.right" size={14} color={colors.chevron} />
      </Pressable>
      {sponsor ? (
        <View style={{ paddingHorizontal: 14, paddingBottom: 10 }}>
          <SponsoredChip sponsor={sponsor} />
        </View>
      ) : null}
      {zoomSessionId ? (
        <View style={{ paddingHorizontal: 14, paddingBottom: 12 }}>
          <ZoomJoinButton sessionId={zoomSessionId} variant="secondary" />
        </View>
      ) : null}
      {!last ? (
        <View style={{ height: HAIRLINE, backgroundColor: colors.hairline, marginLeft: 14 }} {...DECORATIVE} />
      ) : null}
    </View>
  );
}

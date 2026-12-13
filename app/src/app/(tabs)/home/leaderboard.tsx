import { useState } from 'react';
import { View } from 'react-native';
import { useRouter } from 'expo-router';

import { effectiveActions, type EngagementBoardEntry, type EngagementScoreDoc } from '@kgc/shared';

import { Avatar } from '@/components/avatar';
import { BottomSheet } from '@/components/bottom-sheet';
import { Button } from '@/components/button';
import { DataError } from '@/components/data-error';
import { EmptyState } from '@/components/empty-state';
import { ListRow, SectionHeader } from '@/components/list-row';
import { PushedHeader } from '@/components/pushed-header';
import { Screen } from '@/components/screen';
import { SkeletonBlock, SkeletonScreen } from '@/components/skeleton';
import { SponsorBanner } from '@/components/sponsor-banner';
import { Text } from '@/components/text';
import { HAIRLINE, Layout, Radius, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useAuth } from '@/lib/auth/auth-provider';
import { useGamification, useLeaderboard, useMyScore } from '@/lib/data/engagement';

/**
 * The leaderboard (T555), Whova's: the top 50 by points, your own place
 * pinned above them, and "How to earn points". Every number here was written
 * by the server recompute; the phone only reads.
 */
export default function LeaderboardScreen() {
  const router = useRouter();
  const colors = useTheme();
  const { user, profile } = useAuth();
  const { settings, loading: settingsLoading } = useGamification();
  const { board, loading, error, retry } = useLeaderboard();
  const { score } = useMyScore();
  const [howOpen, setHowOpen] = useState(false);

  const header = <PushedHeader backTitle="Home" backHref="/home" />;

  if (error) {
    return (
      <>
        {header}
        <Screen grouped>
          <DataError error={error} subject="the leaderboard" onRetry={retry} />
        </Screen>
      </>
    );
  }
  if (loading || settingsLoading) {
    return (
      <>
        {header}
        <Screen grouped>
          <SkeletonScreen label="the leaderboard" slowNotice="Still loading. Check your connection.">
            <SkeletonBlock width="40%" height={26} />
            <SkeletonBlock height={72} radius={Radius.lg} />
            <SkeletonBlock height={240} radius={Radius.lg} />
          </SkeletonScreen>
        </Screen>
      </>
    );
  }

  const on = settings.enabled && board?.enabled !== false;
  const entries = board?.entries ?? [];
  const prizes = (settings.prizes || board?.prizes || '').trim();
  const optedOut = profile?.leaderboardOptOut === true;

  const openPerson = (e: EngagementBoardEntry) => {
    if (e.uid === user?.uid) router.push('/me/profile');
    else router.push({ pathname: '/people/[uid]', params: { uid: e.uid } });
  };

  return (
    <>
      {header}
      <Screen padded={false} contentStyle={{ gap: 0, paddingBottom: Spacing.xxl }}>
        <View style={{ paddingHorizontal: Layout.titleGutter, paddingTop: 6, gap: 6 }}>
          <Text variant="title" accessibilityRole="header">
            Leaderboard
          </Text>
          <Text variant="callout" tone="secondary">
            Earn points by taking part. Scores update every few minutes.
          </Text>
        </View>

        {!on ? (
          <EmptyState icon="trophy" title="The leaderboard is not open yet" />
        ) : (
          <>
            {/* You: #N, X points. Shown to you even when you opted out. */}
            <View
              testID="leaderboard-you"
              style={{
                marginHorizontal: Layout.cardGutter,
                marginTop: 18,
                padding: Spacing.md,
                borderRadius: Radius.lg,
                backgroundColor: colors.accentSoft,
                flexDirection: 'row',
                alignItems: 'center',
                gap: 12,
              }}
              accessible
              accessibilityLabel={youLine(score?.rank ?? null, score?.points ?? 0, score?.rankedCount ?? 0)}>
              <Avatar
                name={profile?.name ?? 'You'}
                photoURL={profile?.photoURL}
                company={profile?.company}
                seed={user?.uid}
                interests={profile?.interests}
                size={44}
                self
              />
              <View style={{ flex: 1, gap: 2 }}>
                <Text variant="heading">
                  {score?.rank ? `You: #${score.rank}` : 'You'}
                </Text>
                <Text variant="callout" tone="secondary">
                  {`${score?.points ?? 0} points`}
                  {score?.rankedCount && score.rank ? `, ranked out of ${score.rankedCount} people` : ''}
                </Text>
                {unlistedNote(optedOut, score?.listed === false ? score.unlistedReason : undefined) ? (
                  <Text variant="caption" tone="secondary">
                    {unlistedNote(optedOut, score?.listed === false ? score.unlistedReason : undefined)}
                  </Text>
                ) : null}
              </View>
            </View>

            <View style={{ flexDirection: 'row', paddingHorizontal: Layout.cardGutter, paddingTop: 12 }}>
              <Button
                label="How to earn points"
                variant="secondary"
                icon="star"
                onPress={() => setHowOpen(true)}
                style={{ flex: 1 }}
              />
            </View>

            {/* The leaderboard's sponsor (T566): nothing, and no gap, when none runs here. */}
            <SponsorBanner placement="leaderboard" style={{ paddingTop: 16 }} />

            {prizes ? (
              <View style={{ paddingTop: 8 }}>
                <SectionHeader>Prizes</SectionHeader>
                <Text variant="paragraph" tone="body" style={{ paddingHorizontal: Layout.titleGutter }}>
                  {prizes}
                </Text>
              </View>
            ) : null}

            <View style={{ paddingTop: 8 }}>
              <SectionHeader>{entries.length ? `Top ${entries.length}` : 'Top 50'}</SectionHeader>
              {entries.length ? (
                entries.map((e, i, arr) => (
                  <ListRow
                    key={e.uid}
                    testID={`leader-${i + 1}`}
                    leading={
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                        <Text
                          variant="heading"
                          tone={e.rank <= 3 ? 'tint' : 'secondary'}
                          style={{ width: 28, textAlign: 'right' }}>
                          {e.rank}
                        </Text>
                        <Avatar
                          name={e.name}
                          photoURL={e.photoURL}
                          company={e.company}
                          seed={e.uid}
                          size={36}
                          self={e.uid === user?.uid}
                        />
                      </View>
                    }
                    leadingSize={74}
                    title={e.uid === user?.uid ? `${e.name} (you)` : e.name}
                    subtitle={[e.title, e.company].filter(Boolean).join(', ') || undefined}
                    value={`${e.points}`}
                    chevron
                    first={i === 0}
                    last={i === arr.length - 1}
                    style={{ marginHorizontal: Layout.cardGutter }}
                    onPress={() => openPerson(e)}
                  />
                ))
              ) : (
                <Text variant="callout" tone="tertiary" style={{ paddingHorizontal: Layout.titleGutter }}>
                  Nobody has points yet. Post on Community or ask a question to be first.
                </Text>
              )}
            </View>
          </>
        )}
      </Screen>

      <BottomSheet visible={howOpen} onClose={() => setHowOpen(false)} testID="how-to-earn">
        <HowToEarn settings={settings} onClose={() => setHowOpen(false)} />
      </BottomSheet>
    </>
  );
}

function youLine(rank: number | null, points: number, of: number): string {
  return rank ? `You are number ${rank} of ${of}, with ${points} points` : `You have ${points} points`;
}

/** "How to earn points": the organizer's values, with the daily limits. */
function HowToEarn({
  settings,
  onClose,
}: {
  settings: ReturnType<typeof useGamification>['settings'];
  onClose: () => void;
}) {
  const colors = useTheme();
  const rows = effectiveActions(settings).filter((a) => a.points > 0);
  return (
    <View style={{ gap: Spacing.sm, paddingHorizontal: Spacing.md, paddingBottom: Spacing.lg }}>
      <Text variant="title3" accessibilityRole="header">
        How to earn points
      </Text>
      <View
        style={{
          borderRadius: Radius.lg,
          borderWidth: HAIRLINE,
          borderColor: colors.hairline,
          backgroundColor: colors.surface,
        }}>
        {rows.map((a, i) => (
          <View
            key={a.key}
            accessible
            accessibilityLabel={`${a.label}, ${a.points} points, ${a.capKind === 'once' ? 'once' : `up to ${a.cap} a day`}`}
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              paddingHorizontal: Spacing.md,
              paddingVertical: 10,
              borderTopWidth: i === 0 ? 0 : HAIRLINE,
              borderTopColor: colors.hairline,
              gap: Spacing.sm,
            }}>
            <View style={{ flex: 1 }}>
              <Text variant="callout">{a.label}</Text>
              <Text variant="caption" tone="tertiary">
                {a.capKind === 'once' ? 'Once' : `Up to ${a.cap} a day`}
              </Text>
            </View>
            <Text variant="heading" tone="tint">{`+${a.points}`}</Text>
          </View>
        ))}
      </View>
      <Text variant="caption" tone="tertiary">
        Points are counted from what you do in the app. Hidden posts do not count.
      </Text>
      <Button label="Done" onPress={onClose} />
    </View>
  );
}

/** Why my own line is missing from the public list, when it is. */
function unlistedNote(optedOut: boolean, reason: EngagementScoreDoc['unlistedReason']): string | null {
  if (optedOut || reason === 'optedOut') return 'Only you can see this. You are hidden from the leaderboard.';
  if (reason === 'hidden') return 'Only you can see this. You are not listed in People, so you are not on the leaderboard.';
  if (reason === 'staff') return 'Organizers and staff are not ranked.';
  if (reason === 'speaker') return 'Speakers are not ranked at this event.';
  return null;
}

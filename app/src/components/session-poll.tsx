import { useState } from 'react';
import { Pressable, View } from 'react-native';

import { pollPercent, toggleChoice } from '@kgc/shared';

import { Button } from '@/components/button';
import { DataErrorBanner } from '@/components/data-error';
import { Text } from '@/components/text';
import { HAIRLINE, HIT_TARGET, Radius, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { failureCode } from '@/lib/data/errors';
import { tallyState, useCastVote, useMyVote, usePolls } from '@/lib/data/qa';

/**
 * Live polling on a session.
 *
 * Results are shown only after you have voted, which is the convention Slido and
 * Mentimeter both use — seeing the running tally first anchors the answer.
 *
 * A single-answer poll votes on the tap. A multi-answer poll (T569) ticks
 * answers and votes with the button under them, and the percentages are
 * shares of the people who voted, as on Whova, so they can add up past 100.
 * With live results on, the server recounts every few seconds while the poll
 * is open, so the bars move by themselves.
 *
 * The bars come from the trigger-owned `tallies`, and they are drawn only when
 * that tally can be shown to include the reader's own ballot. The reasoning, and
 * why this screen cannot simply count the votes the way the organizer dashboard
 * does, is in `tallyState` — it is the difference between the organizer and the
 * attendee seeing the same poll and seeing two different numbers.
 */
export function SessionPoll({ sessionId }: { sessionId: string }) {
  const { polls, error, retry } = usePolls(sessionId);
  const poll = polls[0];
  // A refused read used to render nothing whatsoever — the section simply was not
  // there — so an attendee looking for the poll the speaker had just opened
  // concluded there was not one. Silence is not an acceptable answer here.
  if (error) {
    return (
      <DataErrorBanner error={error} subject="the poll for this session" onRetry={retry} />
    );
  }
  if (!poll) return null;
  return <Poll sessionId={sessionId} pollId={poll.id} poll={poll} />;
}

function Poll({
  sessionId,
  pollId,
  poll,
}: {
  sessionId: string;
  pollId: string;
  poll: ReturnType<typeof usePolls>['polls'][number];
}) {
  const colors = useTheme();
  const { vote: myVote, error: voteError } = useMyVote(sessionId, pollId);
  const cast = useCastVote(sessionId, pollId);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const voted = Boolean(myVote);
  const multi = poll.multiSelect === true;
  // A multi-answer selection being made, before it is sent. Null means "show
  // what I voted".
  const [picking, setPicking] = useState<string[] | null>(null);
  const mine = myVote?.optionIds ?? [];
  const shown = picking ?? mine;
  const changed =
    picking !== null && (picking.length !== mine.length || picking.some((id) => !mine.includes(id)));
  const total = poll.totalVotes ?? 0;
  // Not `total > 0`. A stored total is a number whether or not anything has
  // counted the ballots, and printing it beside a live audience is the defect
  // this codebase has fourteen recorded cases of.
  const counted = tallyState(poll, myVote);
  const tallied = counted === 'current' && total > 0;
  // A live poll is counted by the server within seconds of the first vote, so
  // "never counted" there means "not yet", not "no results".
  const noResults = counted === 'never-counted' && !(poll.liveResults && poll.open);

  async function submit(optionIds: string[]) {
    if (!poll.open || busy || optionIds.length === 0) return;
    setBusy(true);
    setError(null);
    const result = await cast(optionIds);
    setBusy(false);
    if (!result.ok) setError('Could not record your vote. Try again.');
    else setPicking(null);
  }

  function choose(optionId: string) {
    if (!poll.open || busy) return;
    if (!multi) {
      void submit([optionId]);
      return;
    }
    setPicking(toggleChoice(poll.options, shown, optionId, true));
  }

  return (
    <View style={{ gap: Spacing.sm }}>
      {/*
        Every other block on a session names itself — About, Materials,
        Questions, Speaker — and this one arrived as a bare sentence between two
        of them. Read at 390 it looks like part of the description rather than
        something to tap, and the only hint that a tap does anything is the line
        under the options saying results appear after you vote.
      */}
      <View
        style={{ flexDirection: 'row', alignItems: 'center', gap: Spacing.sm, paddingHorizontal: 4 }}>
        <Text
          variant="subhead"
          tone="secondary"
          accessibilityRole="header"
          style={{ flex: 1, fontWeight: '600' }}>
          Poll
        </Text>
        {!poll.open ? (
          <Text variant="subhead" tone="tertiary" style={{ fontWeight: '600' }}>
            Closed
          </Text>
        ) : null}
      </View>
      <Text variant="heading">{poll.question}</Text>

      {/* Each option is its own outlined tile rather than a row in a grouped
          card: they are answers to pick between, not a list to scan. */}
      <View style={{ gap: Spacing.sm }}>
        {poll.options.map((opt) => {
          const chosen = shown.includes(opt.id);
          const count = poll.tallies?.[opt.id] ?? 0;
          const percent = tallied ? pollPercent(count, total) : 0;

          return (
            <View
              key={opt.id}
              style={{
                backgroundColor: colors.surface,
                borderRadius: Radius.md,
                borderWidth: HAIRLINE,
                borderColor: chosen ? colors.accent : colors.border,
                overflow: 'hidden',
              }}>
              <Pressable
                onPress={() => choose(opt.id)}
                disabled={!poll.open || busy}
                accessibilityRole={multi ? 'checkbox' : 'button'}
                accessibilityState={
                  multi
                    ? { checked: chosen, disabled: !poll.open }
                    : { selected: chosen, disabled: !poll.open }
                }
                accessibilityLabel={
                  // This label used to announce the stored tally whether or not
                  // the row beside it was showing "—" instead of a share, which
                  // told the one reader who cannot see the dash the number the
                  // dash exists to withhold.
                  voted && tallied
                    ? `${opt.label}, ${count} ${count === 1 ? 'vote' : 'votes'}${chosen ? ', your choice' : ''}`
                    : voted
                      ? `${opt.label}${chosen ? ', your choice' : ''}`
                      : multi
                      ? opt.label
                      : `Vote for ${opt.label}`
                }
                style={({ pressed }) => ({
                  paddingHorizontal: 14,
                  paddingVertical: 12,
                  minHeight: HIT_TARGET,
                  justifyContent: 'center',
                  backgroundColor: pressed ? colors.surfacePressed : 'transparent',
                })}>
                {/* The result bar sits behind the label rather than beside it,
                    so the row stays one tap target at any type size. */}
                {voted && tallied ? (
                  <View
                    style={{
                      position: 'absolute',
                      left: 0,
                      top: 0,
                      bottom: 0,
                      width: `${Math.min(100, percent)}%`,
                      backgroundColor: colors.accentSoft,
                    }}
                    accessibilityElementsHidden
                    importantForAccessibility="no-hide-descendants"
                  />
                ) : null}

                <View style={{ flexDirection: 'row', alignItems: 'center', gap: Spacing.sm }}>
                  <Text
                    variant="callout"
                    style={{ flex: 1, fontWeight: chosen ? '600' : '400' }}
                    tone={chosen ? 'tint' : 'primary'}>
                    {multi ? (chosen ? '☑︎ ' : '☐ ') : chosen ? '✓ ' : ''}
                    {opt.label}
                  </Text>
                  {/* The dash is a share that has not arrived yet. On a poll
                      nothing will ever count there is no share coming, and a
                      column of four dashes under a sentence already saying so
                      reads as a broken tally. */}
                  {voted && (tallied || !noResults) ? (
                    <Text variant="subhead" tone="secondary">
                      {tallied ? `${percent}%` : '—'}
                    </Text>
                  ) : null}
                </View>
              </Pressable>
            </View>
          );
        })}
      </View>

      {multi && poll.open && (!voted || changed) ? (
        <Button
          label={voted ? 'Update vote' : 'Vote'}
          onPress={() => void submit(shown)}
          disabled={shown.length === 0 || (voted && !changed)}
          busy={busy}
          testID="poll-submit"
        />
      ) : null}

      {error ? (
        <Text variant="caption" tone="danger" accessibilityLiveRegion="polite">
          {error}
        </Text>
      ) : null}

      {/* Whether you have voted is read from your own ballot document, so a
          refused read of it re-offers the vote to someone who has already cast
          one — and Firestore rejects the second write, which looks like the poll
          is broken. Said plainly instead. */}
      {voteError ? (
        <Text variant="caption" tone="danger" accessibilityLiveRegion="polite">
          Could not check whether you have already voted ({failureCode(voteError) || 'unknown'}).
        </Text>
      ) : null}

      {/* Two different facts, said as two different sentences. "Counting is
          switched on" was one message for both, and it reads as a promise on the
          poll where nothing will ever count the ballots. */}
      {voted && noResults ? (
        <Text variant="caption" tone="tertiary">
          Vote recorded. This poll has no results.
        </Text>
      ) : voted && !tallied ? (
        <Text variant="caption" tone="tertiary">
          Vote recorded. Counting…
        </Text>
      ) : voted ? (
        <Text variant="caption" tone="tertiary">
          {multi
            ? `${total} ${total === 1 ? 'person' : 'people'} voted`
            : `${total} ${total === 1 ? 'vote' : 'votes'}`}
        </Text>
      ) : poll.open ? (
        <Text variant="caption" tone="tertiary">
          {multi ? 'Choose all that apply, then vote to see results.' : 'Vote to see results.'}
        </Text>
      ) : null}
    </View>
  );
}

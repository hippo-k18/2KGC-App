import { Pressable, useWindowDimensions, View } from 'react-native';

import { DECORATIVE } from '@/components/a11y';
import { Icon } from '@/components/icon';
import { groupEdge } from '@/components/list-row';
import { Text } from '@/components/text';
import { HAIRLINE } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import {
  formatClock,
  formatDayTab,
  formatDuration,
  formatTime,
  type Session,
} from '@/lib/data/sessions';

/** Width of the time column at 1x. */
const TIME_COLUMN = 52;
/**
 * Font scale past which the time column stacks above the title instead of
 * beside it: a fixed column at 2x either clips "10:30" or squeezes the title to
 * a word a line.
 */
const STACK_ABOVE = 1.35;
const DOT = 7;

/**
 * A session as a row in a grouped card: Home's "Up next", My schedule, a
 * speaker's sessions.
 *
 * Time column on the left (start in 15pt semibold, then the length, or the day
 * when `showDay` is set), title and "Room, Speaker" on the right, a chevron.
 * A live session gets the "Live" line in the alert colour; a saved one a small
 * check. Rows draw their share of the card via `first`/`last`.
 */
export function SessionCard({
  session,
  onPress,
  saved,
  first,
  last,
  showDay,
}: {
  session: Session;
  onPress?: () => void;
  saved?: boolean;
  first?: boolean;
  last?: boolean;
  /** Put the day above the time ("Wed 5"), for lists that span days. */
  showDay?: boolean;
}) {
  const colors = useTheme();
  const { fontScale } = useWindowDimensions();
  const stacked = fontScale > STACK_ABOVE;
  const column = Math.round(TIME_COLUMN * Math.max(fontScale, 1));
  const day = showDay ? formatDayTab(session.day).split(' ').slice(0, 2).join(' ') : '';
  const duration = formatDuration(session.startsAtLocal, session.endsAtLocal);
  const meta = [session.roomName, session.speakerNames?.join(', ')].filter(Boolean).join(', ');
  const live = session.streamState === 'live';

  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={
        `${session.title}, ${showDay ? `${formatDayTab(session.day)}, ` : ''}` +
        `${formatTime(session.startsAtLocal)} to ${formatTime(session.endsAtLocal)}` +
        (session.roomName ? `, ${session.roomName}` : '') +
        (session.speakerNames?.length ? `, ${session.speakerNames.join(', ')}` : '') +
        (live ? ', live now' : '') +
        (saved ? ', in your agenda' : '')
      }
      style={({ pressed }) => [
        { backgroundColor: pressed ? colors.surfacePressed : colors.surface },
        groupEdge(colors.hairline, first, last),
      ]}>
      <View
        style={{
          flexDirection: stacked ? 'column' : 'row',
          gap: stacked ? 4 : 14,
          paddingHorizontal: 16,
          paddingVertical: 14,
        }}>
        <View
          style={
            stacked
              ? { flexDirection: 'row', gap: 6, flexWrap: 'wrap', alignItems: 'baseline' }
              : { width: column, gap: 2 }
          }>
          {day ? (
            <Text variant="subhead" tone="secondary" style={{ fontWeight: '600' }}>
              {day}
            </Text>
          ) : null}
          <Text variant="callout" style={{ fontWeight: '600', fontVariant: ['tabular-nums'] }}>
            {formatClock(session.startsAtLocal)}
          </Text>
          {!day && duration ? (
            <Text variant="caption" tone="tertiary" style={{ fontWeight: '400' }}>
              {duration}
            </Text>
          ) : null}
        </View>
        <View style={{ flex: stacked ? undefined : 1, gap: 4, minWidth: 0 }}>
          {live ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <View
                style={{ width: DOT, height: DOT, borderRadius: DOT / 2, backgroundColor: colors.liveDot }}
                {...DECORATIVE}
              />
              <Text variant="label" style={{ color: colors.liveText }}>
                Live, ends {formatClock(session.endsAtLocal)}
              </Text>
            </View>
          ) : null}
          <Text variant="heading" style={{ fontSize: 15, lineHeight: 20 }}>
            {session.title}
          </Text>
          {meta ? (
            <Text variant="subhead" tone="secondary">
              {meta}
            </Text>
          ) : null}
        </View>
        {!stacked ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            {saved ? <Icon name="checkmark" size={14} color={colors.tint} /> : null}
            <Icon name="chevron.right" size={14} color={colors.chevron} />
          </View>
        ) : null}
      </View>
      {!last ? (
        <View
          style={{
            height: HAIRLINE,
            backgroundColor: colors.hairline,
            marginLeft: stacked ? 16 : 16 + column + 14,
          }}
          {...DECORATIVE}
        />
      ) : null}
    </Pressable>
  );
}

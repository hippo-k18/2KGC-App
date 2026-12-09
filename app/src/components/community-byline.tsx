import { View } from 'react-native';

import { Avatar } from '@/components/avatar';
import { Text } from '@/components/text';
import { useTheme } from '@/hooks/use-theme';
import { roleLine, timeLine, type Author } from '@/lib/data/community-byline-core';

/**
 * A post's or a reply's byline on the community board (T541): the face, the
 * name, the role line and the time, the same for everyone. Your own adds a
 * small "You" tag beside your name, and a post still on its way says
 * "Sending…" where the time goes.
 */
export function CommunityByline({
  author,
  time,
  pending,
  size = 32,
  testID,
}: {
  author: Author | undefined;
  /** "2 hours ago". */
  time: string;
  pending?: boolean;
  /** Avatar size: 32 on a post, 24 on a reply. */
  size?: number;
  testID?: string;
}) {
  const colors = useTheme();
  const role = roleLine(author);
  const when = timeLine(time, pending);
  const compact = size < 28;
  return (
    <View
      style={{ flexDirection: 'row', alignItems: 'center', gap: compact ? 8 : 10, flexShrink: 1 }}
      testID={testID}
      accessible
      accessibilityLabel={[author?.name ?? 'Attendee', author?.isMe ? 'you' : null, role || null, when]
        .filter(Boolean)
        .join(', ')}>
      {author ? (
        <Avatar
          name={author.name}
          photoURL={author.photoURL}
          company={author.company}
          seed={author.uid}
          interests={author.interests}
          size={size}
          self={author.isMe}
        />
      ) : null}
      <View style={{ flexShrink: 1, gap: compact ? 0 : 1 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <Text
            variant="subhead"
            numberOfLines={1}
            style={{ fontWeight: '600', flexShrink: 1 }}>
            {author?.name ?? 'Attendee'}
          </Text>
          {author?.isMe ? (
            <View
              testID={testID ? `${testID}-you` : undefined}
              style={{
                paddingHorizontal: 6,
                paddingVertical: 1,
                borderRadius: 6,
                backgroundColor: colors.fill,
              }}>
              <Text variant="caption" tone="secondary" style={{ fontWeight: '600' }}>
                You
              </Text>
            </View>
          ) : null}
        </View>
        <Text variant="subhead" tone="tertiary" numberOfLines={1} style={{ fontSize: compact ? 13 : 14 }}>
          {role ? `${role} · ${when}` : when}
        </Text>
      </View>
    </View>
  );
}

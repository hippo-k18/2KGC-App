import { Pressable, View } from 'react-native';

import { CommunityByline } from '@/components/community-byline';
import { Icon } from '@/components/icon';
import { PostPhoto } from '@/components/post-photo';
import { Text } from '@/components/text';
import { HAIRLINE, Layout, Radius } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { roleLine, timeLine, type Author } from '@/lib/data/community-byline-core';

/**
 * One post as its own card (T541): the topic in teal when it has one, the
 * title, two lines of the body, the byline, and the reply and reaction
 * counts. Every post is drawn by this, yours included, so yours looks like
 * everyone else's: same byline, same counts, a small "You" tag at most, and
 * "Sending…" for the moment before the server has it.
 */
export function CommunityPostCard({
  topic,
  title,
  preview,
  author,
  time,
  pending,
  replies,
  likes,
  sample,
  imageUrl,
  onPress,
  testID,
}: {
  /** The topic's name, or undefined for a post with no topic. */
  topic?: string;
  title: string;
  preview?: string;
  author: Author | undefined;
  /** "2 hours ago". */
  time: string;
  pending?: boolean;
  /** Undefined until counted; drawn as nothing rather than a confident zero. */
  replies?: number;
  likes?: number;
  sample?: boolean;
  /** One photo (T555). */
  imageUrl?: string;
  onPress: () => void;
  testID?: string;
}) {
  const colors = useTheme();
  const replyText = replyLabel(replies);
  return (
    <Pressable
      onPress={onPress}
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={[
        topic,
        title,
        preview,
        author?.name ?? 'Attendee',
        author?.isMe ? 'you' : null,
        roleLine(author) || null,
        timeLine(time, pending),
        replyText,
        likes ? `${likes} ${likes === 1 ? 'reaction' : 'reactions'}` : null,
      ]
        .filter(Boolean)
        .join('. ')}
      style={({ pressed }) => ({
        marginHorizontal: Layout.cardGutter,
        padding: 16,
        gap: 8,
        borderRadius: Radius.lg,
        borderWidth: HAIRLINE,
        borderColor: colors.hairline,
        backgroundColor: pressed ? colors.surfacePressed : colors.surface,
      })}>
      {topic || sample ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          {topic ? (
            <Text variant="label" tone="teal" numberOfLines={1} style={{ flexShrink: 1 }}>
              {topic}
            </Text>
          ) : null}
          {sample ? (
            <Text variant="label" tone="tertiary">
              Sample
            </Text>
          ) : null}
        </View>
      ) : null}
      <Text variant="heading" numberOfLines={3}>
        {title}
      </Text>
      {preview ? (
        <Text variant="callout" tone="secondary" numberOfLines={2} style={{ fontSize: 14 }}>
          {preview}
        </Text>
      ) : null}
      {imageUrl ? <PostPhoto url={imageUrl} size={120} /> : null}
      <CommunityByline author={author} time={time} pending={pending} testID={testID ? `${testID}-byline` : undefined} />
      {replyText || likes ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 16, flexWrap: 'wrap' }}>
          {replyText ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
              <Icon name="bubble.left" size={15} weight="regular" color={colors.textTertiary} />
              <Text variant="subhead" tone="tertiary">
                {replyText}
              </Text>
            </View>
          ) : null}
          {likes ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
              <Icon name="heart" size={15} weight="regular" color={colors.textTertiary} />
              <Text variant="subhead" tone="tertiary">
                {likes}
              </Text>
            </View>
          ) : null}
        </View>
      ) : null}
    </Pressable>
  );
}

/**
 * `undefined` means the count has not arrived yet, and renders as nothing at
 * all. An earlier version said "No replies yet" for a count that was always
 * zero, on posts with replies visible the moment you tapped in.
 */
export function replyLabel(count: number | undefined): string | null {
  if (count === undefined) return null;
  if (!count) return 'No replies yet';
  return `${count} ${count === 1 ? 'reply' : 'replies'}`;
}

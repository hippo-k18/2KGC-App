import { Pressable, ScrollView, View } from 'react-native';
import { useRouter } from 'expo-router';

import { webSlop } from '@/components/a11y';
import { Avatar } from '@/components/avatar';
import { Icon } from '@/components/icon';
import { ListRow } from '@/components/list-row';
import { SectionCard } from '@/components/section-card';
import { Text } from '@/components/text';
import { HAIRLINE, HIT_TARGET, Layout, Radius, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import type { Suggestion } from '@/lib/data/suggestions';
import { useAuth } from '@/lib/auth/auth-provider';
import { useAppAccess } from '@/lib/data/app-access';
import { canMessagePerson, directMessageRoute } from '@/lib/data/dm-core';
import { useBlocked } from '@/lib/data/safety';

/** Width of one carousel card: about two and a half on a phone, so the row reads as scrollable. */
const CARD_WIDTH = 156;
const CARD_AVATAR = 56;
/** Drawn height of the See all link; `hitSlop` takes it to 44. */
const LINK_HEIGHT = 28;
const LINK_SLOP = {
  top: (HIT_TARGET - LINK_HEIGHT) / 2,
  bottom: (HIT_TARGET - LINK_HEIGHT) / 2,
  left: Spacing.sm,
  right: Spacing.sm,
};

function affiliation(s: Suggestion): string {
  return [s.person.title, s.person.company].filter(Boolean).join(', ');
}

function useOpenPerson() {
  const router = useRouter();
  return (uid: string) => router.push({ pathname: '/people/[uid]', params: { uid } });
}

/**
 * The quick Message action on a suggestion (T509): the real thread for a real
 * person, an on-phone conversation for a sample one. Undefined when this
 * person cannot be messaged.
 */
function useMessagePerson() {
  const router = useRouter();
  const { user } = useAuth();
  const { messagingEnabled } = useAppAccess();
  const { blocked } = useBlocked();
  return (uid: string): (() => void) | undefined => {
    if (!user || !canMessagePerson({ me: user.uid, other: uid, messagingEnabled, blocked: blocked.has(uid) })) {
      return undefined;
    }
    return () => {
      const route = directMessageRoute(user.uid, uid);
      router.push({ pathname: route.pathname, params: route.params });
    };
  };
}

/** Size of the round message button on a card or row. */
const MESSAGE_DOT = 32;

function MessageDot({ name, onPress }: { name: string; onPress: () => void }) {
  const colors = useTheme();
  const slop = (HIT_TARGET - MESSAGE_DOT) / 2;
  return (
    <Pressable
      onPress={onPress}
      hitSlop={slop}
      accessibilityRole="button"
      accessibilityLabel={`Message ${name}`}
      testID="suggested-message"
      style={({ pressed }) => ({
        width: MESSAGE_DOT,
        height: MESSAGE_DOT,
        borderRadius: MESSAGE_DOT / 2,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: pressed ? colors.surfacePressed : colors.accentSoft,
        ...webSlop({}, { top: slop, bottom: slop, left: slop, right: slop }),
      })}>
      <Icon name="bubble.left" size={16} color={colors.tint} />
    </Pressable>
  );
}

/**
 * Home's "People you might want to meet": a horizontal row of cards, each a
 * person, their role and the one line saying why. See all opens the full list.
 *
 * Draws nothing at all when there is nobody to suggest, rather than a heading
 * over an empty row.
 */
export function SuggestedCarousel({
  suggestions,
  onSeeAll,
}: {
  suggestions: Suggestion[] | null;
  onSeeAll: () => void;
}) {
  const colors = useTheme();
  const open = useOpenPerson();
  const message = useMessagePerson();
  if (!suggestions?.length) return null;

  return (
    <View>
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'baseline',
          gap: Spacing.sm,
          paddingHorizontal: Layout.titleGutter,
          paddingTop: Layout.sectionTop,
          paddingBottom: 12,
        }}>
        <Text variant="title2" accessibilityRole="header" style={{ flex: 1 }}>
          People you might want to meet
        </Text>
        <Pressable
          onPress={onSeeAll}
          accessibilityRole="link"
          accessibilityLabel="See all suggested people"
          hitSlop={LINK_SLOP}
          style={({ pressed }) => ({
            minHeight: LINK_HEIGHT,
            justifyContent: 'center',
            opacity: pressed ? 0.4 : 1,
            ...webSlop({}, LINK_SLOP),
          })}>
          <Text variant="callout" tone="tint" style={{ fontWeight: '500' }}>
            See all
          </Text>
        </Pressable>
      </View>
      <ScrollView keyboardShouldPersistTaps="handled"
        horizontal
        // iOS scrolls to the top on a status bar tap only when exactly one
        // scroll view on screen asks for it, and this one sits inside Home's.
        scrollsToTop={false}
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ paddingHorizontal: Layout.cardGutter, gap: Layout.cardGap }}>
        {suggestions.map((s) => (
          <Pressable
            key={s.person.uid}
            onPress={() => open(s.person.uid)}
            accessibilityRole="button"
            accessibilityLabel={`${s.person.name}. ${affiliation(s)}. ${s.reason}`}
            style={({ pressed }) => ({
              width: CARD_WIDTH,
              borderRadius: Radius.lg,
              borderWidth: HAIRLINE,
              borderColor: colors.hairline,
              backgroundColor: pressed ? colors.surfacePressed : colors.surface,
              padding: 14,
              gap: 4,
            })}>
            <View
              style={{
                marginBottom: 6,
                flexDirection: 'row',
                alignItems: 'flex-start',
                justifyContent: 'space-between',
              }}>
              <Avatar
                name={s.person.name}
                photoURL={s.person.photoURL}
                company={s.person.company}
                size={CARD_AVATAR}
                seed={s.person.uid}
                interests={s.person.interests}
              />
              {(() => {
                const send = message(s.person.uid);
                return send ? <MessageDot name={s.person.name} onPress={send} /> : null;
              })()}
            </View>
            <Text variant="heading" numberOfLines={2}>
              {s.person.name}
            </Text>
            {affiliation(s) ? (
              <Text variant="subhead" tone="secondary" numberOfLines={2}>
                {affiliation(s)}
              </Text>
            ) : null}
            <Text variant="caption" tone="tint" numberOfLines={3} style={{ marginTop: 4 }}>
              {s.reason}
            </Text>
          </Pressable>
        ))}
      </ScrollView>
    </View>
  );
}

/**
 * Suggestions as rows of a grouped card: the People tab's "Suggested for you"
 * (three rows and See all) and the full list.
 */
export function SuggestedRows({ suggestions }: { suggestions: Suggestion[] }) {
  const open = useOpenPerson();
  const message = useMessagePerson();
  return (
    <>
      {suggestions.map((s, i) => {
        const send = message(s.person.uid);
        return (
        <ListRow
          key={s.person.uid}
          leading={
            <Avatar
              name={s.person.name}
              photoURL={s.person.photoURL}
              company={s.person.company}
              seed={s.person.uid}
              interests={s.person.interests}
            />
          }
          title={s.person.name}
          subtitle={affiliation(s) || undefined}
          meta={s.reason}
          trailing={send ? <MessageDot name={s.person.name} onPress={send} /> : undefined}
          chevron
          first={i === 0}
          last={i === suggestions.length - 1}
          onPress={() => open(s.person.uid)}
          accessibilityLabel={`${s.person.name}. ${affiliation(s)}. ${s.reason}`}
        />
        );
      })}
    </>
  );
}

/** The People tab's section: up to three rows under a heading with See all. */
export function SuggestedSection({
  suggestions,
  onSeeAll,
}: {
  suggestions: Suggestion[] | null;
  onSeeAll: () => void;
}) {
  if (!suggestions?.length) return null;
  return (
    <SectionCard
      title="Suggested for you"
      actionLabel="See all"
      onActionPress={onSeeAll}
      inset={false}
      style={{ paddingBottom: Spacing.sm }}>
      <SuggestedRows suggestions={suggestions.slice(0, 3)} />
    </SectionCard>
  );
}

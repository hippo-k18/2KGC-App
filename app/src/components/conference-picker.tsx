import { useState } from 'react';
import { Image, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { DECORATIVE } from '@/components/a11y';
import { Icon } from '@/components/icon';
import { Text } from '@/components/text';
import { Brand, Colors } from '@/constants/theme';
import { useScheme } from '@/hooks/use-theme';
import type { ConferenceId } from '@/lib/conference/conference-core';
import type { MyProfile } from '@/lib/conference/my-profile-core';
import { MyProfileAvatar } from '@/components/my-profile-screen';
import { DEMO_CONFERENCE_NAME, EVENT_BASICS_FALLBACK, LIVE_CONFERENCE_NAME } from '@kgc/shared';

/**
 * The first screen (T522): which conference to open. Two wide cards, stacked,
 * each with artwork on the left, a name and one line under it, and a chevron.
 *
 * Rendered above every provider, before any Firebase app exists, so it takes
 * its colours from the plain theme rather than the event's branding.
 */

const CARD_RATIO = 2.2;

/** "May 3 to 7, 2027", from the constants: the picker runs before any settings load. */
function liveDates(): string {
  const [y, m, d1] = EVENT_BASICS_FALLBACK.startDate.split('-').map(Number);
  const [, m2, d2] = EVENT_BASICS_FALLBACK.endDate.split('-').map(Number);
  const month = (n: number) =>
    [
      'January',
      'February',
      'March',
      'April',
      'May',
      'June',
      'July',
      'August',
      'September',
      'October',
      'November',
      'December',
    ][n - 1];
  return m === m2 ? `${month(m)} ${d1} to ${d2}, ${y}` : `${month(m)} ${d1} to ${month(m2)} ${d2}, ${y}`;
}

const CARDS: Record<ConferenceId, { title: string; subtitle: string; label: string }> = {
  'kgc-2027': {
    title: LIVE_CONFERENCE_NAME,
    subtitle: `${liveDates()} · ${EVENT_BASICS_FALLBACK.venue.split(',')[0]}`,
    label: `${LIVE_CONFERENCE_NAME}, ${liveDates()}`,
  },
  demo: {
    title: DEMO_CONFERENCE_NAME,
    subtitle: 'Try every feature',
    label: `${DEMO_CONFERENCE_NAME}, a demo event where you can try every feature`,
  },
};

export function ConferencePicker({
  cards,
  onPick,
  my,
  onOpenProfile,
}: {
  cards: ConferenceId[];
  onPick: (id: ConferenceId) => void;
  my: MyProfile | null | undefined;
  onOpenProfile: () => void;
}) {
  const scheme = useScheme();
  const colors = Colors[scheme];
  const insets = useSafeAreaInsets();
  // Scrolls only when the cards do not fit (T539). Build 8 was always a
  // scroll view, so on a phone where everything fits a swipe moved the page a
  // little and sprang back, and a swipe that began on a card pressed it
  // first: "swiping in the choose a conference up and down should be more
  // responsive". With room to spare it is a still page; on a small phone or
  // with large text it scrolls with normal momentum and bounce.
  const [viewH, setViewH] = useState(0);
  const [contentH, setContentH] = useState(0);
  const scrolls = viewH > 0 && contentH > viewH + 1;

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <ScrollView
        testID="conference-picker"
        onLayout={(e) => setViewH(e.nativeEvent.layout.height)}
        onContentSizeChange={(_w, h) => setContentH(h)}
        scrollEnabled={scrolls}
        alwaysBounceVertical={scrolls}
        showsVerticalScrollIndicator={scrolls}
        decelerationRate="normal"
        style={{ flex: 1, backgroundColor: colors.background }}
        contentContainerStyle={[
          styles.content,
          { paddingTop: insets.top + 48, paddingBottom: insets.bottom + 24 },
        ]}
      >
        <Text variant="largeTitle" accessibilityRole="header">
          Choose a conference
        </Text>
        <Text variant="callout" tone="secondary" style={styles.lead}>
          You can switch later from Me.
        </Text>

        {cards.map((id) => {
          const card = CARDS[id];
          return (
            <Pressable
              key={id}
              testID={`conference-card-${id}`}
              accessibilityRole="button"
              accessibilityLabel={card.label}
              onPress={() => onPick(id)}
              style={({ pressed }) => [
                styles.card,
                {
                  backgroundColor: pressed ? colors.surfacePressed : colors.surface,
                  borderColor: colors.hairline,
                },
              ]}
            >
              <View
                style={[
                  styles.art,
                  id === 'demo'
                    ? { backgroundColor: Brand.blue }
                    : {
                        backgroundColor: '#FFFFFF',
                        borderWidth: StyleSheet.hairlineWidth,
                        borderColor: colors.hairline,
                      },
                ]}
              >
                {id === 'kgc-2027' ? (
                  <Image
                    source={require('@/assets/images/kgc-logo.png')}
                    style={styles.logo}
                    resizeMode="contain"
                    {...DECORATIVE}
                  />
                ) : (
                  <Icon name="bubble.left.and.bubble.right" size={40} color="#FFFFFF" />
                )}
              </View>
              <View style={styles.text}>
                <Text variant="title3">{card.title}</Text>
                <Text variant="subhead" tone="secondary" numberOfLines={2}>
                  {card.subtitle}
                </Text>
                {id === 'demo' ? (
                  <View style={[styles.tag, { backgroundColor: colors.accentSoft }]}>
                    <Text variant="label" tone="tint">
                      Demo
                    </Text>
                  </View>
                ) : null}
              </View>
              <Icon name="chevron.right" size={16} color={colors.chevron} />
            </Pressable>
          );
        })}
      </ScrollView>
      {/* Your profile (T522): My profile on this phone, shared by both conferences. */}
      <View style={[styles.profile, { bottom: insets.bottom + 20 }]}>
        <MyProfileAvatar my={my} onPress={onOpenProfile} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: 20, gap: 16 },
  lead: { marginTop: -8, marginBottom: 8 },
  card: {
    width: '100%',
    aspectRatio: CARD_RATIO,
    borderRadius: 20,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    gap: 16,
    shadowColor: '#0F1B2D',
    shadowOpacity: 0.06,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
    elevation: 2,
  },
  art: {
    width: '34%',
    aspectRatio: 1,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  logo: { width: '78%', height: '78%' },
  text: { flex: 1, gap: 4 },
  profile: { position: 'absolute', right: 20 },
  tag: {
    alignSelf: 'flex-start',
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 2,
    marginTop: 4,
  },
});

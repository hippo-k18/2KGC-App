import { useRef, useState } from 'react';
import { FlatList, StyleSheet, useWindowDimensions, View, type ViewToken } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Button } from '@/components/button';
import { Icon, type IconName } from '@/components/icon';
import { Text } from '@/components/text';
import { useTheme } from '@/hooks/use-theme';

/**
 * The first-run tutorial (T522 addendum 2): four cards, one per main tab,
 * swiped or stepped through, with Skip and Done. Shown once per person on
 * this phone, after the profile and before the conference picker.
 */

interface Card {
  icon: IconName;
  title: string;
  body: string;
}

export const TUTORIAL_CARDS: readonly Card[] = [
  {
    icon: 'house',
    title: 'Home',
    body: 'What is on now and next, and the latest announcements from the organizers.',
  },
  {
    icon: 'calendar',
    title: 'Agenda',
    body: 'Every session by day and track. Save the ones you want and they appear in My schedule.',
  },
  {
    icon: 'person.2',
    title: 'People',
    body: 'Attendees, speakers and sponsors. Open a profile to connect or send a message.',
  },
  {
    icon: 'bubble.left.and.bubble.right',
    title: 'Community',
    body: 'Posts from other attendees. Reply, react or start your own. Your profile and badge are under Me.',
  },
];

export function Tutorial({ onDone }: { onDone: () => void }) {
  const colors = useTheme();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const list = useRef<FlatList<Card>>(null);
  const [index, setIndex] = useState(0);
  const last = index === TUTORIAL_CARDS.length - 1;

  const onViewable = useRef(({ viewableItems }: { viewableItems: ViewToken<Card>[] }) => {
    const first = viewableItems[0];
    if (first?.index != null) setIndex(first.index);
  }).current;

  function next() {
    if (last) return onDone();
    list.current?.scrollToIndex({ index: index + 1, animated: true });
    setIndex(index + 1);
  }

  return (
    <View testID="tutorial" style={{ flex: 1, backgroundColor: colors.background }}>
      <View style={[styles.top, { paddingTop: insets.top + 8 }]}>
        {last ? (
          <View style={styles.skipSpace} />
        ) : (
          <Button testID="tutorial-skip" label="Skip" variant="text" onPress={onDone} />
        )}
      </View>
      <FlatList
        ref={list}
        data={TUTORIAL_CARDS as Card[]}
        keyExtractor={(c) => c.title}
        horizontal
        scrollsToTop={false}
        pagingEnabled
        showsHorizontalScrollIndicator={false}
        onViewableItemsChanged={onViewable}
        viewabilityConfig={{ itemVisiblePercentThreshold: 60 }}
        getItemLayout={(_, i) => ({ length: width, offset: width * i, index: i })}
        renderItem={({ item }) => (
          <View style={[styles.card, { width }]} accessible accessibilityLabel={`${item.title}. ${item.body}`}>
            <View style={[styles.art, { backgroundColor: colors.accentSoft }]}>
              <Icon name={item.icon} size={56} color={colors.accent} />
            </View>
            <Text variant="largeTitle" style={styles.center} accessibilityRole="header">
              {item.title}
            </Text>
            <Text variant="body" tone="secondary" style={styles.center}>
              {item.body}
            </Text>
          </View>
        )}
      />
      <View style={[styles.bottom, { paddingBottom: insets.bottom + 24 }]}>
        <View style={styles.dots} accessibilityLabel={`Card ${index + 1} of ${TUTORIAL_CARDS.length}`}>
          {TUTORIAL_CARDS.map((c, i) => (
            <View
              key={c.title}
              style={[styles.dot, { backgroundColor: i === index ? colors.accent : colors.hairline }]}
            />
          ))}
        </View>
        <Button testID={last ? 'tutorial-done' : 'tutorial-next'} label={last ? 'Done' : 'Next'} onPress={next} large />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  top: { flexDirection: 'row', justifyContent: 'flex-end', paddingHorizontal: 12 },
  skipSpace: { height: 44 },
  card: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 32, gap: 16 },
  art: { width: 120, height: 120, borderRadius: 32, alignItems: 'center', justifyContent: 'center', marginBottom: 8 },
  center: { textAlign: 'center' },
  bottom: { paddingHorizontal: 24, gap: 20 },
  dots: { flexDirection: 'row', justifyContent: 'center', gap: 8 },
  dot: { width: 8, height: 8, borderRadius: 4 },
});

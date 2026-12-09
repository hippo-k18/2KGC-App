import { View } from 'react-native';

import { EmptyState } from '@/components/empty-state';
import { PushedHeader } from '@/components/pushed-header';
import { Screen } from '@/components/screen';
import { SkeletonBlock, SkeletonScreen } from '@/components/skeleton';
import { SuggestedRows } from '@/components/suggested-people';
import { Text } from '@/components/text';
import { Layout, Radius } from '@/constants/theme';
import { useSuggestions } from '@/lib/data/suggestions';

/** How many suggestions the full list shows. Past this the reasons get thin. */
const FULL_LIST = 30;

/**
 * Every suggestion, with its reason, as one grouped card. Pushed from Home's
 * carousel and from the People tab's "Suggested for you".
 */
export default function SuggestedPeopleScreen() {
  const { suggestions } = useSuggestions(FULL_LIST);
  const header = <PushedHeader backTitle="People" backHref="/people" />;

  return (
    <>
      {header}
      <Screen padded={false} contentStyle={{ paddingHorizontal: Layout.cardGutter, paddingBottom: 48 }}>
        <Text
          variant="title"
          accessibilityRole="header"
          style={{ paddingHorizontal: Layout.titleGutter - Layout.cardGutter }}>
          People you might want to meet
        </Text>
        {suggestions === null ? (
          <SkeletonScreen label="suggestions" slowNotice="Still loading. Check your connection.">
            <SkeletonBlock height={64} radius={Radius.lg} />
            <SkeletonBlock height={64} radius={Radius.lg} />
            <SkeletonBlock height={64} radius={Radius.lg} />
          </SkeletonScreen>
        ) : suggestions.length ? (
          <View>
            <SuggestedRows suggestions={suggestions} />
          </View>
        ) : (
          <EmptyState
            icon="person.2"
            title="No suggestions yet"
            message="No other attendees in the directory yet."
          />
        )}
      </Screen>
    </>
  );
}

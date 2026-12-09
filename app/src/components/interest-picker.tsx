import { View } from 'react-native';

import {
  INDUSTRY_INTERESTS,
  INTEREST_GROUP_LABELS,
  MAX_INTERESTS,
  TOPIC_INTERESTS,
} from '@kgc/shared';

import { FilterChip } from '@/components/filter-chip';
import { Text } from '@/components/text';
import { Spacing } from '@/constants/theme';

const GROUPS = [
  { title: INTEREST_GROUP_LABELS.industry, labels: INDUSTRY_INTERESTS },
  { title: INTEREST_GROUP_LABELS.topic, labels: TOPIC_INTERESTS },
] as const;

/**
 * The interest chips on Edit profile and the welcome sheet (T498): the
 * industry you work in, then the topics you care about. A fixed list rather
 * than the event's tracks, so attendees see words they would use themselves
 * and the People filter has one spelling of each.
 */
export function InterestPicker({
  value,
  onChange,
  testID,
}: {
  value: string[];
  onChange: (next: string[]) => void;
  testID?: string;
}) {
  const toggle = (label: string) =>
    onChange(
      value.includes(label)
        ? value.filter((i) => i !== label)
        : value.length >= MAX_INTERESTS
          ? value
          : [...value, label],
    );

  return (
    <View style={{ gap: Spacing.md }} testID={testID}>
      {GROUPS.map((g) => (
        <View key={g.title} style={{ gap: Spacing.sm }}>
          <Text variant="caption" tone="tertiary" accessibilityRole="header">
            {g.title}
          </Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.sm }}>
            {g.labels.map((label) => (
              <FilterChip
                key={label}
                label={label}
                selected={value.includes(label)}
                onPress={() => toggle(label)}
              />
            ))}
          </View>
        </View>
      ))}
    </View>
  );
}

import { View } from 'react-native';

import { LEAD_RATING_LABELS, type LeadRating } from '@kgc/shared';

import { Text } from '@/components/text';
import { Radius, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

/** Hot, warm or cold on a lead row (T563). Outlined, so it reads in both appearances. */
export function RatingPill({ rating }: { rating: LeadRating }) {
  const colors = useTheme();
  const tone = rating === 'hot' ? colors.danger : rating === 'warm' ? colors.warning : colors.textSecondary;
  return (
    <View
      style={{
        paddingHorizontal: Spacing.sm,
        paddingVertical: 2,
        borderRadius: Radius.pill,
        borderWidth: 1,
        borderColor: tone,
      }}>
      <Text variant="label" style={{ color: tone }}>
        {LEAD_RATING_LABELS[rating]}
      </Text>
    </View>
  );
}

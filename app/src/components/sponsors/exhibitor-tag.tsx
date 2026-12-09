import { View } from 'react-native';

import { Text } from '@/components/text';
import { Radius } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

/**
 * "Exhibitor", as a small pill beside a sponsor's tier (T523). Sponsors and
 * exhibitors are one list now; this is what tells somebody walking the hall
 * that the company has a stand to visit.
 *
 * Teal, the colour the app keeps for category labels, so it does not read as
 * a second tier.
 */
export function ExhibitorTag() {
  const colors = useTheme();
  return (
    <View
      style={{
        alignSelf: 'flex-start',
        paddingHorizontal: 8,
        paddingVertical: 2,
        borderRadius: Radius.pill,
        backgroundColor: colors.tagFill,
      }}>
      <Text variant="caption" tone="teal" numberOfLines={1} style={{ fontWeight: '600' }}>
        Exhibitor
      </Text>
    </View>
  );
}

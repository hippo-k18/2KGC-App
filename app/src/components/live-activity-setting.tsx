import { Switch, View } from 'react-native';

import { ListRow, SectionHeader } from '@/components/list-row';
import { Layout } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { LIVE_ACTIVITY_MODULE } from '@/lib/live-activity/native';
import { setLiveActivityEnabled, useLiveActivityEnabled } from '@/lib/live-activity/settings';

/**
 * Me › Settings › "Live updates on Lock Screen" (T528). Only in an iOS build
 * that has the Live Activity, so Android, web and Expo Go never show a switch
 * that does nothing.
 */
export function LiveActivitySetting() {
  const colors = useTheme();
  const enabled = useLiveActivityEnabled();
  if (!LIVE_ACTIVITY_MODULE) return null;
  return (
    <>
      <SectionHeader>Settings</SectionHeader>
      <View style={{ paddingHorizontal: Layout.cardGutter }}>
        <ListRow
          title="Live updates on Lock Screen"
          subtitle="Your current and next session on event days"
          first
          last
          trailing={
            <Switch
              value={enabled}
              onValueChange={setLiveActivityEnabled}
              accessibilityLabel="Live updates on Lock Screen"
              trackColor={{ true: colors.accent, false: colors.fill }}
              ios_backgroundColor={colors.fill}
            />
          }
        />
      </View>
    </>
  );
}

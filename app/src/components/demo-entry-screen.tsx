import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';

import { Button } from '@/components/button';
import { Text } from '@/components/text';
import { useTheme } from '@/hooks/use-theme';
import { useConference } from '@/lib/conference/conference-gate';
import { enterDemoWithKgcAccount } from '@/lib/conference/demo-entry';

/**
 * Shown in the Demo Conference while it has no session yet (T522 addendum 2):
 * the KGC account signs in here, with no second code. On failure it says why
 * and offers a retry or the way back to the picker; it never falls through to
 * a sign-in form.
 */
export function DemoEntryScreen() {
  const colors = useTheme();
  const { switchConference } = useConference();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(true);

  const run = useCallback(() => {
    setBusy(true);
    setError(null);
    void enterDemoWithKgcAccount()
      .then((r) => {
        if (!r.ok) setError(r.message);
      })
      .catch(() => setError('Could not open the Demo Conference. Try again.'))
      .finally(() => setBusy(false));
  }, []);

  useEffect(run, [run]);

  return (
    <View testID="demo-entry" style={[styles.root, { backgroundColor: colors.background }]}>
      {busy || !error ? (
        <>
          <ActivityIndicator color={colors.accent} />
          <Text variant="callout" tone="secondary" style={styles.center}>
            Opening the Demo Conference
          </Text>
        </>
      ) : (
        <>
          <Text variant="title3" style={styles.center}>
            The Demo Conference did not open
          </Text>
          <Text testID="demo-entry-error" variant="callout" tone="secondary" style={styles.center}>
            {error}
          </Text>
          <Button testID="demo-entry-retry" label="Try again" onPress={run} />
          <Button label="Back to conferences" variant="text" onPress={switchConference} />
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, alignItems: 'stretch', justifyContent: 'center', paddingHorizontal: 32, gap: 16 },
  center: { textAlign: 'center' },
});

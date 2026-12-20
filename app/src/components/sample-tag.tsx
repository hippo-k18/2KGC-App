import { Text } from '@/components/text';

/**
 * The small "Sample" beside a title, for something bundled with the app rather
 * than published by the organizers. The same look wherever it appears; tab
 * roots use `SAMPLE_NOTE` under their title instead.
 */
export function SampleTag({ label = 'Sample', testID }: { label?: string; testID?: string }) {
  return (
    <Text variant="label" tone="tertiary" testID={testID}>
      {label}
    </Text>
  );
}

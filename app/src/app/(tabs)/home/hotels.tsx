import { Linking, Platform, View, type TextStyle } from 'react-native';

import { TIME_ZONE, bookByText, dayKey } from '@kgc/shared';

import { Button } from '@/components/button';
import { DataError } from '@/components/data-error';
import { EmptyState } from '@/components/empty-state';
import { PushedHeader } from '@/components/pushed-header';
import { Screen } from '@/components/screen';
import { SkeletonBlock, SkeletonScreen } from '@/components/skeleton';
import { Text } from '@/components/text';
import { HAIRLINE, Layout, Radius, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { linkHost } from '@/lib/data/documents';
import { useHotels, type Hotel } from '@/lib/data/hotels';

/**
 * Hotel booking links, the same list as the website's `/hotels` (T610).
 *
 * Opened from Home's Explore tiles, which show it only while there is a hotel.
 * The empty state is for a link followed after the last hotel was hidden.
 * A saved list stays on screen when the network fails; the error takes the
 * screen only when there is nothing to show.
 */
/**
 * A pasted link or code with no spaces would run off the side in the web build.
 * iOS and Android already break such a word; the browser needs telling (T614).
 */
const WRAP = (Platform.OS === 'web' ? { overflowWrap: 'anywhere' } : {}) as TextStyle;

export default function HotelsScreen() {
  const { hotels, error, status, retry } = useHotels();

  if (!hotels && error) {
    return (
      <>
        <PushedHeader backTitle="Home" backHref="/home" />
        <Screen grouped>
          <DataError error={error} subject="the hotels" onRetry={retry} />
        </Screen>
      </>
    );
  }

  if (!hotels || status === 'loading') {
    return (
      <>
        <PushedHeader backTitle="Home" backHref="/home" />
        <Screen grouped>
          <SkeletonScreen label="the hotels" slowNotice="Still loading. Check your connection.">
            <SkeletonBlock width="40%" height={26} />
            <SkeletonBlock height={140} radius={Radius.lg} />
            <SkeletonBlock height={140} radius={Radius.lg} />
          </SkeletonScreen>
        </Screen>
      </>
    );
  }

  if (hotels.length === 0) {
    return (
      <>
        <PushedHeader backTitle="Home" backHref="/home" />
        <Screen grouped contentStyle={{ flexGrow: 1 }}>
          <EmptyState icon="bed.double" title="No hotels listed yet" />
        </Screen>
      </>
    );
  }

  const today = dayKey(Date.now(), TIME_ZONE);
  return (
    <>
      <PushedHeader backTitle="Home" backHref="/home" />
      <Screen padded={false} contentStyle={{ gap: 0, paddingBottom: Spacing.xxl }}>
        <View style={{ paddingHorizontal: Layout.titleGutter, paddingTop: 6 }}>
          <Text variant="title" accessibilityRole="header">
            Hotels
          </Text>
        </View>
        <View style={{ paddingHorizontal: Layout.cardGutter, paddingTop: 18, gap: 12 }}>
          {hotels.map((h) => (
            <HotelCard key={h.id} hotel={h} today={today} />
          ))}
        </View>
      </Screen>
    </>
  );
}

function HotelCard({ hotel: h, today }: { hotel: Hotel; today: string }) {
  const colors = useTheme();
  const lines = [h.address, h.rate, bookByText(h.bookBy, today), h.note].filter(Boolean) as string[];
  return (
    <View
      style={{
        backgroundColor: colors.surface,
        borderColor: colors.hairline,
        borderWidth: HAIRLINE,
        borderRadius: Radius.lg,
        padding: 14,
        gap: 4,
      }}>
      <Text variant="heading" accessibilityRole="header" style={WRAP}>
        {h.name}
      </Text>
      {lines.map((line, i) => (
        <Text key={i} variant="subhead" tone="secondary" selectable={line === h.address} style={WRAP}>
          {line}
        </Text>
      ))}
      <Button
        label="Book"
        accessibilityLabel={`Book at ${h.name}`}
        accessibilityHint={`Opens ${linkHost(h.url)} in your browser`}
        style={{ marginTop: 10 }}
        onPress={() => {
          Linking.openURL(h.url).catch((e: unknown) => console.warn('[hotels] could not open', h.url, e));
        }}
      />
      <Text variant="caption" tone="tertiary" style={[WRAP, { textAlign: 'center', marginTop: 2 }]}>
        {linkHost(h.url)}
      </Text>
    </View>
  );
}

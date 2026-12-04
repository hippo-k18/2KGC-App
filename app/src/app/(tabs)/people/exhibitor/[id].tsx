import { Linking, Pressable, View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';

import { DataError } from '@/components/data-error';
import { EmptyState } from '@/components/empty-state';
import { PushedHeader } from '@/components/pushed-header';
import { Screen } from '@/components/screen';
import { SkeletonBlock, SkeletonScreen } from '@/components/skeleton';
import { SponsorLogo } from '@/components/sponsor-logo';
import { BoothSection, boothLine } from '@/components/sponsors/booth-section';
import { Text } from '@/components/text';
import { BUTTON_HEIGHT, Layout, Radius, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useExhibitor } from '@/lib/data/exhibitors';

const LOGO = 88;

/**
 * An exhibitor's card, built from the same pieces as the sponsor one.
 *
 * ## What is deliberately not here, and why it cannot be
 *
 * **A contact.** `ExhibitorDoc` carries `contactName` and `contactEmail` and
 * this screen cannot show them, because it is not reading that document —
 * `exhibitorListings/{id}` is a projection that never had them. That is the
 * point rather than a limitation: a readable exhibitor list carrying named
 * individuals' addresses is a harvestable one, and Firestore rules filter
 * documents rather than fields, so there was no third option.
 *
 * **The floor plan's booking record.** `booths/{number}` is not readable by
 * any client and does not need to be, since it holds an order id, a ticket type
 * and a `held`-but-unpaid state alongside the geometry. The stand is placed on
 * the venue map from the booth number on the listing (`BoothSection`).
 *
 * **"Request information" / lead capture.** `sponsors/{id}/leads` has a rule and
 * an exhibitor equivalent has neither a rule nor a way for the exhibitor to read
 * what it collected. A button that silently wrote nothing would be worse than
 * its absence — the same call `sponsor/[id].tsx` makes.
 */
export default function ExhibitorScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const colors = useTheme();
  const { exhibitor, error, status, retry } = useExhibitor(id);

  // Fixture ids resolve from the bundle inside `useExhibitor`, with no read.
  const header = <PushedHeader backTitle="Back" backHref="/people" />;
  const missing = status === 'ready' && !exhibitor;

  if (error) {
    return (
      <>
        {header}
        <Screen grouped>
          <DataError error={error} subject="this exhibitor" onRetry={retry} />
        </Screen>
      </>
    );
  }

  if (missing) {
    return (
      <>
        {header}
        <Screen grouped>
          <EmptyState
            icon="storefront"
            title="Exhibitor not found"
            message="This exhibitor is no longer in the hall."
          />
        </Screen>
      </>
    );
  }

  if (!exhibitor) {
    return (
      <>
        {header}
        <Screen grouped>
          <SkeletonScreen
            label="this exhibitor"
            slowNotice="Still loading. Check your connection.">
            <View style={{ alignItems: 'center', gap: Spacing.sm, paddingTop: Spacing.sm }}>
              <SkeletonBlock width={LOGO} height={LOGO} radius={Radius.sm} />
              <SkeletonBlock width="45%" height={22} />
              <SkeletonBlock width="30%" height={16} />
            </View>
            <SkeletonBlock height={BUTTON_HEIGHT} radius={Radius.button} />
            <SkeletonBlock height={70} radius={Radius.md} />
          </SkeletonScreen>
        </Screen>
      </>
    );
  }

  return (
    <>
      {header}
      <Screen padded={false} contentStyle={{ gap: 0, paddingBottom: Spacing.xxl }}>
        <View style={{ alignItems: 'center', gap: 6, paddingHorizontal: 24, paddingTop: 8 }}>
          <View style={{ marginBottom: 8 }}>
            <SponsorLogo name={exhibitor.name} logoURL={exhibitor.logoURL} id={exhibitor.id} size={LOGO} />
          </View>
          <Text variant="title" accessibilityRole="header" style={{ textAlign: 'center' }}>
            {exhibitor.name}
          </Text>
          {exhibitor.boothNumber ? (
            <Text variant="callout" tone="secondary" style={{ textAlign: 'center' }}>
              {boothLine(exhibitor.boothNumber)}
            </Text>
          ) : null}
        </View>

        {exhibitor.website ? (
          <View style={{ paddingHorizontal: Layout.cardGutter, paddingTop: 20 }}>
            <Pressable
              onPress={() => Linking.openURL(exhibitor.website!)}
              accessibilityRole="link"
              accessibilityLabel={`Open ${exhibitor.name}'s website`}
              style={({ pressed }) => ({
                backgroundColor: colors.accent,
                opacity: pressed ? 0.85 : 1,
                borderRadius: Radius.button,
                minHeight: BUTTON_HEIGHT,
                paddingHorizontal: 16,
                paddingVertical: 8,
                alignItems: 'center',
                justifyContent: 'center',
              })}>
              <Text variant="heading" tone="onAccent" style={{ textAlign: 'center' }}>
                Visit website
              </Text>
            </Pressable>
          </View>
        ) : null}

        {exhibitor.description ? (
          <View style={{ gap: 8, paddingHorizontal: Layout.titleGutter, paddingTop: 24 }}>
            <Text variant="title3" accessibilityRole="header">
              About
            </Text>
            <Text variant="paragraph" tone="body">
              {exhibitor.description}
            </Text>
          </View>
        ) : null}

        <BoothSection id={exhibitor.id} name={exhibitor.name} booth={exhibitor.boothNumber} />
      </Screen>
    </>
  );
}

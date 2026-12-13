import { useEffect } from 'react';
import { Linking, Pressable, View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { doc } from 'firebase/firestore';

import { COLLECTIONS, mergeSponsorList, tierName, type SponsorDoc, type WithId } from '@kgc/shared';

import { SponsorLogo } from '@/components/sponsor-logo';
import { BoothSection, boothLine } from '@/components/sponsors/booth-section';
import { ExhibitorTag } from '@/components/sponsors/exhibitor-tag';
import { ListRow } from '@/components/list-row';
import { DataError } from '@/components/data-error';
import { EmptyState } from '@/components/empty-state';
import { PushedHeader } from '@/components/pushed-header';
import { Screen } from '@/components/screen';
import { SkeletonBlock, SkeletonScreen } from '@/components/skeleton';
import { Text } from '@/components/text';
import { BUTTON_HEIGHT, Layout, Radius, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useEventSettings } from '@/lib/data/event-settings';
import { isFixtureId } from '@/data/demo/ids';
import { fixtureSponsor } from '@/lib/data/directory';
import { useExhibitor } from '@/lib/data/exhibitors';
import { useDocument } from '@/lib/data/use-document';
import { getDb } from '@/lib/firebase/client';
import { logSponsorEvent } from '@/lib/sponsor/sponsor-events';

type Entry = WithId<SponsorDoc>;

/** "linkedin.com", for the grey line under a link's label. */
function linkHost(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

const LOGO = 88;

/**
 * A sponsor's card.
 *
 * The People tab's Sponsors segment passed no `onPress` at all, so all fifteen
 * rows were inert — and each of those documents carries a description, a booth
 * location and a website that nothing in the app could reach. Sponsors are the
 * people paying for the conference; a tier badge in a list they cannot be opened
 * from is not what they bought.
 *
 * ## What is deliberately not here
 *
 * **"Request information" / lead capture.** `sponsors/{id}/leads` is modelled
 * and it is the feature sponsors actually want, but a write to it needs a rule
 * that does not exist yet and a way for the sponsor to read their own leads,
 * which is console work. A button that silently wrote nothing would be worse
 * than its absence.
 *
 * **Offers and downloads.** Both are on `SponsorDoc` and both are empty in every
 * seeded document, so they render only when there is something to render rather
 * than as two permanently empty headings. Opening the page and opening a
 * document are counted for the sponsor's report (T566).
 */
export default function SponsorScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const colors = useTheme();
  const { tiers } = useEventSettings();

  // A sample sponsor comes from the bundle and never opens a listener: its id
  // does not exist in Firestore, and asking would only produce "not found".
  const fixture = isFixtureId(id);
  const live = useDocument<Entry>(
    () => (id && !fixture ? doc(getDb(), COLLECTIONS.sponsors, id) : null),
    [id, fixture],
    (docId, d) => ({ id: docId, ...d }) as Entry,
  );
  const sponsor = fixture ? fixtureSponsor(id) : live.data;
  const status = fixture ? 'ready' : live.status;
  const error = fixture ? null : live.error;
  const retry = live.retry;
  // A listing under the same id is this sponsor's booth (T523): it can carry
  // the booth number and makes the sponsor an exhibitor. One document read,
  // not the whole hall; a missing listing is the usual answer.
  const { exhibitor: listing } = useExhibitor(id);
  // The shared reader decides "listed" and "Exhibitor", the same as the list
  // this was opened from. A hidden or archived sponsor reached by an old link
  // reads as no longer listed.
  const entry = sponsor ? (mergeSponsorList([sponsor], listing ? [listing] : [])[0] ?? null) : null;

  // A profile view for the sponsor's report (T566): once per opening, real sponsors only.
  const listedId = !fixture && entry ? entry.id : null;
  useEffect(() => {
    if (listedId) logSponsorEvent({ sponsorId: listedId, placement: 'profile', kind: 'profile' });
  }, [listedId]);

  const missing = status === 'ready' && (!sponsor || !entry);
  const header = <PushedHeader backTitle="Back" backHref="/people" />;

  if (error) {
    return (
      <>
        {header}
        <Screen grouped>
          <DataError error={error} subject="this sponsor" onRetry={retry} />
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
            title="Sponsor not found"
            message="This sponsor is no longer listed."
          />
        </Screen>
      </>
    );
  }
  if (!sponsor || !entry) {
    return (
      <>
        {header}
        <Screen grouped>
          <SkeletonScreen
            label="this sponsor"
            slowNotice="Still loading. Check your connection.">
            <View style={{ alignItems: 'center', gap: Spacing.sm, paddingTop: Spacing.sm }}>
              <SkeletonBlock width={LOGO} height={LOGO} radius={Radius.sm} />
              <SkeletonBlock width="45%" height={22} />
              <SkeletonBlock width="35%" height={16} />
            </View>
            <SkeletonBlock height={BUTTON_HEIGHT} radius={Radius.button} />
            <SkeletonBlock height={70} radius={Radius.md} />
          </SkeletonScreen>
        </Screen>
      </>
    );
  }

  const tier = tierName(tiers, sponsor.tier);

  return (
    <>
      {header}
      <Screen padded={false} contentStyle={{ gap: 0, paddingBottom: Spacing.xxl }}>
        <View style={{ alignItems: 'center', gap: 6, paddingHorizontal: 24, paddingTop: 8 }}>
          <View style={{ marginBottom: 8 }}>
            <SponsorLogo name={sponsor.name} logoURL={sponsor.logoURL} id={sponsor.id} size={LOGO} />
          </View>
          <Text variant="title" accessibilityRole="header" style={{ textAlign: 'center' }}>
            {sponsor.name}
          </Text>
          <View
            style={{
              marginTop: 2,
              paddingHorizontal: 10,
              paddingVertical: 3,
              borderRadius: Radius.pill,
              backgroundColor: colors.accentSoft,
            }}>
            <Text variant="label" tone="tint">
              {tier} sponsor
            </Text>
          </View>
          {entry.exhibitor ? <ExhibitorTag /> : null}
          {entry.booth ? (
            <Text variant="callout" tone="secondary" style={{ textAlign: 'center' }}>
              {boothLine(entry.booth)}
            </Text>
          ) : null}
        </View>

        {sponsor.website ? (
          <View style={{ paddingHorizontal: Layout.cardGutter, paddingTop: 20 }}>
            <Pressable
              onPress={() => Linking.openURL(sponsor.website!)}
              accessibilityRole="link"
              accessibilityLabel={`Open ${sponsor.name}'s website`}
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

        {sponsor.description ? (
          <View style={{ gap: 8, paddingHorizontal: Layout.titleGutter, paddingTop: 24 }}>
            <Text variant="title3" accessibilityRole="header">
              About
            </Text>
            <Text variant="paragraph" tone="body">
              {sponsor.description}
            </Text>
          </View>
        ) : null}

        {sponsor.links?.length ? (
          <View style={{ gap: 8, paddingHorizontal: Layout.cardGutter, paddingTop: 24 }}>
            <Text
              variant="title3"
              accessibilityRole="header"
              style={{ paddingHorizontal: Layout.titleGutter - Layout.cardGutter }}>
              Links
            </Text>
            <View>
              {sponsor.links.map((l, i, arr) => (
                <ListRow
                  key={`${l.url}-${i}`}
                  title={l.label}
                  meta={linkHost(l.url)}
                  chevron
                  first={i === 0}
                  last={i === arr.length - 1}
                  accessibilityLabel={`Open ${l.label}`}
                  onPress={() => void Linking.openURL(l.url).catch(() => undefined)}
                />
              ))}
            </View>
          </View>
        ) : null}

        {sponsor.downloads?.length ? (
          <View style={{ gap: 8, paddingHorizontal: Layout.cardGutter, paddingTop: 24 }}>
            <Text
              variant="title3"
              accessibilityRole="header"
              style={{ paddingHorizontal: Layout.titleGutter - Layout.cardGutter }}>
              Documents
            </Text>
            <View>
              {sponsor.downloads.map((d, i, arr) => (
                <ListRow
                  key={`${d.url}-${i}`}
                  title={d.label}
                  meta={linkHost(d.url)}
                  chevron
                  first={i === 0}
                  last={i === arr.length - 1}
                  accessibilityLabel={`Open ${d.label}`}
                  onPress={() => {
                    // Counted for the sponsor's report (T566) before it opens.
                    if (!fixture) logSponsorEvent({ sponsorId: sponsor.id, placement: 'profile', kind: 'document' });
                    void Linking.openURL(d.url).catch(() => undefined);
                  }}
                />
              ))}
            </View>
          </View>
        ) : null}

        {/* Only a sponsor with a stand has a booth to find and stamp. */}
        {entry.exhibitor ? <BoothSection id={sponsor.id} name={sponsor.name} booth={entry.booth} /> : null}

        {sponsor.offers?.length ? (
          <View style={{ gap: 8, paddingHorizontal: Layout.titleGutter, paddingTop: 24 }}>
            <Text variant="title3" accessibilityRole="header">
              At the booth
            </Text>
            {sponsor.offers.map((o) => (
              <Text key={o} variant="paragraph" tone="body">
                {o}
              </Text>
            ))}
          </View>
        ) : null}
      </Screen>
    </>
  );
}

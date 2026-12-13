import { useMemo, useState } from 'react';
import { ScrollView, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';

import type { SponsorLeadRow } from '@kgc/shared';

import { Button } from '@/components/button';
import { RatingPill } from '@/components/lead-rating-pill';
import { DataError } from '@/components/data-error';
import { EmptyState } from '@/components/empty-state';
import { ListRow, SectionHeader } from '@/components/list-row';
import { PushedHeader } from '@/components/pushed-header';
import { SearchField } from '@/components/search-field';
import { SegmentedControl } from '@/components/segmented-control';
import { Text } from '@/components/text';
import { Layout, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { exportLeads, useRefreshStaffOnMount, useStaffSponsors, useStandLeads } from '@/lib/networking/leads';

/**
 * Lead retrieval (T563): Whova's lead retrieval app for one stand. The list is
 * the whole stand's, shared between every staffer, newest first, with who
 * scanned each one. Export emails a spreadsheet to the staffer.
 */
const FILTERS = ['All', 'Hot', 'Warm', 'Cold'] as const;

export default function LeadsScreen() {
  const colors = useTheme();
  const router = useRouter();
  useRefreshStaffOnMount();
  const stands = useStaffSponsors();
  const params = useLocalSearchParams<{ sponsorId?: string }>();
  const stand = stands.find((s) => s.id === params.sponsorId) ?? stands[0];
  const { data, error, retry, loading } = useStandLeads(stand?.id);
  const [filter, setFilter] = useState(0);
  const [search, setSearch] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);

  const leads = useMemo(() => {
    const all = data ?? [];
    const rating = filter === 0 ? null : (['hot', 'warm', 'cold'] as const)[filter - 1];
    const q = search.trim().toLowerCase();
    return all.filter(
      (l) =>
        (!rating || l.rating === rating) &&
        (!q || [l.name, l.company, l.title, l.email, ...(l.tags ?? [])].some((v) => v?.toLowerCase().includes(q))),
    );
  }, [data, filter, search]);

  if (!stand) {
    return (
      <>
        <PushedHeader title="Lead retrieval" backTitle="Me" backHref="/me" />
        <View style={{ flex: 1, backgroundColor: colors.background, padding: Layout.titleGutter }}>
          <Text tone="secondary">
            You are not on a stand’s staff list. The organizers add booth staff by email on the sponsor’s record.
          </Text>
        </View>
      </>
    );
  }

  async function runExport() {
    setExporting(true);
    const r = await exportLeads(stand!.id);
    setExporting(false);
    setNotice(r.message);
  }

  const total = data?.length ?? 0;

  return (
    <>
      <PushedHeader title="Lead retrieval" backTitle="Me" backHref="/me" />
      <ScrollView
        style={{ flex: 1, backgroundColor: colors.background }}
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingBottom: Spacing.xxl }}>
        <View style={{ paddingHorizontal: Layout.titleGutter, paddingTop: Spacing.sm, gap: 2 }}>
          <Text variant="title" accessibilityRole="header">
            {stand.name}
          </Text>
          <Text tone="secondary">
            {stand.boothLocation ? `Booth ${stand.boothLocation} · ` : ''}
            {total} {total === 1 ? 'lead' : 'leads'}
          </Text>
        </View>

        <View style={{ paddingHorizontal: Layout.cardGutter, paddingTop: Spacing.md, gap: Spacing.sm }}>
          <Button
            label="Scan a badge"
            icon="qrcode.viewfinder"
            large
            testID="leads-scan"
            onPress={() => router.push({ pathname: '/scan', params: { mode: 'lead', sponsorId: stand.id } })}
          />
          {stands.length > 1 ? (
            <SegmentedControl
              options={stands.map((s) => s.name)}
              value={stands.indexOf(stand)}
              label="Stand"
              onChange={(i) => router.setParams({ sponsorId: stands[i].id })}
            />
          ) : null}
        </View>

        {notice ? (
          <Text variant="callout" tone="tint" accessibilityLiveRegion="polite" style={{ paddingHorizontal: Layout.titleGutter, paddingTop: Spacing.md }}>
            {notice}
          </Text>
        ) : null}

        {error ? (
          <View style={{ paddingTop: Spacing.md }}>
            <DataError error={error} subject="your stand’s leads" onRetry={retry} />
          </View>
        ) : null}

        {!loading && !error && total === 0 ? (
          <View style={{ paddingTop: Spacing.xl }}>
            <EmptyState
              icon="qrcode.viewfinder"
              title="No leads yet"
              message="Scan an attendee’s badge. They agree on your screen, then you can rate the lead and add notes."
            />
          </View>
        ) : null}

        {total > 0 ? (
          <>
            <SectionHeader>Leads</SectionHeader>
            <View style={{ paddingHorizontal: Layout.cardGutter, gap: Spacing.sm, paddingBottom: Spacing.sm }}>
              <SegmentedControl options={FILTERS} value={filter} label="Rating" onChange={setFilter} />
              {total > 6 ? <SearchField value={search} onChangeText={setSearch} placeholder="Search name, company or tag" /> : null}
            </View>
            <View style={{ paddingHorizontal: Layout.cardGutter }}>
              {leads.map((l, i) => (
                <ListRow
                  key={l.registrationId}
                  first={i === 0}
                  last={i === leads.length - 1}
                  title={l.name}
                  subtitle={leadSubtitle(l)}
                  trailing={l.rating ? <RatingPill rating={l.rating} /> : undefined}
                  onPress={() =>
                    router.push({ pathname: '/me/lead/[id]', params: { id: l.registrationId, sponsorId: stand.id } })
                  }
                  chevron
                />
              ))}
              {leads.length === 0 ? (
                <Text tone="secondary" style={{ padding: Spacing.md }}>
                  Nothing matches.
                </Text>
              ) : null}
            </View>
            <View style={{ paddingHorizontal: Layout.cardGutter, paddingTop: Spacing.md }}>
              <Button
                label="Email the list as a spreadsheet"
                icon="tray.and.arrow.down"
                variant="secondary"
                busy={exporting}
                onPress={() => void runExport()}
                testID="leads-export"
              />
            </View>
          </>
        ) : null}
      </ScrollView>
    </>
  );
}

function leadSubtitle(l: SponsorLeadRow): string {
  const who = [l.title, l.company].filter(Boolean).join(', ');
  const by = l.scannedByName ? `Scanned by ${l.scannedByName}` : '';
  return [who, by].filter(Boolean).join(' · ') || l.email;
}

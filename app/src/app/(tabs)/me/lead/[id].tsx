import { useEffect, useState } from 'react';
import { Linking, Pressable, ScrollView, TextInput, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';

import { LEAD_NOTE_MAX, LEAD_RATINGS, LEAD_RATING_LABELS, leadTimestamp, TIME_ZONE, type LeadRating } from '@kgc/shared';

import { Button } from '@/components/button';
import { ListRow, SectionHeader } from '@/components/list-row';
import { PushedHeader } from '@/components/pushed-header';
import { SegmentedControl } from '@/components/segmented-control';
import { Text } from '@/components/text';
import { Layout, Radius, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useLeadSettings, useStandLeads, useUpdateLead, type LeadEdit } from '@/lib/networking/leads';

/**
 * One lead (T563): who they are, then how warm, the sponsor's qualifier
 * questions, tags and a note. Opened straight after a scan (`fresh=1`) so the
 * staffer qualifies while the conversation is still fresh, as Whova does.
 */
const RATING_OPTIONS = ['None', ...LEAD_RATINGS.map((r) => LEAD_RATING_LABELS[r])] as const;

export default function LeadScreen() {
  const colors = useTheme();
  const router = useRouter();
  const { id, sponsorId, fresh } = useLocalSearchParams<{ id: string; sponsorId: string; fresh?: string }>();
  const { data } = useStandLeads(sponsorId);
  const lead = data?.find((l) => l.registrationId === id);
  const settings = useLeadSettings(sponsorId);
  const update = useUpdateLead(sponsorId);

  const [edit, setEdit] = useState<LeadEdit | null>(null);
  const [newTag, setNewTag] = useState('');
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState<string | null>(fresh ? 'Saved to your stand’s list.' : null);

  useEffect(() => {
    if (lead && !edit) {
      setEdit({
        rating: lead.rating ?? null,
        tags: lead.tags ?? [],
        note: lead.note ?? '',
        answers: lead.answers ?? {},
      });
    }
  }, [lead, edit]);

  if (!lead || !edit) {
    return (
      <>
        <PushedHeader title="Lead" backTitle="Leads" backHref="/me/leads" />
        <View style={{ flex: 1, backgroundColor: colors.background, padding: Layout.titleGutter }}>
          <Text tone="secondary">{data ? 'This lead is not on your stand’s list.' : 'Loading'}</Text>
        </View>
      </>
    );
  }

  const change = (patch: Partial<LeadEdit>) => {
    setEdit({ ...edit, ...patch });
    setStatus(null);
  };
  const tagChoices = [...new Set([...settings.tags, ...edit.tags])];

  async function save() {
    setSaving(true);
    const ok = await update(lead!.registrationId, edit!, settings.qualifiers);
    setSaving(false);
    setStatus(ok ? 'Saved' : 'Could not save. Check your connection and try again.');
  }

  return (
    <>
      <PushedHeader title={lead.name} backTitle="Leads" backHref="/me/leads" />
      <ScrollView
        style={{ flex: 1, backgroundColor: colors.background }}
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingBottom: Spacing.xxl }}>
        <View style={{ paddingHorizontal: Layout.titleGutter, paddingTop: Spacing.sm, gap: 2 }}>
          <Text variant="title" accessibilityRole="header">
            {lead.name}
          </Text>
          {lead.title || lead.company ? <Text tone="secondary">{[lead.title, lead.company].filter(Boolean).join(', ')}</Text> : null}
        </View>

        {status ? (
          <Text variant="callout" tone="tint" accessibilityLiveRegion="polite" style={{ paddingHorizontal: Layout.titleGutter, paddingTop: Spacing.sm }}>
            {status}
          </Text>
        ) : null}

        <View style={{ paddingHorizontal: Layout.cardGutter, paddingTop: Spacing.md }}>
          <ListRow
            title="Email"
            value={lead.email}
            first
            onPress={() => void Linking.openURL(`mailto:${lead.email}`)}
          />
          <ListRow
            title="Scanned"
            value={[leadTimestamp(lead.scannedAtMs, TIME_ZONE), lead.scannedByName].filter(Boolean).join(' · ')}
            last
          />
        </View>

        <SectionHeader>Rating</SectionHeader>
        <View style={{ paddingHorizontal: Layout.cardGutter }}>
          <SegmentedControl
            options={RATING_OPTIONS}
            value={edit.rating ? LEAD_RATINGS.indexOf(edit.rating) + 1 : 0}
            label="Rating"
            onChange={(i) => change({ rating: i === 0 ? null : (LEAD_RATINGS[i - 1] as LeadRating) })}
          />
        </View>

        {settings.qualifiers.map((q) => (
          <View key={q.id}>
            <SectionHeader>{q.label}</SectionHeader>
            <View style={{ paddingHorizontal: Layout.cardGutter }}>
              {q.kind === 'choice' ? (
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.sm }}>
                  {(q.options ?? []).map((o) => (
                    <Chip
                      key={o}
                      label={o}
                      selected={edit.answers[q.id] === o}
                      onPress={() =>
                        change({ answers: { ...edit.answers, [q.id]: edit.answers[q.id] === o ? '' : o } })
                      }
                    />
                  ))}
                </View>
              ) : (
                <Field
                  value={edit.answers[q.id] ?? ''}
                  onChangeText={(t) => change({ answers: { ...edit.answers, [q.id]: t } })}
                  label={q.label}
                />
              )}
            </View>
          </View>
        ))}

        <SectionHeader>Tags</SectionHeader>
        <View style={{ paddingHorizontal: Layout.cardGutter, gap: Spacing.sm }}>
          {tagChoices.length ? (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.sm }}>
              {tagChoices.map((t) => (
                <Chip
                  key={t}
                  label={t}
                  selected={edit.tags.includes(t)}
                  onPress={() =>
                    change({ tags: edit.tags.includes(t) ? edit.tags.filter((x) => x !== t) : [...edit.tags, t] })
                  }
                />
              ))}
            </View>
          ) : null}
          <View style={{ flexDirection: 'row', gap: Spacing.sm, alignItems: 'center' }}>
            <View style={{ flex: 1 }}>
              <Field value={newTag} onChangeText={setNewTag} label="New tag" placeholder="Add a tag" single />
            </View>
            <Button
              label="Add"
              variant="secondary"
              disabled={!newTag.trim()}
              onPress={() => {
                change({ tags: [...edit.tags, newTag.trim()] });
                setNewTag('');
              }}
            />
          </View>
        </View>

        <SectionHeader>Note</SectionHeader>
        <View style={{ paddingHorizontal: Layout.cardGutter }}>
          <Field value={edit.note} onChangeText={(t) => change({ note: t })} label="Note" placeholder="What you talked about" max={LEAD_NOTE_MAX} />
        </View>

        <View style={{ paddingHorizontal: Layout.cardGutter, paddingTop: Spacing.lg, gap: Spacing.sm }}>
          <Button label="Save" large busy={saving} onPress={() => void save()} testID="lead-save" />
          {fresh ? (
            <Button
              label="Scan the next badge"
              icon="qrcode.viewfinder"
              variant="text"
              onPress={() => router.push({ pathname: '/scan', params: { mode: 'lead', sponsorId } })}
            />
          ) : null}
        </View>
      </ScrollView>
    </>
  );
}

function Chip({ label, selected, onPress }: { label: string; selected: boolean; onPress: () => void }) {
  const colors = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected }}
      style={({ pressed }) => ({
        paddingHorizontal: Spacing.md,
        minHeight: 36,
        justifyContent: 'center',
        borderRadius: Radius.pill,
        backgroundColor: selected ? colors.chipSelected : colors.fill,
        opacity: pressed ? 0.7 : 1,
      })}>
      <Text variant="callout" style={{ color: selected ? colors.onChipSelected : colors.text }}>
        {label}
      </Text>
    </Pressable>
  );
}

function Field({
  value,
  onChangeText,
  label,
  placeholder,
  single,
  max = 300,
}: {
  value: string;
  onChangeText: (t: string) => void;
  label: string;
  placeholder?: string;
  single?: boolean;
  max?: number;
}) {
  const colors = useTheme();
  return (
    <TextInput
      value={value}
      onChangeText={onChangeText}
      placeholder={placeholder}
      placeholderTextColor={colors.textTertiary}
      accessibilityLabel={label}
      multiline={!single}
      maxLength={max}
      style={{
        minHeight: single ? 44 : 72,
        paddingHorizontal: Spacing.md,
        paddingVertical: Spacing.sm,
        borderRadius: Radius.button,
        backgroundColor: colors.surface,
        color: colors.text,
        fontSize: 16,
        textAlignVertical: single ? 'center' : 'top',
      }}
    />
  );
}

import { useMemo, useState } from 'react';
import { ActionSheetIOS, Alert, Platform, ScrollView, View } from 'react-native';
import { useRouter } from 'expo-router';

import { Avatar } from '@/components/avatar';
import { Button } from '@/components/button';
import { DataError } from '@/components/data-error';
import { EmptyState } from '@/components/empty-state';
import { ListRow, SectionHeader } from '@/components/list-row';
import { PushedHeader } from '@/components/pushed-header';
import { SearchField } from '@/components/search-field';
import { Text } from '@/components/text';
import { Layout, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useAuth } from '@/lib/auth/auth-provider';
import { useAppAccess } from '@/lib/data/app-access';
import { isDemoConference } from '@/lib/conference/conference';
import {
  acceptConnection,
  exportContacts,
  removeConnection,
  useConnections,
  useDirectoryPerson,
  type Connection,
  type ExportFormat,
} from '@/lib/networking/contacts';

/**
 * My contacts (T563): Whova's Contacts. People who asked to connect, waiting
 * for an answer; people I asked; and everyone I am connected with, searchable.
 * Export sends a spreadsheet or a contacts file to my own email.
 */
export default function ContactsScreen() {
  const colors = useTheme();
  const router = useRouter();
  const { profile, isDemo } = useAuth();
  const { contacts, incoming, outgoing, error, retry, loading } = useConnections();
  // T599: off, nobody can swap details or accept a request. Contacts already
  // made stay, with their notes and the export.
  const { contactSharingEnabled: sharing } = useAppAccess();
  const [search, setSearch] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return contacts;
    return contacts.filter((c) =>
      [c.card?.name, c.card?.company, c.card?.title, c.card?.email].some((v) => v?.toLowerCase().includes(q)),
    );
  }, [contacts, search]);

  async function accept(c: Connection) {
    setBusyId(c.id);
    const ok = await acceptConnection(c.id, profile);
    setBusyId(null);
    setNotice(ok ? `You are connected with ${c.card?.name ?? 'them'}.` : 'Could not accept. Try again.');
  }

  function decline(c: Connection, outgoingRequest: boolean) {
    const go = async () => {
      setBusyId(c.id);
      const ok = await removeConnection(c.id);
      setBusyId(null);
      if (!ok) setNotice('Could not do that. Try again.');
    };
    if (Platform.OS === 'web') return void go();
    Alert.alert(outgoingRequest ? 'Cancel your request?' : 'Decline this request?', undefined, [
      { text: 'Keep', style: 'cancel' },
      { text: outgoingRequest ? 'Cancel request' : 'Decline', style: 'destructive', onPress: () => void go() },
    ]);
  }

  async function runExport(format: ExportFormat) {
    setExporting(true);
    const r = await exportContacts(format);
    setExporting(false);
    setNotice(r.message);
  }

  function chooseExport() {
    const formats: [string, ExportFormat][] = [
      ['Spreadsheet (CSV)', 'csv'],
      ['Contacts file (vCard)', 'vcard'],
      ['Both', 'both'],
    ];
    if (Platform.OS === 'ios') {
      ActionSheetIOS.showActionSheetWithOptions(
        {
          title: 'Email my contacts',
          message: 'Sent to the address you sign in with.',
          options: [...formats.map((f) => f[0]), 'Cancel'],
          cancelButtonIndex: formats.length,
        },
        (i) => {
          if (i < formats.length) void runExport(formats[i][1]);
        },
      );
      return;
    }
    if (Platform.OS === 'web') return void runExport('both');
    Alert.alert('Email my contacts', 'Sent to the address you sign in with.', [
      ...formats.map(([text, f]) => ({ text, onPress: () => void runExport(f) })),
      { text: 'Cancel', style: 'cancel' as const },
    ]);
  }

  const openContact = (c: Connection) =>
    router.push({ pathname: '/me/contact/[id]', params: { id: c.id } });

  const empty = !loading && !error && contacts.length + incoming.length + outgoing.length === 0;

  return (
    <>
      <PushedHeader title="My contacts" backTitle="Me" backHref="/me" />
      <ScrollView
        style={{ flex: 1, backgroundColor: colors.background }}
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingBottom: Spacing.xxl }}>
        <Text
          variant="title"
          accessibilityRole="header"
          style={{ paddingHorizontal: Layout.titleGutter, paddingTop: Spacing.sm }}>
          My contacts
        </Text>

        {sharing ? (
          <View style={{ flexDirection: 'row', gap: Spacing.sm, paddingHorizontal: Layout.cardGutter, paddingTop: Spacing.md }}>
            <Button
              label="Scan a code"
              icon="qrcode.viewfinder"
              onPress={() => router.push({ pathname: '/scan', params: { mode: 'connect' } })}
              disabled={isDemo}
              style={{ flex: 1 }}
              testID="contacts-scan"
            />
            <Button
              label="My code"
              icon="qrcode"
              variant="secondary"
              onPress={() => router.push({ pathname: '/me/badge', params: { show: 'connect' } })}
              style={{ flex: 1 }}
            />
          </View>
        ) : (
          <Text
            variant="callout"
            tone="secondary"
            style={{ paddingHorizontal: Layout.titleGutter, paddingTop: Spacing.md }}>
            The organizers have turned off contact sharing. Contacts you already have stay here.
          </Text>
        )}

        {notice ? (
          <Text
            variant="callout"
            tone="tint"
            accessibilityLiveRegion="polite"
            style={{ paddingHorizontal: Layout.titleGutter, paddingTop: Spacing.md }}>
            {notice}
          </Text>
        ) : null}

        {error ? (
          <View style={{ paddingTop: Spacing.md }}>
            <DataError error={error} subject="your contacts" onRetry={retry} />
          </View>
        ) : null}

        {empty ? (
          <View style={{ paddingTop: Spacing.xl }}>
            <EmptyState
              icon="person.2"
              title="No contacts yet"
              message={
                sharing
                  ? "Scan the code in someone's KGC app to swap details. They show it from My badge, Connect."
                  : undefined
              }
            />
          </View>
        ) : null}

        {incoming.length ? (
          <>
            <SectionHeader>{`Requests (${incoming.length})`}</SectionHeader>
            <View style={{ paddingHorizontal: Layout.cardGutter }}>
              {incoming.map((c, i) => (
                <ListRow
                  key={c.id}
                  first={i === 0}
                  last={i === incoming.length - 1}
                  leading={<PersonAvatar c={c} />}
                  leadingSize={40}
                  title={c.card?.name ?? 'Someone'}
                  subtitle={[c.card?.title, c.card?.company].filter(Boolean).join(', ') || undefined}
                  trailing={
                    <View style={{ flexDirection: 'row', gap: Spacing.xs }}>
                      <Button label="Decline" variant="text" onPress={() => decline(c, false)} disabled={busyId === c.id} />
                      {sharing ? (
                        <Button label="Accept" onPress={() => void accept(c)} busy={busyId === c.id} />
                      ) : null}
                    </View>
                  }
                />
              ))}
            </View>
          </>
        ) : null}

        {contacts.length ? (
          <>
            <SectionHeader>{`Contacts (${contacts.length})`}</SectionHeader>
            {contacts.length > 6 ? (
              <View style={{ paddingHorizontal: Layout.cardGutter, paddingBottom: Spacing.sm }}>
                <SearchField value={search} onChangeText={setSearch} placeholder="Search contacts" />
              </View>
            ) : null}
            <View style={{ paddingHorizontal: Layout.cardGutter }}>
              {shown.map((c, i) => (
                <ListRow
                  key={c.id}
                  first={i === 0}
                  last={i === shown.length - 1}
                  leading={<PersonAvatar c={c} />}
                  leadingSize={40}
                  title={c.card?.name ?? 'Contact'}
                  subtitle={[c.card?.title, c.card?.company].filter(Boolean).join(', ') || c.card?.email}
                  onPress={() => openContact(c)}
                  chevron
                />
              ))}
              {shown.length === 0 ? (
                <Text tone="secondary" style={{ padding: Spacing.md }}>
                  Nobody matches.
                </Text>
              ) : null}
            </View>
            {!isDemoConference() ? (
              <View style={{ paddingHorizontal: Layout.cardGutter, paddingTop: Spacing.md }}>
                <Button
                  label="Email my contacts"
                  icon="tray.and.arrow.down"
                  variant="secondary"
                  busy={exporting}
                  onPress={chooseExport}
                  testID="contacts-export"
                />
              </View>
            ) : null}
          </>
        ) : null}

        {outgoing.length ? (
          <>
            <SectionHeader>{`Waiting for them (${outgoing.length})`}</SectionHeader>
            <View style={{ paddingHorizontal: Layout.cardGutter }}>
              {outgoing.map((c, i) => (
                <OutgoingRow
                  key={c.id}
                  c={c}
                  first={i === 0}
                  last={i === outgoing.length - 1}
                  busy={busyId === c.id}
                  onCancel={() => decline(c, true)}
                />
              ))}
            </View>
          </>
        ) : null}
      </ScrollView>
    </>
  );
}

/** The card's name, with the directory photo when the person shows one. */
function PersonAvatar({ c }: { c: Connection }) {
  const entry = useDirectoryPerson(c.otherUid);
  return (
    <Avatar
      name={c.card?.name ?? entry?.name ?? '?'}
      photoURL={entry?.photoURL}
      seed={c.otherUid}
      size={40}
      company={c.card?.company ?? entry?.company}
    />
  );
}

/** A request I sent. Their card is not shared until they accept, so the name comes from People if they are listed. */
function OutgoingRow({
  c,
  first,
  last,
  busy,
  onCancel,
}: {
  c: Connection;
  first: boolean;
  last: boolean;
  busy: boolean;
  onCancel: () => void;
}) {
  const entry = useDirectoryPerson(c.otherUid);
  return (
    <ListRow
      first={first}
      last={last}
      leading={<PersonAvatar c={c} />}
      leadingSize={40}
      title={entry?.name ?? 'Request sent'}
      subtitle={entry?.name ? 'Request sent' : undefined}
      trailing={<Button label="Cancel" variant="text" onPress={onCancel} disabled={busy} />}
    />
  );
}

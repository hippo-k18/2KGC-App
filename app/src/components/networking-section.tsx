import { View } from 'react-native';
import { useRouter } from 'expo-router';

import { ICON_TILE, IconTile, ListRow, SectionHeader } from '@/components/list-row';
import { Layout } from '@/constants/theme';
import { useAppAccess } from '@/lib/data/app-access';
import { useConnections } from '@/lib/networking/contacts';
import { useRefreshStaffOnMount, useStaffSponsors } from '@/lib/networking/leads';

/**
 * Me › Networking (T563): scan a code, My contacts, and, for booth staff only,
 * Lead retrieval for each stand they work. Its own component so Me's screen
 * gains one line.
 */
export function NetworkingSection() {
  const router = useRouter();
  useRefreshStaffOnMount();
  const stands = useStaffSponsors();
  const { contacts, incoming } = useConnections();
  // T599: with contact sharing off the scanner row goes; My contacts stays,
  // because contacts already made are still the attendee's.
  const { contactSharingEnabled } = useAppAccess();

  const contactsValue = incoming.length
    ? `${incoming.length} new ${incoming.length === 1 ? 'request' : 'requests'}`
    : contacts.length
      ? String(contacts.length)
      : undefined;

  return (
    <>
      <SectionHeader>Networking</SectionHeader>
      <View style={{ paddingHorizontal: Layout.cardGutter }}>
        {contactSharingEnabled ? (
          <ListRow
            testID="me-scan"
            leading={<IconTile icon="qrcode.viewfinder" />}
            leadingSize={ICON_TILE}
            title="Scan a QR code"
            subtitle="Swap contact details with someone"
            onPress={() => router.push({ pathname: '/scan', params: { mode: 'connect' } })}
            chevron
            first
          />
        ) : null}
        <ListRow
          testID="me-contacts"
          leading={<IconTile icon="person.2" />}
          leadingSize={ICON_TILE}
          title="My contacts"
          value={contactsValue}
          onPress={() => router.push('/me/contacts')}
          chevron
          first={!contactSharingEnabled}
          last={stands.length === 0}
        />
        {stands.map((s, i) => (
          <ListRow
            key={s.id}
            testID={`me-leads-${s.id}`}
            leading={<IconTile icon="person.badge.plus" />}
            leadingSize={ICON_TILE}
            title={`Lead retrieval for ${s.name}`}
            onPress={() => router.push({ pathname: '/me/leads', params: { sponsorId: s.id } })}
            chevron
            last={i === stands.length - 1}
          />
        ))}
      </View>
    </>
  );
}

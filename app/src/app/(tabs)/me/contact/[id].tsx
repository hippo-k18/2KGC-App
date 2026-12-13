import { useEffect, useState } from 'react';
import { Alert, Linking, Platform, ScrollView, TextInput, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';

import { CONTACT_NOTE_MAX } from '@kgc/shared';

import { Avatar } from '@/components/avatar';
import { Button } from '@/components/button';
import { ListRow, SectionHeader } from '@/components/list-row';
import { PushedHeader } from '@/components/pushed-header';
import { Text } from '@/components/text';
import { Layout, Radius, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useAuth } from '@/lib/auth/auth-provider';
import { useAppAccess } from '@/lib/data/app-access';
import { directMessageRoute } from '@/lib/data/dm-core';
import {
  removeConnection,
  useConnections,
  useContactNote,
  useDirectoryPerson,
} from '@/lib/networking/contacts';

/**
 * One contact (T563): what they shared, Message, and a note only I can read.
 */
export default function ContactScreen() {
  const colors = useTheme();
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { user } = useAuth();
  const { messagingEnabled } = useAppAccess();
  const { contacts, loading } = useConnections();
  const contact = contacts.find((c) => c.id === id);
  const entry = useDirectoryPerson(contact?.otherUid);
  const { note, loaded, save } = useContactNote(contact ? id : undefined);
  const [draft, setDraft] = useState('');
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState<string | null>(null);

  useEffect(() => {
    if (loaded && !dirty) setDraft(note);
  }, [loaded, note, dirty]);

  if (!contact) {
    return (
      <>
        <PushedHeader title="Contact" backTitle="My contacts" backHref="/me/contacts" />
        <View style={{ flex: 1, backgroundColor: colors.background, padding: Layout.titleGutter }}>
          <Text tone="secondary">{loading ? 'Loading' : 'This contact is no longer in your list.'}</Text>
        </View>
      </>
    );
  }

  const card = contact.card;
  const name = card?.name ?? entry?.name ?? 'Contact';

  async function saveNote() {
    setSaving(true);
    const ok = await save(draft);
    setSaving(false);
    setDirty(false);
    setStatus(ok ? 'Note saved' : 'Could not save the note. Try again.');
  }

  function remove() {
    const go = async () => {
      if (await removeConnection(contact!.id)) router.back();
      else setStatus('Could not remove this contact. Try again.');
    };
    if (Platform.OS === 'web') return void go();
    Alert.alert(`Remove ${name}?`, 'You both lose each other’s details. Your note is deleted.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Remove', style: 'destructive', onPress: () => void go() },
    ]);
  }

  return (
    <>
      <PushedHeader title={name} backTitle="My contacts" backHref="/me/contacts" />
      <ScrollView
        style={{ flex: 1, backgroundColor: colors.background }}
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingBottom: Spacing.xxl }}>
        <View style={{ alignItems: 'center', gap: Spacing.sm, paddingTop: Spacing.lg }}>
          <Avatar name={name} photoURL={entry?.photoURL} seed={contact.otherUid} size={88} company={card?.company} />
          <Text variant="title2" accessibilityRole="header" style={{ textAlign: 'center' }}>
            {name}
          </Text>
          {card?.title || card?.company ? (
            <Text tone="secondary" style={{ textAlign: 'center', paddingHorizontal: Layout.titleGutter }}>
              {[card?.title, card?.company].filter(Boolean).join(', ')}
            </Text>
          ) : null}
        </View>

        <View style={{ flexDirection: 'row', gap: Spacing.sm, paddingHorizontal: Layout.cardGutter, paddingTop: Spacing.lg }}>
          {messagingEnabled && user ? (
            <Button
              label="Message"
              icon="bubble.left"
              style={{ flex: 1 }}
              onPress={() => {
                const route = directMessageRoute(user.uid, contact.otherUid);
                router.push({ pathname: route.pathname, params: route.params });
              }}
            />
          ) : null}
          {card?.email ? (
            <Button
              label="Email"
              icon="envelope"
              variant="secondary"
              style={{ flex: 1 }}
              onPress={() => void Linking.openURL(`mailto:${card.email}`)}
            />
          ) : null}
        </View>

        <SectionHeader>Details</SectionHeader>
        <View style={{ paddingHorizontal: Layout.cardGutter }}>
          <ListRow title="Email" value={card?.email ?? 'Not shared'} valueOneLine first />
          <ListRow title="Company" value={card?.company ?? 'Not given'} />
          <ListRow title="Job title" value={card?.title ?? 'Not given'} last />
        </View>

        <SectionHeader>My note</SectionHeader>
        <View style={{ paddingHorizontal: Layout.cardGutter, gap: Spacing.sm }}>
          <TextInput
            value={draft}
            onChangeText={(t) => {
              setDraft(t);
              setDirty(true);
              setStatus(null);
            }}
            multiline
            maxLength={CONTACT_NOTE_MAX}
            placeholder="Only you can see this"
            placeholderTextColor={colors.textTertiary}
            accessibilityLabel={`Your private note about ${name}`}
            style={{
              minHeight: 96,
              padding: Spacing.md,
              borderRadius: Radius.lg,
              backgroundColor: colors.surface,
              color: colors.text,
              fontSize: 16,
              textAlignVertical: 'top',
            }}
          />
          <Button label="Save note" variant="secondary" busy={saving} disabled={!dirty} onPress={() => void saveNote()} />
          {status ? (
            <Text variant="subhead" tone="secondary" accessibilityLiveRegion="polite">
              {status}
            </Text>
          ) : null}
        </View>

        <View style={{ paddingHorizontal: Layout.cardGutter, paddingTop: Spacing.lg }}>
          <ListRow title="Remove contact" destructive first last onPress={remove} />
        </View>
      </ScrollView>
    </>
  );
}

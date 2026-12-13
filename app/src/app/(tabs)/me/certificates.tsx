import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Linking, ScrollView, View } from 'react-native';

import { Button } from '@/components/button';
import { EmptyState } from '@/components/empty-state';
import { IconTile, ICON_TILE, ListRow } from '@/components/list-row';
import { PushedHeader } from '@/components/pushed-header';
import { Text } from '@/components/text';
import { Layout, Spacing } from '@/constants/theme';
import { useTabBarInset } from '@/hooks/use-tab-bar-inset';
import { useTheme } from '@/hooks/use-theme';
import { useAuth } from '@/lib/auth/auth-provider';
import { certificateDetail, fetchMyCertificates, type MyCertificate } from '@/lib/data/certificates';

/**
 * Me › Certificates (T567): the attendee's issued certificates, each opening
 * its PDF from the website in the system browser, where it can be saved or
 * shared. No native module: `Linking` is part of React Native.
 */
export default function CertificatesScreen() {
  const colors = useTheme();
  const tabBarInset = useTabBarInset();
  const { user } = useAuth();
  const [state, setState] = useState<
    { status: 'loading' } | { status: 'ready'; certificates: MyCertificate[] } | { status: 'error'; message: string }
  >({ status: 'loading' });

  const load = useCallback(async () => {
    if (!user) return;
    setState({ status: 'loading' });
    const result = await fetchMyCertificates(user);
    setState(result.ok ? { status: 'ready', certificates: result.certificates } : { status: 'error', message: result.message });
  }, [user]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <>
      <PushedHeader title="Certificates" backTitle="Me" backHref="/me" />
      <ScrollView
        style={{ flex: 1, backgroundColor: colors.background }}
        contentContainerStyle={{
          flexGrow: 1,
          paddingHorizontal: Layout.cardGutter,
          paddingTop: Spacing.sm,
          gap: Spacing.md,
          paddingBottom: Spacing.xxl + tabBarInset,
        }}>
        <Text
          variant="title"
          accessibilityRole="header"
          style={{ paddingHorizontal: Layout.titleGutter - Layout.cardGutter }}>
          Certificates
        </Text>
        {state.status === 'loading' ? (
          <View style={{ paddingTop: Spacing.xl, alignItems: 'center' }}>
            <ActivityIndicator accessibilityLabel="Loading your certificates" />
          </View>
        ) : state.status === 'error' ? (
          <View style={{ gap: Spacing.md, paddingTop: Spacing.lg }}>
            <Text tone="danger" variant="paragraph" accessibilityLiveRegion="polite">
              {state.message}
            </Text>
            <Button variant="secondary" label="Try again" onPress={() => void load()} />
          </View>
        ) : state.certificates.length === 0 ? (
          <EmptyState
            icon="doc.text"
            title="No certificates yet"
            message="The organizers issue certificates after the event."
          />
        ) : (
          <View>
            {state.certificates.map((c, i) => (
              <ListRow
                key={c.id}
                leading={<IconTile icon="doc.text" />}
                leadingSize={ICON_TILE}
                title={c.title}
                subtitle={[certificateDetail(c), `ID ${c.certificateCode}`].filter(Boolean).join(' · ')}
                onPress={() => void Linking.openURL(c.downloadUrl)}
                chevron
                first={i === 0}
                last={i === state.certificates.length - 1}
              />
            ))}
            <Text
              variant="caption"
              tone="secondary"
              style={{ paddingHorizontal: Layout.titleGutter - Layout.cardGutter, paddingTop: Spacing.sm }}>
              Opens the PDF in your browser, where you can save or share it.
            </Text>
          </View>
        )}
      </ScrollView>
    </>
  );
}

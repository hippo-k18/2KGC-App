import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { useRouter } from 'expo-router';

import { Button } from '@/components/button';
import { Text } from '@/components/text';
import { HAIRLINE, Layout, Radius, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { dismissTicketLinkOffer, ticketLinkOfferPending, useCanLinkTicket } from '@/lib/auth/apple';
import { useAuth } from '@/lib/auth/auth-provider';

/**
 * The offer after a Sign in with Apple that found no ticket (T553), on Home
 * until it is taken or dismissed. Apple's Hide My Email gives an address no
 * ticket was bought with; this is the way to the ticket. My badge keeps the
 * same link for later.
 */
export function TicketLinkOffer() {
  const colors = useTheme();
  const router = useRouter();
  const { user } = useAuth();
  const canLink = useCanLinkTicket(user);
  const [pending, setPending] = useState(false);

  useEffect(() => {
    let live = true;
    setPending(false);
    if (user && canLink) void ticketLinkOfferPending(user.uid).then((v) => live && setPending(v));
    return () => {
      live = false;
    };
  }, [user, canLink]);

  if (!user || !pending) return null;
  const dismiss = () => {
    setPending(false);
    void dismissTicketLinkOffer(user.uid);
  };

  return (
    <View
      style={{
        marginHorizontal: Layout.cardGutter,
        marginBottom: Spacing.md,
        backgroundColor: colors.surface,
        borderRadius: Radius.lg,
        borderWidth: HAIRLINE,
        borderColor: colors.hairline,
        padding: Spacing.md,
        gap: Spacing.sm,
      }}>
      <Text variant="heading">Have a ticket under another email?</Text>
      <Text variant="callout" tone="secondary">
        No ticket matches the address Apple gave us. Link the one you bought with to see your badge here.
      </Text>
      <Button
        label="Link it"
        onPress={() => {
          dismiss();
          router.push('/me/link-ticket');
        }}
      />
      <Button label="Not now" variant="text" onPress={dismiss} />
    </View>
  );
}

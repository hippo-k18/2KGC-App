import { Pressable } from 'react-native';
import { useRouter } from 'expo-router';

import { sponsoredByLabel } from '@kgc/shared';

import { SponsorLogo } from '@/components/sponsor-logo';
import { Text } from '@/components/text';
import { HIT_TARGET, Radius } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

const LOGO = 18;
const HEIGHT = 26;

/**
 * "Sponsored by Acme" with the sponsor's logo, on a session (T523). Tapping it
 * opens the sponsor.
 *
 * Callers resolve the sponsor once per screen (`useSponsors().byId` and
 * `sessionSponsor`), never per row: a list of seventy sessions must not open
 * seventy listeners, and the name and logo come from the sponsor document, so
 * a new logo shows without touching any session.
 *
 * Put it beside a row's own press target, not inside it: a button inside a
 * button is ambiguous to a screen reader.
 */
export function SponsoredChip({
  sponsor,
}: {
  sponsor: { id: string; name: string; logoURL?: string };
}) {
  const colors = useTheme();
  const router = useRouter();
  const label = sponsoredByLabel(sponsor.name);
  const slop = (HIT_TARGET - HEIGHT) / 2;

  return (
    <Pressable
      onPress={() => router.push({ pathname: '/people/sponsor/[id]', params: { id: sponsor.id } })}
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={{ top: slop, bottom: slop }}
      style={({ pressed }) => ({
        alignSelf: 'flex-start',
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        minHeight: HEIGHT,
        paddingLeft: 4,
        paddingRight: 10,
        borderRadius: Radius.pill,
        backgroundColor: pressed ? colors.surfacePressed : colors.tagFill,
        maxWidth: '100%',
      })}>
      <SponsorLogo name={sponsor.name} logoURL={sponsor.logoURL} id={sponsor.id} size={LOGO} />
      <Text variant="caption" tone="secondary" numberOfLines={1} style={{ flexShrink: 1, fontWeight: '600' }}>
        {label}
      </Text>
    </Pressable>
  );
}

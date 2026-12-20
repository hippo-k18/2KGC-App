import { Alert, Linking, Platform, Pressable, View } from 'react-native';

import { safeLinkedInUrl, safeXUrl } from '@kgc/shared';

import { DECORATIVE, webSlop } from '@/components/a11y';
import { Text } from '@/components/text';
import { HIT_TARGET, Radius, Spacing } from '@/constants/theme';
import { isSampleSocialUrl } from '@/data/demo/social';
import { useTheme } from '@/hooks/use-theme';

/** Drawn size of a compact button. `hitSlop` takes it to HIT_TARGET. */
const COMPACT = 28;
const SLOP = (HIT_TARGET - COMPACT) / 2;

interface Link {
  key: 'linkedin' | 'x';
  url: string;
  /** The word on the full button. */
  label: string;
  /** The mark on the compact one. There are no brand glyphs in the icon set. */
  mark: string;
  service: string;
}

/**
 * The links that are safe to open, in the canonical form. Each value is run
 * through the shared parser again here rather than trusted because the rules
 * passed it: a speaker link an organizer pasted (`speakers/{id}.social`) never
 * went through the rules this way, and a listing written before T509 could
 * hold anything. A value that does not parse is not shown.
 */
export function socialLinksToShow(linkedin?: unknown, x?: unknown): Link[] {
  const out: Link[] = [];
  const li = safeLinkedInUrl(linkedin);
  if (li) out.push({ key: 'linkedin', url: li, label: 'LinkedIn', mark: 'in', service: 'LinkedIn' });
  const xu = safeXUrl(x);
  if (xu) out.push({ key: 'x', url: xu, label: 'X', mark: 'X', service: 'X' });
  return out;
}

function tell(title: string, message?: string) {
  if (Platform.OS === 'web') window.alert([title, message].filter(Boolean).join('\n'));
  else Alert.alert(title, message);
}

/**
 * Opens the link, and always says something when it cannot (T611). A sample
 * person's account is invented, so LinkedIn answers with "page not found",
 * which reads as a broken button; the app says why instead of going there.
 */
export function openSocialLink({ url, service }: Pick<Link, 'url' | 'service'>) {
  if (isSampleSocialUrl(url)) {
    tell('Sample profile', `This person is made up, so there is no ${service} page to open.`);
    return;
  }
  Linking.openURL(url).catch((e) => {
    console.warn('[social] could not open link:', (e as Error).message);
    tell(`Could not open ${service}`);
  });
}

/**
 * LinkedIn and X buttons for a person (T509).
 *
 * Renders nothing when neither link is valid. `compact` draws two small
 * square marks for a directory card; the default is a row of labelled
 * buttons for a profile page. `name` makes the spoken label "Ana Ruiz on
 * LinkedIn" rather than just "LinkedIn", which matters in a list of cards.
 */
export function SocialLinks({
  linkedin,
  x,
  compact = false,
  name,
}: {
  linkedin?: string | null;
  x?: string | null;
  compact?: boolean;
  name?: string;
}) {
  const colors = useTheme();
  const links = socialLinksToShow(linkedin, x);
  if (links.length === 0) return null;

  const a11y = (l: Link) => (name ? `${name} on ${l.service}` : `${l.service} profile`);

  if (compact) {
    return (
      <View style={{ flexDirection: 'row', gap: Spacing.sm }}>
        {links.map((l) => (
          <Pressable
            key={l.key}
            onPress={() => openSocialLink(l)}
            accessibilityRole="link"
            accessibilityLabel={a11y(l)}
            hitSlop={SLOP}
            testID={`social-${l.key}`}
            style={({ pressed }) => ({
              width: COMPACT,
              height: COMPACT,
              borderRadius: Radius.sm,
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: pressed ? colors.surfacePressed : colors.accentSoft,
              ...webSlop({}, { top: SLOP, bottom: SLOP, left: SLOP, right: SLOP }),
            })}>
            <Text variant="label" tone="tint" style={{ fontWeight: '800' }} {...DECORATIVE}>
              {l.mark}
            </Text>
          </Pressable>
        ))}
      </View>
    );
  }

  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.sm }}>
      {links.map((l) => (
        <Pressable
          key={l.key}
          onPress={() => openSocialLink(l)}
          accessibilityRole="link"
          accessibilityLabel={a11y(l)}
          testID={`social-${l.key}`}
          style={({ pressed }) => ({
            alignItems: 'center',
            justifyContent: 'center',
            minHeight: HIT_TARGET,
            paddingHorizontal: Spacing.md,
            borderRadius: Radius.button,
            borderWidth: 1,
            borderColor: colors.hairline,
            backgroundColor: pressed ? colors.surfacePressed : colors.surface,
          })}>
          <Text variant="callout" tone="tint" style={{ fontWeight: '600' }}>
            {l.label}
          </Text>
        </Pressable>
      ))}
    </View>
  );
}

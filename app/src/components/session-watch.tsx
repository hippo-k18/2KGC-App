import { Platform, View, type ViewStyle } from 'react-native';

import { publicSiteOrigin } from '@kgc/shared';

import { DECORATIVE } from '@/components/a11y';
import { Text } from '@/components/text';
import { VideoEmbed, WatchElsewhereButton } from '@/components/video-embed';
import { ZoomJoinButton } from '@/components/zoom-join-button';
import { HAIRLINE, Radius, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useSessionWatch } from '@/lib/data/watch';
import type { Session } from '@/lib/data/sessions';
import type { WatchPanel } from '@/lib/data/watch-core';
import { inlineEmbedUrl } from '@/lib/video/player-core';

/**
 * Watching a session, on the session's own screen.
 *
 * ── It disappears rather than sitting there empty ───────────────────────────
 *
 * Most talks at this conference are in a room and nowhere else, and a "Watch"
 * heading over the words "no stream" on sixty of seventy-two sessions is
 * chrome, not information. So the whole block is absent when nothing has been
 * set up. Every state that *is* set up gets a sentence: `watch-core.ts` lists
 * the six of them and what each one says.
 *
 * The one case that is neither is a reader whose ticket does not cover it.
 * That draws the block, quietly, and names the tickets that do — the same
 * answer the capacity work gives on the button above, and for the same reason:
 * being refused with no account of why is the thing people report as broken.
 */
export function SessionWatch({ session, style }: { session: Session; style?: ViewStyle }) {
  const { stream, recording, any } = useSessionWatch(session);
  if (!any) return null;

  return (
    <View style={[{ gap: Spacing.sm }, style]}>
      <Text variant="title3" accessibilityRole="header">
        Watch
      </Text>
      {stream ? <WatchBlock panel={stream} title={session.title} sessionId={session.id} /> : null}
      {recording ? <WatchBlock panel={recording} title={session.title} sessionId={session.id} /> : null}
    </View>
  );
}

/**
 * One panel: a heading, a line, and whatever of a player and a link the state
 * has earned.
 *
 * The player is drawn on the web for any embed, and on a phone for YouTube,
 * Vimeo and StreamYard (T540, T598, `video-embed.tsx`). The "open it elsewhere" button stays under
 * it, as the second route. A live Zoom stream gets "Join in app" instead,
 * which fetches the passcode from www at the moment of joining.
 */
export function WatchBlock({
  panel,
  title,
  sessionId,
}: {
  panel: WatchPanel;
  title: string;
  sessionId: string;
}) {
  const colors = useTheme();
  const canPlayHere = Platform.OS === 'web' ? panel.embedUrl : inlineEmbedUrl(panel.embedUrl);

  return (
    <View
      style={{
        backgroundColor: colors.surface,
        borderRadius: Radius.lg,
        borderWidth: HAIRLINE,
        borderColor: colors.hairline,
        padding: Spacing.md,
        gap: 10,
      }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: Spacing.sm }}>
        {panel.live ? (
          <View
            style={{
              width: 8,
              height: 8,
              borderRadius: 4,
              backgroundColor: colors.liveDot,
            }}
            {...DECORATIVE}
          />
        ) : null}
        {/* The dot is decoration; the word "Live now" is what carries it, so a
            screen reader and a colour-blind reader get the same answer. */}
        <Text
          variant="subhead"
          tone="secondary"
          style={[{ fontWeight: '600' }, panel.live ? { color: colors.liveText } : null]}>
          {panel.title}
        </Text>
      </View>

      {canPlayHere && panel.embedUrl ? (
        <VideoEmbed embedUrl={panel.embedUrl} title={title} />
      ) : null}

      <Text variant="callout" tone={panel.barred ? 'secondary' : 'body'}>
        {panel.message}
      </Text>

      {panel.zoom ? (
        <ZoomJoinButton sessionId={sessionId} fallbackUrl={panel.openUrl} />
      ) : panel.openUrl && panel.openLabel ? (
        <WatchElsewhereButton url={panel.openUrl} label={panel.openLabel} />
      ) : null}

      {/*
        Somewhere to go, for a reader who has just been refused.
        ⚠️ Being told which ticket you would need and then given nothing to
        press is the half of this that was missing: the sentence above names
        the tickets that include the video and the reader is left holding a
        phone with no next step. The website already does this — the same
        refusal there carries a See tickets button — so the two surfaces now
        end the same sentence the same way. It is shown only on a refusal, not
        on a closed library or a stream that has not started, because neither
        of those is fixed by buying anything.
      */}
      {panel.barred ? (
        <WatchElsewhereButton
          url={`${publicSiteOrigin()}/tickets`}
          label="See tickets"
          icon="ticket"
        />
      ) : null}
    </View>
  );
}

import { createElement } from 'react';
import { Linking, Modal, Platform, Pressable, StatusBar, View } from 'react-native';
import { WebView } from 'react-native-webview';


import { Icon, type IconName } from '@/components/icon';
import { Text } from '@/components/text';
import { BUTTON_HEIGHT, HAIRLINE, Radius, Spacing } from '@/constants/theme';
import { SITE_ORIGIN } from '@/config/event';
import { useTheme } from '@/hooks/use-theme';
import { inlineEmbedUrl, playerHtml } from '@/lib/video/player-core';
import { useRotatableLandscape } from '@/lib/video/rotation';

/**
 * A session's video, in the provider's own player.
 *
 * ── Why there is no video dependency in this app ────────────────────────────
 *
 * Nothing here decodes video. The embed URL stored beside the session is
 * YouTube's or Vimeo's own player page, and on the web it goes straight into an
 * `iframe`: the provider handles the adaptive bitrate, the captions, the
 * fullscreen button and the licence to stream their content, and the app
 * handles none of it.
 *
 * On a phone it plays inline too, since T540, in a `react-native-webview`
 * frame (`NativeVideo` below): YouTube, Vimeo and, since T598, StreamYard
 * On-Air. The app still opens in Expo Go. The phone rotates to full screen
 * while a player is on the page and is portrait everywhere else
 * (`lib/video/rotation.ts`). Zoom is never framed: it gets "Join in app".
 *
 * Earlier this file argued for no phone player at all, because a WebView meant
 * leaving Expo Go. The app has shipped as a development build since then, and
 * the Zoom Meeting SDK is native anyway, so the argument no longer holds.
 *
 * ── The frame is sandboxed, and the URL is checked twice ────────────────────
 *
 * The URL has already been normalised by `parseStreamSource` on the way in and
 * checked again by `playableUrl` on the way out, so an `iframe` can never be
 * handed a `javascript:` string. `sandbox` is set anyway, because the page
 * inside is a third party's and the app's own origin holds a signed-in
 * Firebase session: the frame may run scripts and go fullscreen, and it may not
 * reach back into this document or navigate the top window.
 */

/** 16:9. Every provider's player is this, and a letterboxed frame is fine. */
const ASPECT = 16 / 9;

/**
 * The frame stops growing here, and everything else on the screen does not.
 *
 * A 16:9 box that fills the width is 219pt tall on a phone and 720 in a
 * browser window — the whole viewport, with the session's own title scrolled
 * off the top. Every other block in this app is happy full-bleed because its
 * height comes from its text; a video's height comes from its width, so it is
 * the one thing that needs a ceiling. 640 is about the width a person watches
 * a conference talk at before they go fullscreen, which the player's own
 * button does properly.
 */
const MAX_WIDTH = 640;

export function VideoEmbed({
  embedUrl,
  title,
}: {
  /** Already checked by `playableUrl`. */
  embedUrl: string;
  /** What the frame is called, for a screen reader and for the browser. */
  title: string;
}) {
  const colors = useTheme();

  if (Platform.OS !== 'web') return <NativeVideo embedUrl={embedUrl} title={title} />;

  return (
    <View
      style={{
        width: '100%',
        maxWidth: MAX_WIDTH,
        aspectRatio: ASPECT,
        borderRadius: Radius.md,
        overflow: 'hidden',
        backgroundColor: colors.fill,
      }}>
      {createElement('iframe', {
        src: embedUrl,
        title,
        // `frameBorder` is the attribute every provider's own snippet sets;
        // the border is removed in CSS as well, because Firefox ignores one of
        // the two depending on which way the page was styled.
        frameBorder: '0',
        allow: 'accelerometer; encrypted-media; picture-in-picture; fullscreen',
        allowFullScreen: true,
        referrerPolicy: 'strict-origin-when-cross-origin',
        // `allow-forms` is for StreamYard's embed, whose chat and optional
        // registration are forms inside the frame (T598).
        sandbox: 'allow-scripts allow-same-origin allow-presentation allow-popups allow-forms',
        style: { width: '100%', height: '100%', border: 'none', display: 'block' },
      })}
    </View>
  );
}

/**
 * The phone's player (T540): the provider's embed in a WebView, 16:9 on the
 * page, and the whole screen when the phone is turned on its side.
 *
 * Remounted for full screen rather than moved: a WebView cannot change parent
 * without reloading on either platform. For a live stream that lands on the
 * live edge, which is where the viewer wants to be; a recording starts again
 * from the beginning, and the player's own full-screen button is the way to
 * keep the position.
 */
function NativeVideo({ embedUrl, title }: { embedUrl: string; title: string }) {
  const colors = useTheme();
  const url = inlineEmbedUrl(embedUrl);
  const landscape = useRotatableLandscape(Boolean(url));
  if (!url) return null;

  const frame = (
    <WebView
      source={{ html: playerHtml(url, title), baseUrl: SITE_ORIGIN }}
      // The page itself loads at SITE_ORIGIN, which is http on a laptop build;
      // anything not on this list is handed to the system browser instead.
      originWhitelist={[SITE_ORIGIN, 'https://*']}
      allowsInlineMediaPlayback
      allowsFullscreenVideo
      allowsPictureInPictureMediaPlayback
      mediaPlaybackRequiresUserAction
      javaScriptEnabled
      domStorageEnabled
      scrollEnabled={false}
      bounces={false}
      // Taps on a link inside the player (the YouTube logo, "Watch on
      // Vimeo") go to the provider's app, not into this frame.
      setSupportMultipleWindows={false}
      onShouldStartLoadWithRequest={(req) => {
        if (req.url === 'about:blank' || req.url.startsWith(SITE_ORIGIN) || !req.isTopFrame) return true;
        Linking.openURL(req.url).catch(() => {});
        return false;
      }}
      style={{ flex: 1, backgroundColor: '#000' }}
      accessibilityLabel={title}
    />
  );

  return (
    <>
      <View
        style={{
          width: '100%',
          maxWidth: MAX_WIDTH,
          aspectRatio: ASPECT,
          borderRadius: Radius.md,
          overflow: 'hidden',
          backgroundColor: colors.fill,
        }}>
        {landscape ? null : frame}
      </View>
      <Modal
        visible={landscape}
        animationType="fade"
        supportedOrientations={['landscape-left', 'landscape-right', 'portrait']}
        onRequestClose={() => {}}>
        <StatusBar hidden />
        <View style={{ flex: 1, backgroundColor: '#000' }}>{landscape ? frame : null}</View>
      </Modal>
    </>
  );
}

/**
 * The way out to the provider — a phone's only player, and a second route on
 * the web for anyone who would rather watch it full size.
 *
 * `openURL` rejects on an address the platform cannot handle, and out of a
 * press handler that is an unhandled rejection: a red box in development and
 * silence here.
 */
export function WatchElsewhereButton({
  url,
  label,
  icon = 'video.fill',
}: {
  url: string;
  label: string;
  /** Defaults to the player glyph; a link that is not a player passes its own. */
  icon?: IconName;
}) {
  const colors = useTheme();

  return (
    <Pressable
      onPress={() => {
        Linking.openURL(url).catch((e: unknown) => {
          console.warn('[watch] could not open', url, e);
        });
      }}
      accessibilityRole="link"
      accessibilityLabel={label}
      // Drawn as the secondary `Button`, but kept as its own control because it
      // is a link out of the app and says so to a screen reader.
      style={({ pressed }) => ({
        backgroundColor: pressed ? colors.surfacePressed : colors.surface,
        borderWidth: HAIRLINE,
        borderColor: colors.border,
        borderRadius: Radius.button,
        paddingVertical: Spacing.sm,
        paddingHorizontal: Spacing.md,
        minHeight: BUTTON_HEIGHT,
        alignItems: 'center',
        justifyContent: 'center',
        flexDirection: 'row',
        gap: Spacing.sm,
      })}>
      <Icon name={icon} size={18} color={colors.tint} />
      <Text variant="heading" tone="tint" style={{ flexShrink: 1, textAlign: 'center' }}>
        {label}
      </Text>
    </Pressable>
  );
}

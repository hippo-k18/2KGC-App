import { useState } from 'react';
import { Linking, View } from 'react-native';

import { Button } from '@/components/button';
import { Text } from '@/components/text';
import { SITE_ORIGIN } from '@/config/event';
import { Spacing } from '@/constants/theme';
import { useAuth } from '@/lib/auth/auth-provider';
import { isDemoConference } from '@/lib/conference/conference';
import { useMyProfile } from '@/lib/conference/my-profile';
import { planZoomJoin, signaturePath, type SignatureAnswer } from '@/lib/zoom/join-core';
import { joinWithSdk, zoomSdkAvailable } from '@/lib/zoom/zoom-sdk';

/**
 * "Join in app" for a Zoom session (T540), on the session page and on Watch.
 *
 * One press asks www for a Meeting SDK signature for this session; the server
 * checks the ticket the same way the rules do and returns the passcode with it,
 * so neither ever sits on the phone before the press. What happens next is
 * `planZoomJoin`: Zoom's meeting screen inside the app, or, when the SDK is
 * not in this build or the server has no Zoom keys yet, the Zoom app or
 * browser through the join link, passcode included.
 *
 * The label says "Join in app" only where the SDK can actually do that. In
 * Expo Go and on the web it says "Open in Zoom", because that is what it does.
 */
export function ZoomJoinButton({
  sessionId,
  fallbackUrl,
  variant = 'primary',
}: {
  sessionId: string;
  /** The stream document's link, no passcode in it. Used when www cannot be reached. */
  fallbackUrl?: string | null;
  variant?: 'primary' | 'secondary';
}) {
  const { user } = useAuth();
  const profile = useMyProfile();
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  // Set when Zoom refuses the in-app join, so the attendee still has a way in.
  const [escapeUrl, setEscapeUrl] = useState<string | null>(null);
  const inApp = zoomSdkAvailable();

  const open = (url: string) =>
    Linking.openURL(url).catch((e: unknown) => {
      console.warn('[zoom] could not open', e);
      setNote('Zoom could not be opened on this device.');
    });

  const onPress = async () => {
    if (busy) return;
    setBusy(true);
    setNote(null);
    setEscapeUrl(null);

    let answer: SignatureAnswer = { status: 0, body: {} };
    try {
      const token = user ? await user.getIdToken() : '';
      const res = await fetch(`${SITE_ORIGIN}${signaturePath(isDemoConference())}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ sessionId }),
      });
      answer = { status: res.status, body: ((await res.json().catch(() => ({}))) ?? {}) as Record<string, unknown> };
    } catch {
      // Offline or www unreachable: `planZoomJoin` falls back to the stream link.
    }

    const plan = planZoomJoin(answer, {
      sdkAvailable: inApp,
      fallbackUrl,
      profileName: profile?.name,
    });

    if (plan.kind === 'refused') {
      setNote(plan.message);
      setBusy(false);
      return;
    }
    if (plan.kind === 'open') {
      await open(plan.url);
      setBusy(false);
      return;
    }

    const joined = await joinWithSdk(plan, () => setBusy(false));
    if (!joined.ok) {
      setNote(joined.message);
      setEscapeUrl(plan.openUrl);
      setBusy(false);
    }
    // On success the busy state clears when Zoom's meeting screen closes.
  };

  return (
    <View style={{ gap: Spacing.xs }}>
      <Button
        label={inApp ? 'Join in app' : 'Open in Zoom'}
        accessibilityHint={
          inApp ? 'Joins the Zoom session inside KGC, muted with your camera off' : 'Opens the session in Zoom'
        }
        icon="video.fill"
        variant={variant}
        busy={busy}
        onPress={onPress}
      />
      {note ? (
        <Text variant="callout" tone="danger">
          {note}
        </Text>
      ) : null}
      {escapeUrl ? (
        <Button
          label="Open in Zoom"
          icon="video.fill"
          variant="secondary"
          onPress={() => void open(escapeUrl)}
        />
      ) : null}
    </View>
  );
}

import { useCallback, useRef, useState } from 'react';
import { ActivityIndicator, Linking, Platform, Pressable, ScrollView, TextInput, View } from 'react-native';
import { CameraView, useCameraPermissions, type BarcodeScanningResult } from 'expo-camera';
import { router, useLocalSearchParams } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Haptics from 'expo-haptics';

import { classifyScan } from '@kgc/shared';

import { Button } from '@/components/button';
import { Icon } from '@/components/icon';
import { Text } from '@/components/text';
import { CameraChrome, HAIRLINE, Radius, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useAuth } from '@/lib/auth/auth-provider';
import { connectWithToken, type ConnectOutcome } from '@/lib/networking/contacts';
import { saveLead, scanLeadBadge, useStaffSponsors, type LeadScan } from '@/lib/networking/leads';
import { stampWithCode } from '@/lib/data/passport';
import { useAppAccess } from '@/lib/data/app-access';

/**
 * The camera scanner (T563), for two jobs that must never be confused.
 *
 * `mode=connect` (default) reads a KGC contact code (`kgc-connect:…`) and
 * sends a contact request, or accepts one. It refuses a check-in badge and
 * says why: the badge QR is a ticket, not a business card.
 *
 * `mode=lead&sponsorId=…` is booth staff capturing a lead. It reads the
 * attendee's badge QR (or the code typed by hand), shows who it is, and hands
 * the phone over for the attendee to agree before anything is stored, the same
 * consent step the web lead desk has. It refuses a contact code.
 *
 * `mode=booth` (T566) reads a booth's passport code (`kgc-booth:…`, or the
 * 8 letters printed under it) and stamps the booth passport through the
 * website. A booth code scanned in connect mode stamps too, so the one Scan
 * button on Me and People does both; lead mode refuses it.
 *
 * One scan at a time: the camera keeps firing while a code is in frame, so a
 * result holds the scanner until the person taps on.
 */
type Mode = 'connect' | 'lead' | 'booth';

type Result =
  | { kind: 'connect'; outcome: ConnectOutcome }
  | { kind: 'consent'; code: string; scan: Extract<LeadScan, { outcome: 'found' }> }
  | { kind: 'stamp'; boothId: string; boothName: string; already: boolean }
  | { kind: 'message'; tone: 'ok' | 'error'; text: string };

export default function ScanScreen() {
  const colors = useTheme();
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ mode?: string; sponsorId?: string }>();
  const mode: Mode = params.mode === 'lead' ? 'lead' : params.mode === 'booth' ? 'booth' : 'connect';
  const sponsorId = typeof params.sponsorId === 'string' ? params.sponsorId : '';
  const stands = useStaffSponsors();
  const stand = stands.find((s) => s.id === sponsorId);
  const { profile } = useAuth();
  // T599: with contact sharing off, a contact code is refused here with a
  // plain sentence. Booth codes still stamp; lead mode is booth staff
  // capturing a lead with the attendee's own consent, a separate feature.
  const { contactSharingEnabled } = useAppAccess();
  const [permission, requestPermission] = useCameraPermissions();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const [typed, setTyped] = useState('');
  const handling = useRef(false);

  const handle = useCallback(
    async (raw: string) => {
      if (handling.current) return;
      handling.current = true;
      setBusy(true);
      try {
        const seen = classifyScan(raw);
        if (seen.kind === 'booth' && mode !== 'lead') {
          const stamped = await stampWithCode(seen.code);
          setResult(
            stamped.ok
              ? { kind: 'stamp', boothId: stamped.boothId, boothName: stamped.boothName, already: stamped.outcome === 'already' }
              : { kind: 'message', tone: 'error', text: stamped.message },
          );
        } else if (mode === 'booth') {
          setResult({
            kind: 'message',
            tone: 'error',
            text: 'That is not a booth code. Look for the passport QR at the stand, or type the 8 letters printed under it.',
          });
        } else if (mode === 'connect') {
          if (seen.kind === 'connect' && !contactSharingEnabled) {
            setResult({ kind: 'message', tone: 'error', text: 'The organizers have turned off contact sharing.' });
          } else if (seen.kind === 'connect') {
            const outcome = await connectWithToken(seen.token, profile);
            setResult({ kind: 'connect', outcome });
          } else if (seen.kind === 'badge') {
            setResult({
              kind: 'message',
              tone: 'error',
              text: 'That is a check-in badge. Ask them to open My badge in the KGC app and choose Connect.',
            });
          } else {
            setResult({ kind: 'message', tone: 'error', text: 'That is not a KGC contact code.' });
          }
        } else {
          if (seen.kind === 'connect' || seen.kind === 'booth') {
            setResult({
              kind: 'message',
              tone: 'error',
              text:
                seen.kind === 'booth'
                  ? 'That is a booth passport code. Scan the QR on their badge, or in their app under My badge, Check in.'
                  : 'That is a contact code. Scan the QR on their badge, or in their app under My badge, Check in.',
            });
          } else if (seen.kind === 'badge') {
            const scan = await scanLeadBadge(sponsorId, seen.code);
            if (scan.outcome === 'found') setResult({ kind: 'consent', code: seen.code, scan });
            else if (scan.outcome === 'already') {
              openLead(sponsorId, scan.attendee.registrationId);
              return;
            } else setResult({ kind: 'message', tone: 'error', text: scan.message });
          } else {
            setResult({ kind: 'message', tone: 'error', text: 'That is not a badge.' });
          }
        }
        if (Platform.OS !== 'web') void Haptics.selectionAsync().catch(() => undefined);
      } finally {
        setBusy(false);
      }
    },
    [mode, profile, sponsorId, contactSharingEnabled],
  );

  const onBarcode = useCallback(
    (e: BarcodeScanningResult) => {
      if (!result) void handle(e.data);
    },
    [handle, result],
  );

  const again = () => {
    setResult(null);
    setTyped('');
    handling.current = false;
  };

  async function agree(code: string) {
    setBusy(true);
    const saved = await saveLead(sponsorId, code);
    setBusy(false);
    if (saved.ok) openLead(sponsorId, saved.registrationId, !saved.already);
    else setResult({ kind: 'message', tone: 'error', text: saved.message });
  }

  const title =
    mode === 'lead'
      ? stand
        ? `Scan a badge · ${stand.name}`
        : 'Scan a badge'
      : mode === 'booth' || !contactSharingEnabled
        ? 'Stamp my passport'
        : 'Scan a contact';
  const cameraReady = Platform.OS !== 'web' && permission?.granted;

  return (
    <View style={{ flex: 1, backgroundColor: CameraChrome.background }}>
      {cameraReady ? (
        <CameraView
          style={{ flex: 1 }}
          facing="back"
          barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
          onBarcodeScanned={result || busy ? undefined : onBarcode}
          accessibilityLabel="Camera viewfinder"
        />
      ) : (
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: Spacing.lg, gap: Spacing.md }}>
          {Platform.OS === 'web' ? (
            <Text style={{ color: CameraChrome.text, textAlign: 'center' }}>Scanning works in the KGC app on a phone.</Text>
          ) : permission && !permission.granted ? (
            <>
              <Text style={{ color: CameraChrome.text, textAlign: 'center' }}>
                KGC needs the camera to read QR codes.
              </Text>
              {permission.canAskAgain ? (
                <Button label="Allow camera" icon="camera" onPress={() => void requestPermission()} />
              ) : (
                <Button label="Open Settings" onPress={() => void Linking.openSettings()} />
              )}
            </>
          ) : (
            <ActivityIndicator color={CameraChrome.text} />
          )}
        </View>
      )}

      {/* Header over the camera: close on the left, what this scan is for in the middle. */}
      <View
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          right: 0,
          paddingTop: insets.top + Spacing.xs,
          paddingHorizontal: Spacing.md,
          paddingBottom: Spacing.sm,
          flexDirection: 'row',
          alignItems: 'center',
          gap: Spacing.sm,
          backgroundColor: CameraChrome.overlay,
        }}>
        <Pressable
          onPress={() => router.back()}
          accessibilityRole="button"
          accessibilityLabel="Close"
          hitSlop={12}
          style={({ pressed }) => ({ opacity: pressed ? 0.5 : 1, padding: 4 })}>
          <Icon name="xmark" size={20} color={CameraChrome.text} />
        </Pressable>
        <Text variant="heading" numberOfLines={1} style={{ color: CameraChrome.text, flex: 1, textAlign: 'center' }} accessibilityRole="header">
          {title}
        </Text>
        <View style={{ width: 28 }} />
      </View>

      {/* The panel under the viewfinder: what to point at, then the answer. */}
      <View
        style={{
          position: 'absolute',
          left: 0,
          right: 0,
          bottom: 0,
          paddingBottom: insets.bottom + Spacing.md,
          paddingTop: Spacing.md,
          paddingHorizontal: Spacing.md,
          backgroundColor: colors.background,
          borderTopLeftRadius: Radius.xl,
          borderTopRightRadius: Radius.xl,
          borderTopWidth: HAIRLINE,
          borderColor: colors.hairline,
          maxHeight: '70%',
        }}>
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: Spacing.md }}>
          {busy && !result ? (
            <View style={{ flexDirection: 'row', gap: Spacing.sm, alignItems: 'center' }}>
              <ActivityIndicator />
              <Text tone="secondary">Checking the code</Text>
            </View>
          ) : result ? (
            <ResultPanel
              result={result}
              busy={busy}
              standName={stand?.name ?? 'this stand'}
              onAgree={agree}
              onAgain={again}
            />
          ) : (
            <>
              <Text variant="callout" tone="secondary">
                {mode === 'lead'
                  ? 'Point the camera at the QR on the attendee’s badge or in their app.'
                  : mode === 'booth'
                    ? 'Point the camera at the passport QR at the stand, or type the code printed under it.'
                    : contactSharingEnabled
                      ? 'Point the camera at the contact code in their KGC app, under My badge, Connect. Booth passport codes work here too.'
                      : 'Contact sharing is off. Booth passport codes still work here.'}
              </Text>
              {mode === 'lead' || mode === 'booth' ? (
                <View style={{ flexDirection: 'row', gap: Spacing.sm, alignItems: 'center' }}>
                  <TextInput
                    value={typed}
                    onChangeText={setTyped}
                    placeholder="Or type the code"
                    placeholderTextColor={colors.textTertiary}
                    autoCapitalize="characters"
                    autoCorrect={false}
                    accessibilityLabel={mode === 'booth' ? 'Booth code' : 'Badge code'}
                    returnKeyType="go"
                    onSubmitEditing={() => typed.trim() && void handle(typed)}
                    style={{
                      flex: 1,
                      minHeight: 44,
                      paddingHorizontal: Spacing.md,
                      borderRadius: Radius.button,
                      backgroundColor: colors.fill,
                      color: colors.text,
                      fontSize: 16,
                    }}
                  />
                  <Button label="Look up" variant="secondary" disabled={!typed.trim()} onPress={() => void handle(typed)} />
                </View>
              ) : !contactSharingEnabled ? null : (
                <Button
                  label="Show my code instead"
                  icon="qrcode"
                  variant="secondary"
                  onPress={() => router.replace({ pathname: '/me/badge', params: { show: 'connect' } })}
                />
              )}
            </>
          )}
        </ScrollView>
      </View>
    </View>
  );
}

function openLead(sponsorId: string, registrationId: string, fresh = false) {
  router.replace({
    pathname: '/me/lead/[id]',
    params: { id: registrationId, sponsorId, ...(fresh ? { fresh: '1' } : {}) },
  });
}

function ResultPanel({
  result,
  busy,
  standName,
  onAgree,
  onAgain,
}: {
  result: Result;
  busy: boolean;
  standName: string;
  onAgree: (code: string) => void;
  onAgain: () => void;
}) {
  const colors = useTheme();

  if (result.kind === 'consent') {
    const a = result.scan.attendee;
    return (
      <View style={{ gap: Spacing.md }}>
        <Text variant="label" tone="tint">
          HAND THE PHONE TO {a.name.toUpperCase()}
        </Text>
        <View style={{ gap: 2 }}>
          <Text variant="title3">{a.name}</Text>
          {a.title || a.company ? (
            <Text tone="secondary">{[a.title, a.company].filter(Boolean).join(', ')}</Text>
          ) : null}
          {a.email || a.emailHint ? <Text tone="secondary">{a.email || a.emailHint}</Text> : null}
        </View>
        <View style={{ padding: Spacing.md, borderRadius: Radius.lg, backgroundColor: colors.accentSoft }}>
          <Text variant="callout">{result.scan.wording}</Text>
        </View>
        <Button label="I agree" busy={busy} onPress={() => onAgree(result.code)} accessibilityLabel={`I agree to share my details with ${standName}`} />
        <Button label="No thanks" variant="text" onPress={onAgain} />
      </View>
    );
  }

  if (result.kind === 'stamp') {
    return (
      <View style={{ gap: Spacing.md }}>
        <View style={{ flexDirection: 'row', gap: Spacing.sm, alignItems: 'flex-start' }}>
          <Icon name="checkmark.circle.fill" size={20} color={colors.success} />
          <Text variant="callout" style={{ flex: 1 }} accessibilityLiveRegion="polite">
            {result.already
              ? `Your passport already has ${result.boothName}.`
              : `Stamped. ${result.boothName} is in your passport.`}
          </Text>
        </View>
        <View style={{ flexDirection: 'row', gap: Spacing.sm }}>
          <Button label="Scan another" variant="secondary" onPress={onAgain} style={{ flex: 1 }} />
          <Button label="My passport" onPress={() => router.replace('/people/sponsors')} style={{ flex: 1 }} />
        </View>
      </View>
    );
  }

  if (result.kind === 'message') {
    return (
      <View style={{ gap: Spacing.md }}>
        <View style={{ flexDirection: 'row', gap: Spacing.sm, alignItems: 'flex-start' }}>
          <Icon name={result.tone === 'ok' ? 'checkmark.circle.fill' : 'exclamationmark.triangle'} size={20} color={result.tone === 'ok' ? colors.success : colors.danger} />
          <Text variant="callout" style={{ flex: 1 }} accessibilityLiveRegion="polite">
            {result.text}
          </Text>
        </View>
        <Button label="Scan again" variant="secondary" onPress={onAgain} />
      </View>
    );
  }

  const o = result.outcome;
  const text =
    o.kind === 'sent'
      ? 'Request sent. You will see their details in My contacts once they accept.'
      : o.kind === 'connected'
        ? `You are connected${o.name ? ` with ${o.name}` : ''}. They are in My contacts.`
        : o.kind === 'already-sent'
          ? 'You already asked. Waiting for them to accept.'
          : o.kind === 'already-connected'
            ? `You are already connected${o.name ? ` with ${o.name}` : ''}.`
            : o.kind === 'self'
              ? 'That is your own code.'
              : o.message;
  const good = o.kind === 'sent' || o.kind === 'connected' || o.kind === 'already-connected' || o.kind === 'already-sent';
  return (
    <View style={{ gap: Spacing.md }}>
      <View style={{ flexDirection: 'row', gap: Spacing.sm, alignItems: 'flex-start' }}>
        <Icon name={good ? 'checkmark.circle.fill' : 'exclamationmark.triangle'} size={20} color={good ? colors.success : colors.danger} />
        <Text variant="callout" style={{ flex: 1 }} accessibilityLiveRegion="polite">
          {text}
        </Text>
      </View>
      <View style={{ flexDirection: 'row', gap: Spacing.sm }}>
        <Button label="Scan another" variant="secondary" onPress={onAgain} style={{ flex: 1 }} />
        <Button label="My contacts" onPress={() => router.replace('/me/contacts')} style={{ flex: 1 }} />
      </View>
    </View>
  );
}

import { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Platform,
  ScrollView,
  useWindowDimensions,
  View,
} from 'react-native';

import { useLocalSearchParams } from 'expo-router';

import { Button } from '@/components/button';
import { useAppAccess } from '@/lib/data/app-access';
import { ConnectCard } from '@/components/connect-card';
import { SegmentedControl } from '@/components/segmented-control';
import { PushedHeader } from '@/components/pushed-header';
import { Text } from '@/components/text';
import { QrCode } from '@/components/qr-code';
import { HAIRLINE, Layout, Radius, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useEventSettings } from '@/lib/data/event-settings';
import { useAuth } from '@/lib/auth/auth-provider';
import { useCanLinkTicket } from '@/lib/auth/apple';
import { useRouter } from 'expo-router';
import { type Badge, badgeIsScannable, badgePayload, useBadge, useCheckInStatus } from '@/lib/data/badge';

/**
 * My badge — the QR the door scans.
 *
 * This is the one screen in the app that has to work standing in a queue, in a
 * basement, on a phone at 4% battery, held out at arm's length to a handheld
 * reader. Everything below is in service of that and of nothing else.
 *
 * ## What the QR contains
 *
 * The registration's `qrSecret`, alone. The reasoning, the alternatives that were
 * rejected, and the threat that decision accepts are written out in full at the
 * top of `app/src/lib/data/badge.ts` — the short version is that a photograph of
 * this screen reveals nothing about who the badge belongs to, but it *is* a
 * bearer credential for attendance, and that trade is made knowingly in exchange
 * for a badge that works with no network.
 *
 * ## Why it is laid out the way it is
 *
 *   · **The plate is white and always white**, in dark mode too. A QR is a
 *     machine-readable target, not a UI element: readers expect dark-on-light and
 *     a theme-inverted symbol does not scan. The plate is `logoPlate`, the one
 *     colour that is white in both schemes, and the symbol is drawn black on it.
 *   · **The symbol fills the width.** A version 3 symbol is 29 modules across, so
 *     a 320pt plate gives ~8.6pt per module — comfortably above the ~4pt where
 *     phone-screen QRs start failing at arm's length under hall lighting.
 *   · **Screen brightness is raised while the screen is open** and put back on
 *     leaving. Auto-brightness in a dim hall drives a phone down to a level a
 *     reader cannot see through, and no amount of white plate fixes that.
 *   · **The screen is kept awake.** An auto-lock at the front of the queue is the
 *     single most likely way this fails in practice.
 *   · **No claim code.** The owner took it off every ticket and badge on
 *     2026-09-26. If the screen or the reader fails, the desk finds the attendee
 *     by name or email.
 *   · **Every ticket the address holds, one card each** (T212). An address can
 *     hold its own ticket and be listed on a colleague's purchase too. Each is a
 *     separate admission with its own QR and its own check-in.
 */
export default function BadgeScreen() {
  const colors = useTheme();
  const { user } = useAuth();
  const canLink = useCanLinkTicket(user);
  const { width } = useWindowDimensions();
  const { badges, loading, error, retry } = useBadge();
  // T563: the connect QR is a second, separate code on its own tab, so a
  // reader at the door never sees it and a contact scanner never sees the badge.
  const { show } = useLocalSearchParams<{ show?: string }>();
  const [pickedTab, setTab] = useState(show === 'connect' ? 1 : 0);
  useEffect(() => {
    if (show === 'connect') setTab(1);
  }, [show]);
  // T599: with contact sharing off there is no Connect code to show, so the
  // screen is the check-in badge alone, whatever link opened it.
  const { contactSharingEnabled } = useAppAccess();
  const tab = contactSharingEnabled ? pickedTab : 0;

  const brightness = useMaxBrightness(badges.length > 0 || tab === 1);
  useKeepScreenAwake(badges.length > 0 || tab === 1);

  // The symbol spans the screen less the screen gutters, the card's padding
  // and the plate's own, so the plate sits inside the card rather than past
  // its edges. Capped so it does not become absurd on a tablet or in a desktop
  // browser window.
  const plate = Math.min(width - Layout.cardGutter * 2 - Spacing.md * 2 - Spacing.sm * 2, 380);

  return (
    <>
      {/* The Me stack hides headers unless a screen asks for one, so without
          this the badge had no back button: swipe-back was the only way off. */}
      <PushedHeader title="My badge" backTitle="Me" backHref="/me" />
      <ScrollView
        style={{ flex: 1, backgroundColor: colors.background }}
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={{
          paddingHorizontal: Layout.cardGutter,
          paddingTop: Spacing.sm,
          paddingBottom: Spacing.xxl,
          gap: Spacing.md,
        }}>
        <Text
          variant="title"
          accessibilityRole="header"
          style={{ paddingHorizontal: Layout.titleGutter - Layout.cardGutter }}>
          My badge
        </Text>
        {contactSharingEnabled ? (
          <SegmentedControl
            options={['Check in', 'Connect']}
            value={tab}
            onChange={setTab}
            label="Which code"
          />
        ) : null}
        {tab === 1 ? (
          <ConnectCard plate={plate} />
        ) : loading ? (
          <View style={{ paddingVertical: Spacing.xxl, alignItems: 'center', gap: Spacing.md }}>
            <ActivityIndicator />
            <Text tone="secondary">Finding your ticket…</Text>
          </View>
        ) : badges.length === 0 ? (
          error ? (
            <BadgeUnavailable onRetry={retry} />
          ) : (
            <NoTicket email={user?.email ?? null} canLink={canLink} />
          )
        ) : (
          <>
            {badges.length > 1 ? (
              <Text
                variant="callout"
                tone="secondary"
                style={{ paddingHorizontal: Layout.titleGutter - Layout.cardGutter }}>
                You have {badges.length} tickets.
              </Text>
            ) : null}

            {badges.map((badge) => (
              <BadgeCard key={badge.registrationId} badge={badge} plate={plate} />
            ))}

            <Text
              variant="subhead"
              tone="secondary"
              style={{ paddingHorizontal: Layout.titleGutter - Layout.cardGutter }}>
              Do not share a photo of this code.
              {'\n\n'}
              If the desk says you are already checked in and you are not, someone else used your
              code. Tell the desk and they will issue a new one.
              {brightness === 'unavailable' ? '\n\nTurn your screen brightness up.' : ''}
            </Text>
          </>
        )}
      </ScrollView>
    </>
  );
}

/** One ticket: who it is for, its QR, and whether it has been checked in. */
function BadgeCard({ badge, plate }: { badge: Badge; plate: number }) {
  const colors = useTheme();
  const { event } = useEventSettings();
  const checkIn = useCheckInStatus(badge.registrationId);

  return (
    <View style={{ gap: Spacing.md }}>
      <View
        style={{
          backgroundColor: colors.surface,
          borderRadius: Radius.lg,
          borderWidth: HAIRLINE,
          borderColor: colors.hairline,
          padding: Spacing.md,
          alignItems: 'center',
          gap: Spacing.sm,
        }}>
        {badge.category ? (
          <Text variant="label" tone="teal" style={{ textAlign: 'center' }}>
            {sentenceCase(badge.category)}
          </Text>
        ) : null}
        <Text variant="title2" style={{ textAlign: 'center' }}>
          {badge.name}
        </Text>
        <Text variant="callout" tone="secondary" style={{ textAlign: 'center', marginBottom: Spacing.sm }}>
          {badge.ticketType ?? 'Ticket'}, {event.name}
        </Text>

        {badgeIsScannable(badge) ? (
          <View
            // The white surround is part of the target, not decoration: it is
            // the quiet zone's backing, and a QR abutting a coloured card is a
            // QR many readers will not lock onto.
            style={{
              backgroundColor: colors.logoPlate,
              borderRadius: Radius.md,
              padding: Spacing.sm,
            }}>
            <QrCode
              value={badgePayload(badge)}
              size={plate}
              accessibilityLabel={`Check-in QR code for ${badge.name}`}
            />
          </View>
        ) : (
          <CancelledTicket status={badge.status} />
        )}
      </View>

      {/* A cancelled ticket has no QR, so "show the QR above" would be wrong. */}
      {badgeIsScannable(badge) ? (
        <CheckInBanner
          known={checkIn.known}
          checkedInAt={checkIn.checkedInAt}
          loading={checkIn.loading}
        />
      ) : null}
    </View>
  );
}

/**
 * The check-in state.
 *
 * Three states, not two. "Not checked in" and "we could not find out" are
 * different sentences, and the second one is said out loud rather than being
 * quietly rendered as the first — a badge that claims to know something it cannot
 * see is the failure mode this repo has a documented habit of.
 */
function CheckInBanner({
  known,
  checkedInAt,
  loading,
}: {
  known: boolean;
  checkedInAt: Date | null;
  loading: boolean;
}) {
  const colors = useTheme();

  // Always a surface card. The checked-in state used to be white text on
  // `success`, which in dark mode is a light green that white text fails on;
  // the state now shows in the label's colour instead.
  const { ink, label, detail } = !known
    ? {
        ink: colors.textSecondary,
        label: loading ? 'Checking…' : 'Check-in status unavailable',
        detail: loading
          ? 'Checking with the desk.'
          : 'Needs a connection. The QR code still works.',
      }
    : checkedInAt
      ? {
          ink: colors.success,
          label: 'Checked in',
          detail: `At ${checkedInAt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} on ${checkedInAt.toLocaleDateString([], { weekday: 'long' })}.`,
        }
      : {
          ink: colors.text,
          label: 'Not checked in yet',
          detail: 'Show this code at the desk.',
        };

  return (
    <View
      accessibilityLiveRegion="polite"
      style={{
        backgroundColor: colors.surface,
        borderRadius: Radius.lg,
        borderWidth: HAIRLINE,
        borderColor: colors.hairline,
        padding: Spacing.md,
        gap: Spacing.xs,
      }}>
      <Text variant="heading" style={{ color: ink }}>
        {label}
      </Text>
      <Text variant="subhead" tone="secondary">
        {detail}
      </Text>
    </View>
  );
}

function CancelledTicket({ status }: { status: string }) {
  const colors = useTheme();
  return (
    <View
      style={{
        backgroundColor: colors.accentSoft,
        borderRadius: Radius.md,
        padding: Spacing.md,
        gap: Spacing.xs,
      }}>
      <Text variant="heading">No badge for this ticket</Text>
      <Text variant="callout" tone="secondary">
        This registration is {status}. Ask at the registration desk.
      </Text>
    </View>
  );
}

/**
 * The badge could not be loaded and there is no cached copy to fall back on.
 *
 * Deliberately does not say "you have no ticket" — that is a different state with
 * its own component below, and confusing the two would tell a paying attendee at
 * a door that their registration does not exist. It says what is true: we could
 * not read it, here is what to do instead.
 *
 * ⚠️ It also does not say the ticket is fine, which it said until this screen was
 * driven against a cancelled registration. A cancelled ticket is refused by the
 * rules and lands here, so "your ticket is fine" was the first thing the app told
 * somebody whose ticket had just been withdrawn. The read failing is all this
 * screen knows; the desk is where the reason is.
 */
function BadgeUnavailable({ onRetry }: { onRetry: () => void }) {
  const colors = useTheme();
  return (
    <View
      style={{
        backgroundColor: colors.surface,
        borderRadius: Radius.lg,
        borderWidth: HAIRLINE,
        borderColor: colors.hairline,
        padding: Spacing.md,
        gap: Spacing.sm,
      }}>
      <Text variant="heading">Could not load your badge</Text>
      <Text variant="callout" tone="secondary">
        The registration desk can find you by name or email.
      </Text>
      <Button
        variant="secondary"
        label="Try again"
        accessibilityLabel="Try loading your badge again"
        onPress={onRetry}
      />
    </View>
  );
}

/**
 * No registration for this account.
 *
 * Worth its own state rather than an error: the most common cause by far is
 * signing in with a different address from the one the ticket was bought with,
 * which the website's confirmation page warns about in as many words.
 */
function NoTicket({ email, canLink }: { email: string | null; canLink: boolean }) {
  const colors = useTheme();
  const router = useRouter();
  return (
    <View
      style={{
        backgroundColor: colors.surface,
        borderRadius: Radius.lg,
        borderWidth: HAIRLINE,
        borderColor: colors.hairline,
        padding: Spacing.md,
        gap: Spacing.sm,
      }}>
      <Text variant="heading">No ticket on this account</Text>
      <Text variant="callout" tone="secondary">
        No ticket matches {email ?? 'this email'}. Sign in with the email you bought it with, or
        ask the registration desk.
      </Text>
      {/* Signed in with Apple, maybe behind Hide My Email (T553). */}
      {canLink ? (
        <Button
          variant="secondary"
          label="Have a ticket under another email? Link it"
          onPress={() => router.push('/me/link-ticket')}
        />
      ) : null}
    </View>
  );
}

/**
 * The category as the organizer typed it, with a capital first letter. Only a
 * name typed entirely in capitals ("SPEAKER") is lowered, and a short one is
 * taken to be an acronym ("VIP") and left alone; anything in mixed case may
 * carry a proper noun and is not touched.
 */
function sentenceCase(text: string): string {
  const t = text.trim();
  const shouting = t === t.toUpperCase() && t !== t.toLowerCase();
  if (shouting && t.length > 4) return t.charAt(0) + t.slice(1).toLowerCase();
  return t.charAt(0).toUpperCase() + t.slice(1);
}

type BrightnessState = 'idle' | 'raised' | 'unavailable';

/**
 * Raise the screen to full while the badge is showing, and put it back after.
 *
 * A phone on auto-brightness in a dim hall sits far below what a handheld reader
 * can see through, and a white plate does not change how much light the backlight
 * is emitting. This is the difference between a badge that scans first time and
 * one the attendee has to apologise for.
 *
 * `expo-brightness` is an Expo SDK module, so it is present in Expo Go — but the
 * permission can be refused, the web build has no such API at all, and a future
 * SDK could move it. Every call is therefore guarded and failure is *reported to
 * the caller* rather than swallowed, so the screen can tell the attendee to turn
 * the brightness up by hand instead of silently promising something it did not do.
 */
function useMaxBrightness(active: boolean): BrightnessState {
  const [state, setState] = useState<BrightnessState>('idle');

  useEffect(() => {
    if (!active) return;
    // There is no screen brightness to set in a browser, and pretending
    // otherwise would put a false reassurance on the web preview.
    if (Platform.OS === 'web') {
      setState('unavailable');
      return;
    }

    let restore: (() => void) | undefined;
    let cancelled = false;

    void (async () => {
      try {
        const Brightness = await import('expo-brightness');
        const previous = await Brightness.getBrightnessAsync();
        if (cancelled) return;
        // `setBrightnessAsync` affects this app only and is reverted by the OS
        // when the app backgrounds, which is the behaviour we want — it must not
        // leave the phone at full brightness for the rest of the day.
        await Brightness.setBrightnessAsync(1);
        if (cancelled) return;
        setState('raised');
        restore = () => {
          void Brightness.setBrightnessAsync(previous).catch(() => {
            // Nothing useful to do: the OS restores it on background anyway.
          });
        };
      } catch (e) {
        if (cancelled) return;
        console.warn('[badge] could not raise the screen brightness:', (e as Error).message);
        setState('unavailable');
      }
    })();

    return () => {
      cancelled = true;
      restore?.();
    };
  }, [active]);

  return state;
}

/**
 * Keep the screen from locking while the badge is open.
 *
 * An auto-lock at the front of the queue is the most likely way this screen
 * fails in practice, and it fails at the exact moment it is being watched.
 * Guarded like the brightness call, and silent when unavailable: unlike
 * brightness there is nothing useful to tell the attendee, because the recovery
 * — tap the screen — is what they would do anyway.
 */
function useKeepScreenAwake(active: boolean) {
  useEffect(() => {
    if (!active || Platform.OS === 'web') return;
    const tag = 'kgc-badge';
    let released = false;

    void (async () => {
      try {
        const KeepAwake = await import('expo-keep-awake');
        await KeepAwake.activateKeepAwakeAsync(tag);
        if (released) void KeepAwake.deactivateKeepAwake(tag);
      } catch (e) {
        console.warn('[badge] could not keep the screen awake:', (e as Error).message);
      }
    })();

    return () => {
      released = true;
      void import('expo-keep-awake')
        .then((KeepAwake) => KeepAwake.deactivateKeepAwake(tag))
        .catch(() => {
          // Already released, or never acquired. Either way there is nothing to
          // undo and nothing worth logging on the way off a screen.
        });
    };
  }, [active]);
}

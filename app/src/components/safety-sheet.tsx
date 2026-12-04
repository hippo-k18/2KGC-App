import { useState } from 'react';
import { Modal, Pressable, StyleSheet, TextInput, View } from 'react-native';

import {
  REPORT_NOTE_MAX,
  REPORT_REASONS,
  type ReportReason,
  type ReportTarget,
} from '@kgc/shared';

import { DismissKeyboard } from '@/components/dismiss-keyboard';
import { Icon } from '@/components/icon';
import { Text } from '@/components/text';
import { HAIRLINE, HIT_TARGET, Radius, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useAuth } from '@/lib/auth/auth-provider';
import { useEventSettings } from '@/lib/data/event-settings';
import { blockUser, fileReport, unblockUser, useBlocked } from '@/lib/data/safety';
import { contactAddress } from '@/lib/legal';

/**
 * The "…" on a post, a reply, a conversation or a profile, and the sheet it
 * opens: Report, and Block or Unblock the person who wrote it.
 *
 * One component for every surface, so the reasons, the wording and what a
 * block does are the same wherever someone meets them. A `Modal` rather than
 * `Alert`: `Alert` does nothing on web and Android shows at most three buttons.
 *
 * The backdrop is a sibling behind the sheet, not its parent. Wrapped in an
 * accessible "Close" button, the whole sheet was one element on iOS, so
 * VoiceOver could not reach Report, Block, the reasons or Send (T230).
 */
export function SafetyMenu({
  target,
  authorId,
  authorName,
  subject,
  canBlock = true,
  photoUid,
}: {
  target: ReportTarget;
  /** Who wrote it. Absent or me: no Block option, and no report of my own words. */
  authorId?: string;
  authorName?: string;
  /** "this post", "this reply", "this conversation", "this profile". */
  subject: string;
  /** False for a deleted account: it can still be reported, but there is nobody to block. */
  canBlock?: boolean;
  /**
   * On a profile with a photo: whose photo, for a separate "Report photo"
   * (T496). The organizers can take the photo down and leave the profile.
   */
  photoUid?: string;
}) {
  const colors = useTheme();
  const { user } = useAuth();
  const [open, setOpen] = useState(false);

  if (!user || (authorId && authorId === user.uid)) return null;

  return (
    <>
      <Pressable
        onPress={() => setOpen(true)}
        accessibilityRole="button"
        accessibilityLabel={`More options for ${subject}`}
        hitSlop={10}
        style={{ minWidth: HIT_TARGET, minHeight: HIT_TARGET, alignItems: 'center', justifyContent: 'center' }}>
        <Icon name="ellipsis" size={20} color={colors.textSecondary} />
      </Pressable>
      {open ? (
        <SafetySheet
          me={user.uid}
          target={target}
          authorId={authorId}
          authorName={authorName}
          subject={subject}
          canBlock={canBlock && Boolean(authorId)}
          photoUid={photoUid}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </>
  );
}

type Step = 'menu' | 'report' | 'block' | 'done';

function SafetySheet({
  me,
  target,
  authorId,
  authorName,
  subject,
  canBlock,
  photoUid,
  onClose,
}: {
  me: string;
  target: ReportTarget;
  authorId?: string;
  authorName?: string;
  subject: string;
  canBlock: boolean;
  photoUid?: string;
  onClose: () => void;
}) {
  const colors = useTheme();
  const { branding } = useEventSettings();
  const { blocked } = useBlocked();
  const [step, setStep] = useState<Step>('menu');
  const [reason, setReason] = useState<ReportReason | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<{ title: string; body: string } | null>(null);
  // What the report step is about: the thing this menu is on, or its photo.
  const [reporting, setReporting] = useState<{ target: ReportTarget; subject: string }>({ target, subject });

  const who = authorName || 'this person';
  const isBlocked = Boolean(authorId && blocked.has(authorId));

  async function sendReport() {
    if (!reason) return;
    setBusy(true);
    const res = await fileReport({
      reporterId: me,
      target: reporting.target,
      reason,
      note,
      targetAuthorId: authorId,
    });
    setBusy(false);
    setOutcome(
      res.ok
        ? {
            title: 'Thanks for telling us',
            body: 'The organizers will look at it.',
          }
        : {
            title: 'Not sent',
            body: `If you reported ${reporting.subject} before, the organizers already have it. Otherwise write to ${contactAddress(branding.supportEmail)}.`,
          },
    );
    setStep('done');
  }

  async function toggleBlock() {
    if (!authorId || !canBlock) return;
    setBusy(true);
    const res = isBlocked ? await unblockUser(me, authorId) : await blockUser(me, authorId);
    setBusy(false);
    setOutcome(
      res.ok
        ? isBlocked
          ? { title: `${who} is unblocked`, body: 'Their posts and messages show again.' }
          : {
              title: `${who} is blocked`,
              body: "They aren't told. Unblock them from their profile.",
            }
        : { title: 'That did not work', body: 'Check your connection.' },
    );
    setStep('done');
  }

  // The menu's rows, separated by inset hairlines like any grouped list.
  const row = (
    label: string,
    onPress: () => void,
    tone: 'primary' | 'danger' | 'tint' = 'primary',
    last = false,
  ) => (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      style={({ pressed }) => ({
        minHeight: 52,
        justifyContent: 'center',
        backgroundColor: pressed ? colors.surfacePressed : 'transparent',
      })}>
      <Text tone={tone} style={{ paddingHorizontal: 20, paddingVertical: 12 }}>
        {label}
      </Text>
      {!last ? (
        <View
          style={{
            position: 'absolute',
            left: 20,
            right: 0,
            bottom: 0,
            height: HAIRLINE,
            backgroundColor: colors.hairline,
          }}
        />
      ) : null}
    </Pressable>
  );

  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose}>
      <View style={{ flex: 1, justifyContent: 'flex-end' }}>
        {/* Tap outside to close. Not an accessibility element: every step has
            its own Cancel or Done, and VoiceOver's escape gesture closes too. */}
        <Pressable
          onPress={onClose}
          accessible={false}
          importantForAccessibility="no-hide-descendants"
          style={[StyleSheet.absoluteFill, { backgroundColor: colors.scrim }]}
        />
        <View
          accessibilityViewIsModal
          onAccessibilityEscape={onClose}
          style={{
            backgroundColor: colors.surface,
            borderTopLeftRadius: Radius.xl,
            borderTopRightRadius: Radius.xl,
            paddingTop: Spacing.sm,
            paddingBottom: Spacing.xl,
            gap: Spacing.sm,
          }}>
          {step === 'menu' ? (
            <>
              {row(`Report ${subject}`, () => {
                setReporting({ target, subject });
                setStep('report');
              }, 'danger')}
              {photoUid
                ? row('Report photo', () => {
                    setReporting({ target: { type: 'photo', uid: photoUid }, subject: 'this photo' });
                    setStep('report');
                  }, 'danger')
                : null}
              {canBlock ? row(isBlocked ? `Unblock ${who}` : `Block ${who}`, () => setStep('block'), 'danger') : null}
              {row('Cancel', onClose, 'tint', true)}
            </>
          ) : null}

          {step === 'report' ? (
            // The app-wide keyboard dismiss does not reach into a Modal.
            <DismissKeyboard style={{ flex: 0, paddingHorizontal: 20, paddingTop: Spacing.sm, gap: Spacing.sm }}>
              <Text variant="title3" accessibilityRole="header">
                Report {reporting.subject}
              </Text>
              <Text variant="callout" tone="secondary">
                {authorName
                  ? `Only the organizers see reports. ${authorName} isn't told who sent it.`
                  : 'Only the organizers see reports.'}
              </Text>
              <View accessibilityRole="radiogroup" style={{ gap: 2 }}>
                {REPORT_REASONS.map((r) => {
                  const on = reason === r.id;
                  return (
                    <Pressable
                      key={r.id}
                      onPress={() => setReason(r.id)}
                      accessibilityRole="radio"
                      accessibilityState={{ checked: on }}
                      style={{ minHeight: HIT_TARGET, flexDirection: 'row', alignItems: 'center', gap: Spacing.sm }}>
                      <View
                        style={{
                          width: 20,
                          height: 20,
                          borderRadius: 10,
                          borderWidth: 2,
                          borderColor: on ? colors.tint : colors.border,
                          backgroundColor: on ? colors.tint : 'transparent',
                        }}
                      />
                      <Text style={{ flex: 1 }}>{r.label}</Text>
                    </Pressable>
                  );
                })}
              </View>
              <TextInput
                value={note}
                onChangeText={setNote}
                placeholder="Note (optional)"
                placeholderTextColor={colors.textTertiary}
                maxLength={REPORT_NOTE_MAX}
                multiline
                accessibilityLabel="Note for the organizers"
                style={{
                  backgroundColor: colors.surface,
                  borderWidth: HAIRLINE,
                  borderColor: colors.border,
                  borderRadius: Radius.button,
                  paddingHorizontal: 14,
                  paddingVertical: 12,
                  minHeight: 72,
                  fontSize: 16,
                  color: colors.text,
                  textAlignVertical: 'top',
                }}
              />
              <View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: Spacing.lg }}>
                <Pressable onPress={onClose} accessibilityRole="button" style={{ minHeight: HIT_TARGET, justifyContent: 'center' }}>
                  <Text tone="secondary">Cancel</Text>
                </Pressable>
                <Pressable
                  onPress={sendReport}
                  disabled={!reason || busy}
                  accessibilityRole="button"
                  accessibilityState={{ disabled: !reason || busy }}
                  style={{ minHeight: HIT_TARGET, justifyContent: 'center', opacity: reason && !busy ? 1 : 0.4 }}>
                  <Text variant="heading" tone="danger">
                    {busy ? 'Sending…' : 'Send report'}
                  </Text>
                </Pressable>
              </View>
            </DismissKeyboard>
          ) : null}

          {step === 'block' ? (
            <View style={{ paddingHorizontal: 20, paddingTop: Spacing.sm, gap: Spacing.sm }}>
              <Text variant="title3" accessibilityRole="header">
                {isBlocked ? `Unblock ${who}?` : `Block ${who}?`}
              </Text>
              <Text variant="callout" tone="secondary">
                {isBlocked
                  ? 'Their posts and messages will show again.'
                  : "You won't see their posts or messages, and neither of you can message the other. They aren't told."}
              </Text>
              <View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: Spacing.lg }}>
                <Pressable onPress={onClose} accessibilityRole="button" style={{ minHeight: HIT_TARGET, justifyContent: 'center' }}>
                  <Text tone="secondary">Cancel</Text>
                </Pressable>
                <Pressable
                  onPress={toggleBlock}
                  disabled={busy}
                  accessibilityRole="button"
                  style={{ minHeight: HIT_TARGET, justifyContent: 'center', opacity: busy ? 0.4 : 1 }}>
                  <Text variant="heading" tone="danger">
                    {isBlocked ? 'Unblock' : 'Block'}
                  </Text>
                </Pressable>
              </View>
            </View>
          ) : null}

          {step === 'done' && outcome ? (
            <View style={{ paddingHorizontal: 20, paddingTop: Spacing.sm, gap: Spacing.sm }}>
              <Text variant="title3" accessibilityRole="header">
                {outcome.title}
              </Text>
              <Text variant="callout" tone="secondary">
                {outcome.body}
              </Text>
              <Pressable
                onPress={onClose}
                accessibilityRole="button"
                style={{ minHeight: HIT_TARGET, justifyContent: 'center', alignSelf: 'flex-end' }}>
                <Text variant="heading" tone="tint">
                  Done
                </Text>
              </Pressable>
            </View>
          ) : null}
        </View>
      </View>
    </Modal>
  );
}

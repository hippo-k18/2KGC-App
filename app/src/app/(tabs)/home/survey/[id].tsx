import { useMemo, useState } from 'react';
import { Pressable, TextInput, View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';

import type { SurveyDoc } from '@kgc/shared';

import { DataError } from '@/components/data-error';
import { Button } from '@/components/button';
import { EmptyState } from '@/components/empty-state';
import { Icon } from '@/components/icon';
import { PushedHeader } from '@/components/pushed-header';
import { Screen } from '@/components/screen';
import { SkeletonBlock, SkeletonScreen } from '@/components/skeleton';
import { Text } from '@/components/text';
import { BUTTON_HEIGHT, HAIRLINE, Layout, Radius, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useAuth } from '@/lib/auth/auth-provider';
import { failureCode } from '@/lib/data/errors';
import {
  answeredCount,
  decodeMulti,
  encodeMulti,
  isOpen,
  missingRequired,
  RATING_MAX,
  useMySurveyResponse,
  useSubmitSurveyResponse,
  useSurvey,
  type Answers,
  type Survey,
} from '@/lib/data/surveys';

type Question = SurveyDoc['questions'][number];

const COMMENT_MIN_HEIGHT = 88;
const COMMENT_MAX_LENGTH = 1000;
/** Option and rating targets: past the 44pt minimum, as on a poll. */
const OPTION_MIN_HEIGHT = 48;
/** `Screen` pads at the 16pt card gutter; text adds this to sit on the 20pt title gutter. */
const TEXT_INSET = Layout.titleGutter - Layout.cardGutter;

/**
 * Answering one survey.
 *
 * ## Answering twice is refused by the rules, not by this screen
 *
 * `surveys/{id}/responses/{uid}` is keyed by uid and its `update` is closed, so
 * a second submission fails at the security boundary however it is issued. What
 * this screen does is read that document first and show the answers back
 * instead of the form — a courtesy, not the guarantee. The distinction matters
 * because the read can fail on its own: when it does, the form is still offered
 * and the message below says plainly that a refusal probably means the answer is
 * already recorded, rather than letting the attendee conclude the app is broken.
 * That is the wording `session-poll.tsx` settled on for the same situation.
 *
 * ## The question kinds are the console's four, and nothing more
 *
 * `rating`, `single`, `multi`, `text` — parsed out of the console's textarea in
 * `engagement/survey-actions.ts`. A rating is stored as a number 1–5, because
 * the console averages it and prints "out of 5"; a multi-select is stored as its
 * chosen labels joined with `"; "`, because the console splits stored answers on
 * `;` to build the distribution table. Both of those are the console's
 * arithmetic, not a shape invented here, and getting either wrong produces a
 * dashboard of zeros beside a response count that is not zero.
 */
export default function SurveyScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { survey, error, status, retry } = useSurvey(id);

  const header = <PushedHeader backTitle="Surveys" backHref="/home/surveys" />;
  const missing = status === 'ready' && !survey;

  if (error) {
    return (
      <>
        {header}
        <Screen grouped>
          <DataError error={error} subject="this survey" onRetry={retry} />
        </Screen>
      </>
    );
  }

  if (missing) {
    return (
      <>
        {header}
        <Screen grouped>
          <EmptyState
            icon="square.and.pencil"
            title="Survey not found"
            // Unpublishing is what removes a survey from the app — the rules
            // stop serving anything but `published` — so "withdrawn" is the
            // honest word rather than "deleted".
            message="This survey is no longer open."
          />
        </Screen>
      </>
    );
  }

  if (!survey) {
    return (
      <>
        {header}
        <Screen grouped>
          <SkeletonScreen
            label="this survey"
            slowNotice="Still loading. Check your connection.">
            <SkeletonBlock width="60%" height={26} />
            <SkeletonBlock height={70} radius={Radius.lg} />
            <SkeletonBlock height={70} radius={Radius.lg} />
            <SkeletonBlock height={BUTTON_HEIGHT} radius={Radius.button} />
          </SkeletonScreen>
        </Screen>
      </>
    );
  }

  return (
    <>
      {header}
      <SurveyForm survey={survey} />
    </>
  );
}

function SurveyForm({ survey }: { survey: Survey }) {
  const colors = useTheme();
  const { response, error: responseError } = useMySurveyResponse(survey.id);
  const submit = useSubmitSurveyResponse(survey);
  const { isDemo } = useAuth();

  const [answers, setAnswers] = useState<Answers>({});
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState(false);

  const open = isOpen(survey, new Date());
  const questions = survey.questions ?? [];
  // Either the response document that was read back, or the one just written —
  // the listener refreshes on its own, but not before the button has finished
  // animating, and a form that stays on screen for a second after a successful
  // submit invites a second tap the rules will refuse.
  const done = Boolean(response) || submitted;
  const shown = response?.answers ?? answers;

  const missing = useMemo(() => missingRequired(survey, answers), [survey, answers]);
  const answered = answeredCount(survey, answers);

  function set(questionId: string, value: string | number | undefined) {
    setAnswers((prev) => {
      const next = { ...prev };
      if (value === undefined || value === '') delete next[questionId];
      else next[questionId] = value;
      return next;
    });
  }

  // Nothing to send is not the same as a finished form. Every question the
  // console writes is optional, so without this an empty submission is
  // permitted — and because `update` is closed, that empty response is the one
  // the organizer gets, permanently, from somebody who meant to answer.
  const sendable = missing.length === 0 && answered > 0;

  async function send() {
    if (busy || !sendable) return;
    setBusy(true);
    setFailure(null);
    const result = await submit(answers);
    setBusy(false);
    if (result.ok) {
      setSubmitted(true);
      return;
    }
    // `permission-denied` usually means the response already exists and
    // `update` is closed, but it is also what a survey closed mid-answer
    // returns, so the line says "probably" rather than claiming it.
    setFailure(
      isDemo
        ? "The demo account can't send survey answers."
        : failureCode(result.error) === 'permission-denied'
          ? 'Not sent. You may have answered this survey already.'
          : 'Could not send your answers. Try again.',
    );
  }

  return (
    <Screen grouped avoidKeyboard contentStyle={{ paddingBottom: Spacing.xxl }}>
      {/* The screen pads at the card gutter; text blocks add the difference so
          the title and prompts sit on the 20pt title gutter. */}
      <View style={{ gap: 6, paddingHorizontal: TEXT_INSET, paddingTop: 6 }}>
        <Text variant="title" accessibilityRole="header">
          {survey.title}
        </Text>
        {survey.description ? (
          <Text variant="subhead" tone="secondary">
            {survey.description}
          </Text>
        ) : null}
      </View>

      {done ? (
        <View
          style={{
            backgroundColor: colors.accentSoft,
            borderRadius: Radius.lg,
            padding: Spacing.md,
            gap: 2,
          }}>
          <Text variant="heading">Answered</Text>
          <Text variant="subhead" tone="secondary">
            Answers cannot be changed.
          </Text>
        </View>
      ) : !open ? (
        <View
          style={{
            backgroundColor: colors.surface,
            borderRadius: Radius.lg,
            borderWidth: HAIRLINE,
            borderColor: colors.hairline,
            padding: Spacing.md,
            gap: 2,
          }}>
          <Text variant="heading">Closed</Text>
          <Text variant="subhead" tone="secondary">
            This survey is no longer taking answers.
          </Text>
        </View>
      ) : null}

      <View style={{ gap: Spacing.lg, paddingTop: Spacing.sm }}>
        {questions.map((q, i) => (
          <QuestionBlock
            key={q.id}
            index={i + 1}
            question={q}
            value={shown[q.id]}
            readOnly={done || !open}
            onChange={(v) => set(q.id, v)}
          />
        ))}
      </View>

      {!done && open && isDemo ? (
        // The rules refuse every survey answer from the shared demo login, so
        // say so up front rather than after a refused send (T483 finding 2).
        <Text variant="subhead" tone="secondary" style={{ paddingHorizontal: TEXT_INSET }}>
          The demo account can't send survey answers.
        </Text>
      ) : !done && open ? (
        <>
          <Button
            label={busy ? 'Sending…' : 'Send my answers'}
            onPress={send}
            disabled={busy || !sendable}
            accessibilityLabel={`Send my answers to ${survey.title}`}
            style={{ marginTop: Spacing.sm }}
          />

          {/* The count is the only thing on screen that says a partly-filled
              form is allowed. Every question the console writes is optional, so
              without it the button reads as refusing an incomplete form — and
              the sentence has to change again at zero, where the button really
              is refusing. */}
          <Text variant="caption" tone="tertiary" style={{ paddingHorizontal: TEXT_INSET }}>
            {missing.length
              ? `${missing.length} required question${missing.length === 1 ? '' : 's'} still to answer.`
              : answered === 0
                ? 'Answer at least one question.'
                : `${answered} of ${questions.length} answered. Answers cannot be changed after sending.`}
          </Text>
        </>
      ) : null}

      {failure ? (
        <Text
          variant="caption"
          tone="danger"
          accessibilityLiveRegion="polite"
          style={{ paddingHorizontal: TEXT_INSET }}>
          {failure}
        </Text>
      ) : null}

      {/* See the screen docblock: this read is how "you have already answered"
          is known, so a refusal has to be said out loud rather than silently
          re-offering the form. */}
      {responseError ? (
        <Text
          variant="caption"
          tone="danger"
          accessibilityLiveRegion="polite"
          style={{ paddingHorizontal: TEXT_INSET }}>
          Could not check whether you have already answered this (
          {failureCode(responseError) || 'unknown'}).
        </Text>
      ) : null}
    </Screen>
  );
}

function QuestionBlock({
  index,
  question,
  value,
  readOnly,
  onChange,
}: {
  index: number;
  question: Question;
  value: string | number | undefined;
  readOnly: boolean;
  onChange: (value: string | number | undefined) => void;
}) {
  const colors = useTheme();

  return (
    <View style={{ gap: 10 }}>
      <Text variant="heading" style={{ paddingHorizontal: TEXT_INSET }}>
        {index}. {question.prompt}
        {question.required ? ' *' : ''}
      </Text>

      {question.kind === 'rating' ? (
        <Rating value={typeof value === 'number' ? value : undefined} readOnly={readOnly} onChange={onChange} />
      ) : question.kind === 'text' ? (
        readOnly ? (
          <Text tone={value ? 'primary' : 'tertiary'} style={{ paddingHorizontal: TEXT_INSET }}>
            {typeof value === 'string' && value ? value : 'No answer'}
          </Text>
        ) : (
          <TextInput
            value={typeof value === 'string' ? value : ''}
            onChangeText={(t) => onChange(t)}
            placeholder="Your answer"
            placeholderTextColor={colors.textTertiary}
            accessibilityLabel={question.prompt}
            multiline
            maxLength={COMMENT_MAX_LENGTH}
            style={{
              backgroundColor: colors.surface,
              borderRadius: Radius.button,
              borderWidth: HAIRLINE,
              borderColor: colors.border,
              paddingHorizontal: 14,
              paddingVertical: 12,
              minHeight: COMMENT_MIN_HEIGHT,
              fontSize: 16,
              color: colors.text,
              textAlignVertical: 'top',
            }}
          />
        )
      ) : (
        <Choices question={question} value={value} readOnly={readOnly} onChange={onChange} />
      )}
    </View>
  );
}

/**
 * A 1–5 scale.
 *
 * Five plain numbered targets rather than stars: the console renders the mean as
 * "4.2 out of 5", and a row of stars invites reading the answer as a rating of
 * the app rather than of the session. Each is a full 44pt target — this is the
 * control most people will use on the way out of a room, one-handed.
 */
function Rating({
  value,
  readOnly,
  onChange,
}: {
  value: number | undefined;
  readOnly: boolean;
  onChange: (value: number | undefined) => void;
}) {
  const colors = useTheme();

  return (
    <View style={{ flexDirection: 'row', gap: Spacing.sm }}>
      {Array.from({ length: RATING_MAX }, (_, i) => i + 1).map((n) => {
        const chosen = value === n;
        return (
          <Pressable
            key={n}
            onPress={() => !readOnly && onChange(chosen ? undefined : n)}
            disabled={readOnly}
            accessibilityRole="radio"
            accessibilityState={{ selected: chosen, disabled: readOnly }}
            accessibilityLabel={`${n} out of ${RATING_MAX}`}
            style={({ pressed }) => ({
              flex: 1,
              minHeight: OPTION_MIN_HEIGHT,
              alignItems: 'center',
              justifyContent: 'center',
              borderRadius: Radius.md,
              borderWidth: HAIRLINE,
              borderColor: chosen ? colors.accent : colors.border,
              backgroundColor: chosen
                ? colors.accent
                : pressed
                  ? colors.surfacePressed
                  : colors.surface,
              // Read-only and unchosen must not look merely pressed: a submitted
              // 4 out of 5 should show the 4 at full strength and the rest dimmed.
              opacity: readOnly && !chosen ? 0.5 : 1,
            })}>
            <Text variant="heading" tone={chosen ? 'onAccent' : 'primary'}>
              {n}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/** `single` and `multi`, which differ only in whether a second tap clears the first. */
function Choices({
  question,
  value,
  readOnly,
  onChange,
}: {
  question: Question;
  value: string | number | undefined;
  readOnly: boolean;
  onChange: (value: string | undefined) => void;
}) {
  const colors = useTheme();
  const options = question.options ?? [];
  const multi = question.kind === 'multi';
  const chosen = useMemo(
    () => new Set(multi ? decodeMulti(value) : value === undefined ? [] : [String(value)]),
    [multi, value],
  );

  function toggle(option: string) {
    if (readOnly) return;
    if (!multi) {
      onChange(chosen.has(option) ? undefined : option);
      return;
    }
    const next = new Set(chosen);
    if (next.has(option)) next.delete(option);
    else next.add(option);
    const encoded = encodeMulti(options, next);
    onChange(encoded === '' ? undefined : encoded);
  }

  return (
    <View style={{ gap: Spacing.sm }}>
      {options.map((option) => {
        const on = chosen.has(option);
        return (
          <Pressable
            key={option}
            onPress={() => toggle(option)}
            disabled={readOnly}
            accessibilityRole={multi ? 'checkbox' : 'radio'}
            accessibilityState={{ checked: on, selected: on, disabled: readOnly }}
            accessibilityLabel={option}
            style={({ pressed }) => ({
              flexDirection: 'row',
              alignItems: 'center',
              gap: Spacing.sm,
              paddingHorizontal: Spacing.md,
              paddingVertical: 12,
              minHeight: OPTION_MIN_HEIGHT,
              borderRadius: Radius.md,
              borderWidth: HAIRLINE,
              borderColor: on ? colors.accent : colors.border,
              backgroundColor: on
                ? colors.accentSoft
                : pressed && !readOnly
                  ? colors.surfacePressed
                  : colors.surface,
              opacity: readOnly && !on ? 0.5 : 1,
            })}>
            <Text tone={on ? 'tint' : 'primary'} style={{ flex: 1, fontWeight: on ? '600' : '400' }}>
              {option}
            </Text>
            {/* The tick repeats the selected state the fill already shows; the
                role's checked state is what a screen reader hears. */}
            {on ? <Icon name="checkmark" size={16} color={colors.tint} /> : null}
          </Pressable>
        );
      })}
    </View>
  );
}

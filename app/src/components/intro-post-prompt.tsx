import { useEffect, useRef, useState } from 'react';
import { Pressable, TextInput, View } from 'react-native';
import { Image } from 'expo-image';
import AsyncStorage from '@react-native-async-storage/async-storage';

import { WORD_FILTER_MESSAGE, findBlockedWord, resolveTopicChoice, type TopicRecord } from '@kgc/shared';

import { Sheet, useField } from '@/components/community-composer';
import { Button } from '@/components/button';
import { Icon } from '@/components/icon';
import { Text } from '@/components/text';
import { HAIRLINE, Radius, Spacing } from '@/constants/theme';
import { useKeyboardScroll } from '@/hooks/use-keyboard-scroll';
import { useTheme } from '@/hooks/use-theme';
import { useAuth } from '@/lib/auth/auth-provider';
import { activeConference, scopedKey } from '@/lib/conference/conference';
import { createPost, topicWriteProblem, type PostTopic } from '@/lib/data/community';
import {
  INTRO_TOPIC_TITLE,
  afterNotNow,
  introEventLabel,
  introPostText,
  introPromptDue,
  parseIntroState,
  type IntroPromptState,
} from '@/lib/engagement/intro-post-core';
import { notePoints } from '@/lib/engagement/points-events';
import { pickPhoto, uploadPostPhoto } from '@/lib/photo/photo';

const KEY = 'kgc.intro-post';
const keyFor = (uid: string) => scopedKey(`${KEY}.${uid}`);

/**
 * "Say hi to everyone" (T555), Whova's first-visit prompt on the Community
 * board: a sample post built from your profile, filed under Ice breakers,
 * which you can edit, add a photo to, post, or put off. "Not now" asks once
 * more a day later and then never again. Nothing is posted without a tap.
 *
 * Remembered per account on this phone. Never shown to the demo login, which
 * cannot post, or to someone who has already posted.
 */
export function IntroPostPrompt({
  topics,
  hasPosted,
  ready,
}: {
  topics: readonly TopicRecord[];
  /** The person already has a post on the board. */
  hasPosted: boolean;
  /** The board and topics have loaded, so `hasPosted` can be trusted. */
  ready: boolean;
}) {
  const colors = useTheme();
  const field = useField();
  const kb = useKeyboardScroll();
  const { user, profile, isDemo } = useAuth();
  const [state, setState] = useState<IntroPromptState | null>(null);
  const [visible, setVisible] = useState(false);
  const [editing, setEditing] = useState(false);
  // The draft follows the profile until the person types, so a profile that
  // loads after the prompt opens still fills in their name and job.
  const [edited, setEdited] = useState<string | null>(null);
  const body = edited ?? introPostText(profile, introEventLabel(activeConference()));
  const [photo, setPhoto] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const input = useRef<TextInput>(null);
  const [decided, setDecided] = useState(false);
  // When this visit began: the re-prompt rule compares against it.
  const [openedAt] = useState(() => Date.now());

  const uid = user?.uid;
  useEffect(() => {
    if (!uid) return;
    let live = true;
    AsyncStorage.getItem(keyFor(uid))
      .then((raw) => live && setState(parseIntroState(raw)))
      .catch(() => live && setState(parseIntroState(null)));
    return () => {
      live = false;
    };
  }, [uid]);

  // Decided once per visit, after everything it depends on has loaded:
  // state that follows other state, set during render rather than in an
  // effect.
  if (!decided && state && ready && uid && !isDemo) {
    setDecided(true);
    if (introPromptDue(state, openedAt, hasPosted)) {
      setVisible(true);
    }
  }

  const save = (next: IntroPromptState) => {
    setState(next);
    if (uid) AsyncStorage.setItem(keyFor(uid), JSON.stringify(next)).catch(() => {});
  };

  const notNow = () => {
    if (busy) return;
    setVisible(false);
    if (state) save(afterNotNow(state, Date.now()));
  };

  const addPhoto = async () => {
    const picked = await pickPhoto('library');
    if (picked.ok && picked.uri) setPhoto(picked.uri);
    else if (!picked.ok && !picked.cancelled) setProblem(picked.message);
  };

  const post = async () => {
    if (!uid || busy) return;
    const text = body.trim();
    if (!text) return setProblem('Write a line or two first.');
    if (findBlockedWord(text)) return setProblem(WORD_FILTER_MESSAGE);
    setBusy(true);
    setProblem(null);
    let imageUrl: string | undefined;
    if (photo) {
      const up = await uploadPostPhoto(uid, photo);
      if (!up.ok) {
        setBusy(false);
        return setProblem(up.message);
      }
      imageUrl = up.url;
    }
    // Real topics only. A bundled sample "Ice breakers" is not a Firestore
    // topic, so it is left out and the post creates (or joins) the real one of
    // that name, the same as a post in a sample topic does since T584.
    const choice = resolveTopicChoice(
      INTRO_TOPIC_TITLE,
      topics.filter((t) => !t.sample),
    );
    const topic: PostTopic =
      choice.kind === 'existing'
        ? { kind: 'existing', topic: choice.topic }
        : choice.kind === 'new'
          ? { kind: 'new', id: choice.id, title: choice.title }
          : { kind: 'none' };
    const first = (profile?.name ?? '').trim().split(/\s+/)[0];
    const { done } = createPost(
      {
        authorId: uid,
        title: first ? `Hi, I'm ${first}` : 'Hello everyone',
        body: text,
        ...(imageUrl ? { imageUrl } : {}),
      },
      topic,
    );
    const result = await done;
    setBusy(false);
    if (!result.ok) return setProblem(topicWriteProblem(result));
    if (state) save({ ...state, done: true });
    setVisible(false);
    notePoints('post');
  };

  if (!visible) return null;

  return (
    <Sheet
      visible={visible}
      onClose={notNow}
      cancelLabel="Not now"
      heading="Say hi to everyone"
      action={busy ? 'Posting…' : 'Post'}
      actionLabel="Post"
      actionEnabled={!!body.trim() && !busy}
      onAction={post}
      busy={busy}
      kb={kb}>
      <View style={{ gap: Spacing.md }} testID="intro-prompt">
        <Text variant="callout" tone="secondary">
          Introduce yourself to the other attendees. Here is a first draft from your profile. Change
          anything you like before you post it in {INTRO_TOPIC_TITLE}.
        </Text>

        {editing ? (
          <TextInput
            ref={input}
            value={body}
            onChangeText={setEdited}
            onFocus={kb.reveal(input)}
            multiline
            autoFocus
            maxLength={2000}
            accessibilityLabel="Your introduction"
            testID="intro-body"
            style={[field, { minHeight: 140, maxHeight: 260, textAlignVertical: 'top' }]}
          />
        ) : (
          <Pressable
            onPress={() => setEditing(true)}
            accessibilityRole="button"
            accessibilityLabel={`Your introduction: ${body}. Tap to edit.`}
            testID="intro-preview"
            style={{
              padding: Spacing.md,
              borderRadius: Radius.md,
              borderWidth: HAIRLINE,
              borderColor: colors.hairline,
              backgroundColor: colors.surface,
            }}>
            <Text variant="paragraph">{body}</Text>
          </Pressable>
        )}

        {photo ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: Spacing.md }}>
            <Image
              source={{ uri: photo }}
              contentFit="cover"
              style={{ width: 72, height: 72, borderRadius: Radius.md }}
              accessible={false}
            />
            <Pressable onPress={() => setPhoto(null)} accessibilityRole="button" hitSlop={10}>
              <Text tone="tint">Remove photo</Text>
            </Pressable>
          </View>
        ) : null}

        <View style={{ flexDirection: 'row', gap: Spacing.sm }}>
          {editing ? null : (
            <Button
              label="Edit"
              variant="secondary"
              icon="square.and.pencil"
              onPress={() => setEditing(true)}
              style={{ flex: 1 }}
              testID="intro-edit"
            />
          )}
          {photo ? null : (
            <Button
              label="Add a photo"
              variant="secondary"
              icon="camera"
              onPress={addPhoto}
              style={{ flex: 1 }}
              testID="intro-photo"
            />
          )}
        </View>

        {problem ? (
          <View style={{ flexDirection: 'row', gap: 6, alignItems: 'center' }}>
            <Icon name="exclamationmark.triangle" size={15} color={colors.danger} />
            <Text variant="subhead" tone="danger" accessibilityLiveRegion="polite" style={{ flex: 1 }}>
              {problem}
            </Text>
          </View>
        ) : null}
      </View>
    </Sheet>
  );
}

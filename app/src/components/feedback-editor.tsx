import { memo, useCallback, useMemo, useRef, useState, type RefObject } from 'react';
import {
  ActivityIndicator,
  Image,
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  PanResponder,
  Platform,
  Pressable,
  TextInput,
  View,
  type GestureResponderEvent,
  type LayoutChangeEvent,
} from 'react-native';
import { captureRef } from 'react-native-view-shot';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { FEEDBACK_COMMENT_MAX, FEEDBACK_IMAGE_MAX_BYTES, FEEDBACK_NAME_MAX } from '@kgc/shared';

import { Text } from '@/components/text';
import { HAIRLINE, HIT_TARGET, Radius, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { DismissKeyboard } from '@/components/dismiss-keyboard';

/**
 * The feedback editor (T481): the screenshot, a red pen to circle things on
 * it, a comment, Send and Cancel. What is sent is the screenshot with the
 * drawing burned in, captured from the view below, so the team sees exactly
 * what the attendee saw.
 *
 * Drawn with plain Views, one short rotated bar per segment, rather than
 * react-native-svg: a pen needs nothing more, and every native module is one
 * more thing Expo Go has to ship.
 */

/**
 * A point as a fraction of the canvas, 0 to 1. The canvas changes size while
 * the editor is open (the keyboard takes space from it), so a stroke kept in
 * points would slide off the thing it circled.
 */
type Point = { x: number; y: number };

/**
 * The canvas as a PNG Blob. Read back from a temporary file because the
 * Firebase JS SDK cannot upload bytes on React Native: it joins them into a
 * `Blob`, and React Native's `Blob` refuses typed arrays. A Blob from
 * `fetch(file://)` is native and uploads as is.
 */
async function snapshot(view: RefObject<View | null>, width: number | undefined): Promise<Blob> {
  const uri = await captureRef(view, { format: 'png', result: 'tmpfile', ...(width ? { width } : {}) });
  // iOS hands back a bare path, which `fetch` refuses as an invalid URL.
  const res = await fetch(uri.includes('://') ? uri : `file://${uri}`);
  return res.blob();
}

const PEN = 5;
/** Ignore finger jitter smaller than this, in points. Keeps a stroke to a few hundred segments. */
const MIN_STEP = 3;

export interface Shot {
  uri: string;
  width: number;
  height: number;
}

export function FeedbackEditor({
  shot,
  textOnly = false,
  name: initialName,
  busy,
  canCancel = true,
  onCancel,
  onSend,
}: {
  shot: Shot;
  /**
   * The demo login (T512): the screenshot is shown but not sent, so there is
   * no pen, and Send passes a null PNG.
   */
  textOnly?: boolean;
  /** Shows "Your name", filled with this. Undefined hides the field. */
  name?: string;
  busy: boolean;
  /** False while the comment is being saved; true again once it is in. */
  canCancel?: boolean;
  onCancel: () => void;
  /** Called with the marked-up PNG (null when it could not be captured, or `textOnly`), the comment and the name. */
  onSend: (png: Blob | null, comment: string, name: string) => void;
}) {
  const colors = useTheme();
  const insets = useSafeAreaInsets();
  const [comment, setComment] = useState('');
  const [name, setName] = useState(initialName ?? '');
  const askName = initialName !== undefined;
  const [strokes, setStrokes] = useState<Point[][]>([]);
  const [live, setLive] = useState<Point[] | null>(null);
  const [area, setArea] = useState<{ w: number; h: number } | null>(null);
  const [capturing, setCapturing] = useState(false);
  const canvas = useRef<View>(null);
  const commentInput = useRef<TextInput>(null);
  const liveRef = useRef<Point[] | null>(null);
  const sizeRef = useRef<{ w: number; h: number }>({ w: 1, h: 1 });
  const at = (e: GestureResponderEvent): Point => ({
    x: e.nativeEvent.locationX / sizeRef.current.w,
    y: e.nativeEvent.locationY / sizeRef.current.h,
  });

  const pan = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderTerminationRequest: () => false,
        onPanResponderGrant: (e) => {
          const p = at(e);
          liveRef.current = [p];
          setLive([p]);
        },
        onPanResponderMove: (e) => {
          const pts = liveRef.current;
          if (!pts) return;
          const p = at(e);
          const last = pts[pts.length - 1];
          const { w, h } = sizeRef.current;
          if (Math.hypot((p.x - last.x) * w, (p.y - last.y) * h) < MIN_STEP) return;
          const next = [...pts, p];
          liveRef.current = next;
          setLive(next);
        },
        onPanResponderRelease: () => {
          const pts = liveRef.current;
          liveRef.current = null;
          setLive(null);
          if (pts) setStrokes((s) => [...s, pts]);
        },
        onPanResponderTerminate: () => {
          const pts = liveRef.current;
          liveRef.current = null;
          setLive(null);
          if (pts) setStrokes((s) => [...s, pts]);
        },
      }),
    [],
  );

  const onLayout = useCallback((e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    setArea({ w: width, h: height });
  }, []);

  // The screenshot, scaled to fit the space between the bars, aspect kept.
  const fitted = useMemo(() => {
    if (!area || !shot.width || !shot.height) return null;
    const scale = Math.min(area.w / shot.width, area.h / shot.height);
    return { w: Math.floor(shot.width * scale), h: Math.floor(shot.height * scale) };
  }, [area, shot.width, shot.height]);
  if (fitted) sizeRef.current = fitted;

  const send = useCallback(async () => {
    if (busy || capturing) return;
    if (textOnly) {
      Keyboard.dismiss();
      onSend(null, comment, name);
      return;
    }
    if (!canvas.current) return;
    setCapturing(true);
    try {
      // With the keyboard down the canvas is back to full size, so the PNG is
      // as sharp as the screen allows.
      if (Keyboard.isVisible()) {
        Keyboard.dismiss();
        await new Promise((r) => setTimeout(r, 400));
      }
      let png = await snapshot(canvas, undefined);
      // A PNG of a busy screen at 3x can pass the 5 MB the rules allow.
      // Halve the width until it fits; the drawing is still clear at 1x.
      let width = fitted ? fitted.w * 2 : 800;
      while (png.size > FEEDBACK_IMAGE_MAX_BYTES && width >= 200) {
        png = await snapshot(canvas, width);
        width = Math.floor(width / 2);
      }
      onSend(png, comment, name);
    } catch (e) {
      console.warn('[feedback] capture failed:', (e as Error).message);
      onSend(null, comment, name);
    } finally {
      setCapturing(false);
    }
  }, [busy, capturing, comment, fitted, name, onSend, textOnly]);

  const working = busy || capturing;
  const bar = { paddingHorizontal: Spacing.md, flexDirection: 'row' as const, alignItems: 'center' as const };

  return (
    <Modal visible animationType="slide" presentationStyle="fullScreen" onRequestClose={onCancel}>
      <KeyboardAvoidingView
        style={{ flex: 1, backgroundColor: colors.background }}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        {/* A Modal is its own window, so it carries its own tap-to-dismiss (T574). */}
        <DismissKeyboard>
        <View
          style={[
            bar,
            {
              paddingTop: insets.top,
              minHeight: insets.top + HIT_TARGET + Spacing.sm,
              justifyContent: 'space-between',
              borderBottomWidth: HAIRLINE,
              borderBottomColor: colors.hairline,
            },
          ]}>
          <BarButton label="Cancel" onPress={onCancel} disabled={capturing || (busy && !canCancel)} />
          <Text variant="heading" accessibilityRole="header">
            Feedback
          </Text>
          {working ? (
            <View style={{ minWidth: 64, alignItems: 'flex-end' }}>
              <ActivityIndicator color={colors.tint} accessibilityLabel="Sending" />
            </View>
          ) : (
            <BarButton label="Send" onPress={send} strong />
          )}
        </View>

        <View style={{ flex: 1, padding: Spacing.sm }} onLayout={onLayout}>
          {fitted ? (
            <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
              <View
                ref={canvas}
                collapsable={false}
                style={{ width: fitted.w, height: fitted.h, borderWidth: HAIRLINE, borderColor: colors.border }}
                accessibilityLabel={textOnly ? 'Screenshot' : 'Screenshot. Draw on it to mark the problem.'}
                {...(textOnly ? {} : pan.panHandlers)}>
                <Image source={{ uri: shot.uri }} style={{ width: '100%', height: '100%' }} resizeMode="stretch" />
                <View pointerEvents="none" style={{ position: 'absolute', left: 0, top: 0, right: 0, bottom: 0 }}>
                  {strokes.map((s, i) => (
                    <Stroke key={i} points={s} w={fitted.w} h={fitted.h} color={colors.markup} />
                  ))}
                  {live ? <Stroke points={live} w={fitted.w} h={fitted.h} color={colors.markup} /> : null}
                </View>
              </View>
            </View>
          ) : null}
        </View>

        {textOnly ? (
          <View style={[bar, { paddingVertical: Spacing.xs, minHeight: HIT_TARGET }]}>
            <Text variant="subhead" tone="secondary" style={{ flex: 1 }}>
              The demo account sends your comment and device details, not the screenshot.
            </Text>
          </View>
        ) : (
          <View style={[bar, { gap: Spacing.sm, paddingVertical: Spacing.xs }]}>
            <Text variant="subhead" tone="secondary" style={{ flex: 1 }}>
              Draw on it to mark the problem.
            </Text>
            <BarButton label="Undo" onPress={() => setStrokes((s) => s.slice(0, -1))} disabled={!strokes.length || working} />
            <BarButton label="Clear" onPress={() => setStrokes([])} disabled={!strokes.length || working} />
          </View>
        )}

        <View
          style={{
            paddingHorizontal: Spacing.md,
            paddingBottom: Math.max(insets.bottom, Spacing.md),
            gap: Spacing.sm,
          }}>
          {askName ? (
            <TextInput
              value={name}
              onChangeText={setName}
              placeholder="Your name (optional)"
              placeholderTextColor={colors.textTertiary}
              accessibilityLabel="Your name"
              maxLength={FEEDBACK_NAME_MAX}
              autoCapitalize="words"
              autoComplete="name"
              textContentType="name"
              returnKeyType="next"
              submitBehavior="submit"
              onSubmitEditing={() => commentInput.current?.focus()}
              editable={!working}
              testID="feedback-name"
              style={{
                minHeight: HIT_TARGET,
                borderWidth: HAIRLINE,
                borderColor: colors.border,
                borderRadius: Radius.button,
                backgroundColor: colors.surface,
                color: colors.text,
                paddingHorizontal: Spacing.md,
                fontSize: 16,
                letterSpacing: 0,
              }}
            />
          ) : null}
          <TextInput
            ref={commentInput}
            value={comment}
            onChangeText={setComment}
            placeholder="What should we know?"
            placeholderTextColor={colors.textTertiary}
            accessibilityLabel="Comment"
            multiline
            maxLength={FEEDBACK_COMMENT_MAX}
            editable={!working}
            style={{
              minHeight: 72,
              maxHeight: 140,
              borderWidth: HAIRLINE,
              borderColor: colors.border,
              borderRadius: Radius.button,
              backgroundColor: colors.surface,
              color: colors.text,
              paddingHorizontal: Spacing.md,
              paddingTop: 12,
              paddingBottom: 12,
              fontSize: 16,
              letterSpacing: 0,
              textAlignVertical: 'top',
            }}
          />
        </View>
        </DismissKeyboard>
      </KeyboardAvoidingView>
    </Modal>
  );
}

function BarButton({
  label,
  onPress,
  disabled,
  strong,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  strong?: boolean;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityState={{ disabled: Boolean(disabled) }}
      hitSlop={8}
      style={({ pressed }) => ({
        minHeight: HIT_TARGET,
        minWidth: 64,
        justifyContent: 'center',
        alignItems: strong ? 'flex-end' : 'flex-start',
        opacity: disabled ? 0.4 : pressed ? 0.6 : 1,
      })}>
      <Text variant={strong ? 'heading' : 'body'} tone="tint">
        {label}
      </Text>
    </Pressable>
  );
}

/** One stroke: a dot per point and a bar between each pair, so corners stay round. */
const Stroke = memo(function Stroke({
  points: fractions,
  w,
  h,
  color,
}: {
  points: Point[];
  w: number;
  h: number;
  color: string;
}) {
  const points = fractions.map((f) => ({ x: f.x * w, y: f.y * h }));
  return (
    <>
      {points.map((p, i) => {
        const dot = (
          <View
            key={`d${i}`}
            style={{
              position: 'absolute',
              left: p.x - PEN / 2,
              top: p.y - PEN / 2,
              width: PEN,
              height: PEN,
              borderRadius: PEN / 2,
              backgroundColor: color,
            }}
          />
        );
        if (i === 0) return dot;
        const a = points[i - 1];
        const len = Math.hypot(p.x - a.x, p.y - a.y);
        const angle = Math.atan2(p.y - a.y, p.x - a.x);
        return [
          dot,
          <View
            key={`s${i}`}
            style={{
              position: 'absolute',
              left: (a.x + p.x) / 2 - len / 2,
              top: (a.y + p.y) / 2 - PEN / 2,
              width: len,
              height: PEN,
              backgroundColor: color,
              transform: [{ rotate: `${angle}rad` }],
            }}
          />,
        ];
      })}
    </>
  );
});

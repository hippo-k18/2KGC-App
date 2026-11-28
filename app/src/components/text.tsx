import {
  Text as RNText,
  type TextProps as RNTextProps,
  type TextStyle,
} from 'react-native';

import { useTheme } from '@/hooks/use-theme';

/**
 * Typography: the T458 redesign's scale, set in the system font (SF Pro on iOS,
 * Roboto on Android). Sentence case everywhere; nothing here uppercases.
 *
 * `allowFontScaling` stays on everywhere: a professional conference audience
 * includes people using larger text, and this is the layer that decides whether
 * the app respects that.
 *
 * ## Why the display sizes carry no `lineHeight`
 *
 * React Native has no unitless `lineHeight`; the value is points, scaled with
 * the font scale. iOS assigns it to both `minimumLineHeight` and
 * `maximumLineHeight`, which turns the line box into a hard clamp, so a ratio at
 * or under the font's natural leading (about 1.2x for SF Pro) clips ascenders at
 * accessibility sizes. The display variants therefore take the font's own
 * leading, and every text variant sits at 1.29x or more.
 *
 * Where a fixed-size container genuinely cannot grow (an avatar circle, a badge
 * pill), the fix is `maxFontSizeMultiplier` or `allowFontScaling={false}` at the
 * call site, never a tighter line box here.
 */
type Variant =
  | 'largeTitle'
  | 'title'
  | 'title2'
  | 'title3'
  | 'heading'
  | 'body'
  | 'paragraph'
  | 'callout'
  | 'subhead'
  | 'caption'
  | 'label';

const VARIANTS: Record<Variant, TextStyle> = {
  // Display sizes: no lineHeight, see the note above.
  /** Tab roots: "Today", "Agenda", "People". */
  largeTitle: { fontSize: 34, fontWeight: '700', letterSpacing: -0.6 },
  /** title1: the content title on a pushed screen (a session, a person). */
  title: { fontSize: 26, fontWeight: '700', letterSpacing: -0.5 },
  /** Section headings: "Up next", "Explore". */
  title2: { fontSize: 20, fontWeight: '600', letterSpacing: -0.3 },
  /** Smaller section headings inside a pushed screen: "About", "Sessions". */
  title3: { fontSize: 17, fontWeight: '600', letterSpacing: -0.2 },
  // Text sizes.
  /** Row and card titles. */
  heading: { fontSize: 16, lineHeight: 21, fontWeight: '600' },
  /** Inputs, list rows, messages. */
  body: { fontSize: 16, lineHeight: 22, fontWeight: '400' },
  /** Running text: abstracts, bios, descriptions. */
  paragraph: { fontSize: 15, lineHeight: 23, fontWeight: '400' },
  callout: { fontSize: 15, lineHeight: 20, fontWeight: '400' },
  /** Meta lines and section labels. */
  subhead: { fontSize: 13, lineHeight: 18, fontWeight: '400' },
  caption: { fontSize: 12, lineHeight: 16, fontWeight: '500' },
  /** Small emphasised labels: a badge, a count. Sentence case. */
  label: { fontSize: 12, lineHeight: 16, fontWeight: '600' },
};

export interface TextProps extends RNTextProps {
  variant?: Variant;
  tone?: 'primary' | 'body' | 'secondary' | 'tertiary' | 'tint' | 'onAccent' | 'danger' | 'teal';
}

export function Text({ variant = 'body', tone = 'primary', style, ...rest }: TextProps) {
  const colors = useTheme();

  const color = {
    primary: colors.text,
    body: colors.textBody,
    secondary: colors.textSecondary,
    tertiary: colors.textTertiary,
    tint: colors.tint,
    onAccent: colors.onAccent,
    danger: colors.danger,
    teal: colors.teal,
  }[tone];

  return <RNText style={[VARIANTS[variant], { color }, style]} {...rest} />;
}

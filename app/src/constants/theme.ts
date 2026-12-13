/**
 * Every colour, type size, space and corner radius the app draws with.
 *
 * Screens read colours through `useTheme()` and sizes from the constants here,
 * so there are no hex values in screen files and dark mode needs no per-screen
 * work. The values are the T458 redesign (design canvas "KGC attendee app",
 * Tokens artboard; reports/T458-tokens.md): calm off-white surfaces, iOS large
 * titles, KGC navy as the one accent, teal from the logo for track and
 * category labels, white cards with a hairline and no shadow.
 *
 * Every text colour clears 4.5:1 on the surface it is used on, in both
 * schemes.
 */

import { Platform } from 'react-native';

/** KGC's own colours, from the logo. */
export const Brand = {
  /** KGC navy, the darkest blue in the logo. */
  navy: '#1F3A6E',
  /**
   * The brighter blue from the logo (T480: the owner found navy too dark).
   * Primary buttons, links, active tab, selected day, the Home hero. 6.6:1
   * against white.
   */
  blue: '#2453C9',
  /** The teal end of the logo. Track and category labels. */
  teal: '#0F766E',
} as const;

/**
 * Icon tile tints: a pale fill with a darker glyph. Each glyph clears 4.5:1 on
 * its own tile. Kept for the few places that colour-code a category; the
 * redesign uses `accentTint` for most icon tiles.
 */
export const CategoryTints = {
  blue: { bg: '#E6ECF5', fg: '#1F3A6E' },
  purple: { bg: '#ECE6F5', fg: '#4B2E83' },
  red: { bg: '#FBE4DC', fg: '#9A3412' },
  green: { bg: '#DDF0EE', fg: '#0F5E59' },
  amber: { bg: '#FBEBD3', fg: '#7A4A0C' },
  orange: { bg: '#FBE4DC', fg: '#9A3412' },
  teal: { bg: '#DDF0EE', fg: '#0F5E59' },
} as const;

export const Colors = {
  light: {
    /** Screen background. */
    background: '#F8FAFC',
    /** Cards, grouped lists, sheets. */
    surface: '#FFFFFF',
    /** A pressed row or card. */
    surfacePressed: '#F1F4F8',
    /** Search fields and the segmented control's track. */
    fill: '#EEF1F5',
    /** Card borders, list separators, the tab bar's top edge. */
    hairline: '#E6EAF0',
    /** Outlined buttons, chips, text inputs, poll options. */
    border: '#D8DEE7',
    text: '#0F1B2D',
    /** Paragraph text: an About block, a talk abstract. */
    textBody: '#2B3747',
    /** Meta lines and section labels. */
    textSecondary: '#556173',
    /** Timestamps, the inactive tab, placeholders. 4.6:1 or better on every light surface, fill included. */
    textTertiary: '#5E6878',
    /** Disclosure chevrons only (decorative). */
    chevron: '#AEB7C3',
    /** Primary buttons, links, active tab, selected day. */
    accent: Brand.blue,
    /** Text and glyphs on an `accent` fill. */
    onAccent: '#FFFFFF',
    /** Secondary text on an `accent` fill: the selected day's weekday. */
    onAccentMuted: '#D6E2FA',
    /** Accent as foreground: links and tinted text. Same as `accent` in light. */
    tint: Brand.blue,
    /** "Say hi" pill, added-to-agenda check, interest tags, your own avatar. */
    accentSoft: '#E8EFFC',
    /** Organizer announcements row, Me list icon tiles. */
    accentTint: '#F0F4FD',
    /** Home's "Happening now" card. */
    heroCard: Brand.blue,
    heroBorder: Brand.blue,
    /** Secondary text on the hero card and on accent rows. */
    heroMuted: '#D6E2FA',
    /** Titles on the hero card. */
    onHero: '#FFFFFF',
    /** The hero's second pill. */
    heroPillFill: 'rgba(255,255,255,0.18)',
    /** Primary pill on the hero card. */
    heroButton: '#FFFFFF',
    onHeroButton: Brand.blue,
    /** Track labels on session detail, community categories. */
    teal: Brand.teal,
    /** Unread badges (white text). */
    alert: '#C2410C',
    onAlert: '#FFFFFF',
    /** "Live, ends 9:15" text. */
    liveText: '#B4410C',
    /** The live dot (decorative). */
    liveDot: '#E8590C',
    /** Selected filter chip. */
    chipSelected: Brand.blue,
    onChipSelected: '#FFFFFF',
    /** Interest tags in a people row. */
    tagFill: '#F2F4F7',
    /** A notice that needs attention: a warm, quiet band. */
    banner: '#FBEBD3',
    onBanner: '#5C3709',
    /** Destructive text. 5.9:1 on surface. */
    danger: '#B42318',
    /** A destructive filled button. */
    dangerFill: '#B42318',
    success: '#1E7A34',
    warning: '#9A5400',
    /**
     * The white plate a sponsor logo sits on, identical in both schemes.
     * Sponsor logos are dark-ink PNGs that vanish on a dark surface, and a
     * brand mark is not ours to re-tint.
     */
    logoPlate: '#FFFFFF',
    /** Sign in with Google: Google's own button colours (branding rules). */
    googleFace: '#FFFFFF',
    googleBorder: '#747775',
    googleText: '#1F1F1F',
    /** Sign in with Apple: the face of Apple's own button (black on light), for its busy cover. */
    appleFace: '#000000',
    appleText: '#FFFFFF',
    /** The wash behind a modal sheet, identical in both schemes. */
    scrim: '#00000066',
    /** The selected segment's lift. The only shadow in the app. */
    shadow: '#0F1B2D',
    /**
     * The pen in the feedback editor (T481), identical in both schemes: it is
     * drawn on a screenshot, not on our surfaces, and has to read on either.
     */
    markup: '#FF2D2D',
  },
  dark: {
    background: '#121A27',
    surface: '#1B2433',
    surfacePressed: '#243043',
    fill: '#243043',
    hairline: '#2B3647',
    border: '#3A475C',
    text: '#F1F4F8',
    textBody: '#CDD5E0',
    textSecondary: '#A3AEBF',
    /** 4.8:1 or better on every dark surface, accentSoft and hairline included. */
    textTertiary: '#9DA9BB',
    chevron: '#66738A',
    /** Filled buttons flip to light accent with dark text. */
    accent: '#9DBDFF',
    onAccent: '#0F1B2D',
    onAccentMuted: '#2A3D63',
    tint: '#9DBDFF',
    accentSoft: '#263A5E',
    accentTint: '#1F2B40',
    heroCard: '#24406F',
    heroBorder: '#33507F',
    heroMuted: '#C3D3EE',
    onHero: '#FFFFFF',
    heroPillFill: 'rgba(255,255,255,0.10)',
    heroButton: '#F1F4F8',
    onHeroButton: '#0F1B2D',
    teal: '#5CC8C2',
    alert: '#C2410C',
    onAlert: '#FFFFFF',
    liveText: '#F59E57',
    liveDot: '#F59E57',
    chipSelected: '#9DBDFF',
    onChipSelected: '#0F1B2D',
    tagFill: '#243043',
    banner: '#3A2A12',
    onBanner: '#F5D7A8',
    danger: '#F97066',
    dangerFill: '#B42318',
    success: '#4ADE80',
    warning: '#F5B65A',
    logoPlate: '#FFFFFF',
    googleFace: '#131314',
    googleBorder: '#8E918F',
    googleText: '#E3E3E3',
    appleFace: '#FFFFFF',
    appleText: '#000000',
    scrim: '#00000066',
    shadow: '#000000',
    markup: '#FF2D2D',
  },
} as const;

/**
 * Avatar initial tints, picked by a hash of the name: navy, teal, amber, slate.
 * Light uses the pale fill with the dark text; dark uses a deep fill with the
 * light text. Every pair clears 4.5:1.
 */
export const AvatarTints = {
  light: [
    { bg: '#E6ECF5', fg: '#1F3A6E' },
    { bg: '#DDF0EE', fg: '#0F5E59' },
    { bg: '#FBEBD3', fg: '#7A4A0C' },
    { bg: '#E9ECF1', fg: '#3D4A5C' },
  ],
  dark: [
    { bg: '#22324F', fg: '#C9D9F5' },
    { bg: '#163836', fg: '#A3E3DE' },
    { bg: '#3A2A12', fg: '#F5D7A8' },
    { bg: '#1E2838', fg: '#C9D2DE' },
  ],
} as const;

/**
 * Tints for the graph avatar (`components/avatar.tsx`): the four above plus
 * violet and rust, so a long People list repeats a colour less often. A
 * separate list rather than two more entries in `AvatarTints`, because the
 * sponsor logo fallback and the floor plan pick from that one by index and
 * would all change colour. Every pair clears 4.5:1 (the lowest, rust in light,
 * is 6.0:1), so the monogram letter reads like the initials did.
 */
export const GraphAvatarTints = {
  light: [
    ...AvatarTints.light,
    { bg: '#ECE6F5', fg: '#4B2E83' },
    { bg: '#FBE4DC', fg: '#9A3412' },
  ],
  dark: [
    ...AvatarTints.dark,
    { bg: '#2E2347', fg: '#DCCFF5' },
    { bg: '#3D2018', fg: '#F7C6B4' },
  ],
} as const;

/**
 * Widened to `string` so the light and dark palettes stay mutually assignable.
 */
export type ThemeColors = Record<keyof (typeof Colors)['light'], string>;

/** 4pt grid. */
export const Spacing = {
  xs: 4,
  sm: 8,
  md: 16,
  lg: 24,
  xl: 32,
  xxl: 48,
} as const;

/** Layout constants from the design. */
export const Layout = {
  /** Side gutter for titles and section headings. */
  titleGutter: 20,
  /** Side gutter for cards. */
  cardGutter: 16,
  /** Space above a section heading. */
  sectionTop: 30,
  /** Space under a section heading. */
  sectionBottom: 8,
  /** Gap between stacked cards. */
  cardGap: 10,
  /** Row padding inside a card. */
  rowPaddingY: 12,
  rowPaddingX: 16,
} as const;

/** Corner radii. */
export const Radius = {
  /** Tags, icon tiles. */
  sm: 8,
  /** Search field, poll options. */
  md: 12,
  /** Buttons and inputs. */
  button: 14,
  /** Cards and grouped lists. */
  lg: 16,
  /** Profile card, message bubbles. */
  xl: 20,
  /** The Home hero card. */
  hero: 22,
  pill: 999,
} as const;

/**
 * Minimum tappable edge. Controls drawn smaller make up the difference with
 * `hitSlop` rather than by growing.
 */
export const HIT_TARGET = 44;

/** The size an `Avatar` renders at in a list row. */
export const AVATAR_SIZE = 44;

/** Cards and separators are a true 1pt line in the design. */
export const HAIRLINE = 1;

/**
 * The camera scanner (T563) draws over a live viewfinder, which is dark in
 * both appearances, so its chrome does not follow the theme.
 */
export const CameraChrome = {
  background: '#000000',
  overlay: 'rgba(0,0,0,0.45)',
  text: '#FFFFFF',
} as const;

/** Primary button height. */
export const BUTTON_HEIGHT = 48;

/**
 * Semibold. The design's 650 does not exist in the system fonts; 600 is the
 * nearest weight on both platforms.
 */
export const SEMIBOLD = '600' as const;

export const Fonts = Platform.select({
  ios: {
    sans: 'system-ui',
    rounded: 'ui-rounded',
    mono: 'ui-monospace',
  },
  default: {
    sans: 'normal',
    rounded: 'normal',
    mono: 'monospace',
  },
});

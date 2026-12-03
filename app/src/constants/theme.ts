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
  /** KGC navy. Primary buttons, links, active tab, selected day, the Home hero. */
  navy: '#1F3A6E',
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
    background: '#F6F7F9',
    /** Cards, grouped lists, sheets. */
    surface: '#FFFFFF',
    /** A pressed row or card. */
    surfacePressed: '#EEF1F5',
    /** Search fields and the segmented control's track. */
    fill: '#E9ECF1',
    /** Card borders, list separators, the tab bar's top edge. */
    hairline: '#E3E7ED',
    /** Outlined buttons, chips, text inputs, poll options. */
    border: '#D5DBE4',
    text: '#0E1A2B',
    /** Paragraph text: an About block, a talk abstract. */
    textBody: '#2A3646',
    /** Meta lines and section labels. */
    textSecondary: '#5B6676',
    /** Timestamps, the inactive tab, placeholders. 4.6:1 or better on every light surface, fill included. */
    textTertiary: '#5F6A7A',
    /** Disclosure chevrons only (decorative). */
    chevron: '#A3ADBB',
    /** Primary buttons, links, active tab, selected day. */
    accent: Brand.navy,
    /** Text and glyphs on an `accent` fill. */
    onAccent: '#FFFFFF',
    /** Secondary text on an `accent` fill: the selected day's weekday. */
    onAccentMuted: '#C9D6EC',
    /** Accent as foreground: links and tinted text. Same as `accent` in light. */
    tint: Brand.navy,
    /** "Say hi" pill, added-to-agenda check, interest tags, your own avatar. */
    accentSoft: '#E6ECF5',
    /** Organizer announcements row, Me list icon tiles. */
    accentTint: '#EEF2F8',
    /** Home's "Happening now" card. */
    heroCard: Brand.navy,
    heroBorder: Brand.navy,
    /** Secondary text on the hero card and on accent rows. */
    heroMuted: '#C9D6EC',
    /** Titles on the hero card. */
    onHero: '#FFFFFF',
    /** The hero's second pill. */
    heroPillFill: 'rgba(255,255,255,0.14)',
    /** Primary pill on the hero card. */
    heroButton: '#FFFFFF',
    onHeroButton: Brand.navy,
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
    chipSelected: '#0E1A2B',
    onChipSelected: '#FFFFFF',
    /** Interest tags in a people row. */
    tagFill: '#F0F2F5',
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
    /** The wash behind a modal sheet, identical in both schemes. */
    scrim: '#00000066',
    /** The selected segment's lift. The only shadow in the app. */
    shadow: '#0E1A2B',
    /**
     * The pen in the feedback editor (T481), identical in both schemes: it is
     * drawn on a screenshot, not on our surfaces, and has to read on either.
     */
    markup: '#FF2D2D',
  },
  dark: {
    background: '#0D1420',
    surface: '#161F2E',
    surfacePressed: '#1E2838',
    fill: '#1E2838',
    hairline: '#263245',
    border: '#334158',
    text: '#EEF2F7',
    textBody: '#C9D2DE',
    textSecondary: '#9AA6B8',
    /** 4.8:1 or better on every dark surface, accentSoft and hairline included. */
    textTertiary: '#929FB2',
    chevron: '#5D6A7E',
    /** Filled buttons flip to light accent with dark text. */
    accent: '#8FB3EE',
    onAccent: '#0D1420',
    onAccentMuted: '#22324F',
    tint: '#8FB3EE',
    accentSoft: '#22324F',
    accentTint: '#1A2539',
    heroCard: '#1A2A47',
    heroBorder: '#2B3D5E',
    heroMuted: '#B5C6E2',
    onHero: '#FFFFFF',
    heroPillFill: 'rgba(255,255,255,0.10)',
    heroButton: '#EEF2F7',
    onHeroButton: '#0D1420',
    teal: '#5CC8C2',
    alert: '#C2410C',
    onAlert: '#FFFFFF',
    liveText: '#F59E57',
    liveDot: '#F59E57',
    chipSelected: '#EEF2F7',
    onChipSelected: '#0D1420',
    tagFill: '#1E2838',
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
  sectionTop: 26,
  /** Space under a section heading. */
  sectionBottom: 8,
  /** Gap between stacked cards. */
  cardGap: 10,
  /** Row padding inside a card. */
  rowPaddingY: 14,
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

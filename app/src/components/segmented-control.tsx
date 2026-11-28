import { Pressable, View, type ViewStyle } from 'react-native';

import { webSlop } from '@/components/a11y';
import { Text } from '@/components/text';
import { HIT_TARGET, Radius } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

/** Drawn height of one segment at 1x. */
const SEGMENT_HEIGHT = 30;
const TRACK_PADDING = 2;
/**
 * Vertical only: adjacent segments share an edge, so horizontal slop would
 * overlap the neighbour's target.
 */
const SLOP = {
  top: (HIT_TARGET - SEGMENT_HEIGHT) / 2,
  bottom: (HIT_TARGET - SEGMENT_HEIGHT) / 2,
  left: 0,
  right: 0,
};

/**
 * The redesign's segmented control: a `fill` track with the selected segment
 * raised on `surface`. Agenda's Full / Mine and People's four directories.
 *
 * A `tablist` of `tab`s, so VoiceOver says "Speakers, tab, 2 of 4" and TalkBack
 * says "selected". Labels may wrap to two lines at accessibility sizes, where
 * the segment grows rather than clipping.
 *
 * `stretch` spreads the segments across the row (People); without it the
 * control is as wide as its labels (Agenda's title row).
 */
export function SegmentedControl({
  options,
  value,
  onChange,
  stretch = true,
  label,
  style,
}: {
  options: readonly string[];
  value: number;
  onChange: (next: number) => void;
  stretch?: boolean;
  /** Spoken name of the whole control. */
  label?: string;
  style?: ViewStyle;
}) {
  const colors = useTheme();
  return (
    <View
      accessibilityRole="tablist"
      accessibilityLabel={label}
      style={[
        {
          flexDirection: 'row',
          padding: TRACK_PADDING,
          borderRadius: Radius.md - 2,
          backgroundColor: colors.fill,
          alignSelf: stretch ? 'stretch' : 'flex-start',
        },
        style,
      ]}>
      {options.map((option, index) => {
        const selected = index === value;
        return (
          <Pressable
            key={option}
            onPress={() => onChange(index)}
            accessibilityRole="tab"
            accessibilityLabel={option}
            accessibilityState={{ selected }}
            hitSlop={SLOP}
            style={{ flex: stretch ? 1 : undefined, ...webSlop({}, SLOP) }}>
            <View
              style={{
                minHeight: SEGMENT_HEIGHT,
                paddingHorizontal: stretch ? 4 : 12,
                paddingVertical: 5,
                borderRadius: Radius.sm,
                alignItems: 'center',
                justifyContent: 'center',
                backgroundColor: selected ? colors.surface : 'transparent',
                ...(selected
                  ? {
                      shadowColor: colors.shadow,
                      shadowOpacity: 0.12,
                      shadowRadius: 3,
                      shadowOffset: { width: 0, height: 1 },
                      elevation: 1,
                    }
                  : null),
              }}>
              <Text
                variant="subhead"
                numberOfLines={2}
                style={{
                  textAlign: 'center',
                  fontWeight: selected ? '600' : '500',
                  color: selected ? colors.text : colors.textSecondary,
                }}>
                {option}
              </Text>
            </View>
          </Pressable>
        );
      })}
    </View>
  );
}

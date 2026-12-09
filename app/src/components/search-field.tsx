import { TextInput, View, type ViewStyle } from 'react-native';

import { Icon } from '@/components/icon';
import { HIT_TARGET, Radius } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

/** Drawn height at 1x. A `minHeight`, so the field grows with Dynamic Type. */
const FIELD_HEIGHT = 38;
/**
 * The input reaches past the drawn field by this much above and below, so the
 * tappable area is HIT_TARGET while the field draws at the design's 38.
 */
const REACH = (HIT_TARGET - FIELD_HEIGHT) / 2;

export interface SearchFieldProps {
  value: string;
  onChangeText: (next: string) => void;
  /** Shown when empty. Also the field's accessible name. */
  placeholder: string;
  onSubmit?: () => void;
  style?: ViewStyle;
}

/**
 * The search field on Agenda, People and Community: a `fill` capsule with a
 * search glyph and 16pt text.
 */
export function SearchField({ value, onChangeText, placeholder, onSubmit, style }: SearchFieldProps) {
  const colors = useTheme();
  return (
    <View
      style={[
        {
          flexDirection: 'row',
          alignItems: 'center',
          gap: 8,
          paddingHorizontal: 12,
          minHeight: FIELD_HEIGHT,
          borderRadius: Radius.md,
          backgroundColor: colors.fill,
        },
        style,
      ]}>
      <Icon name="magnifyingglass" size={18} weight="regular" color={colors.textTertiary} />
      <TextInput
        value={value}
        onChangeText={onChangeText}
        onSubmitEditing={onSubmit}
        placeholder={placeholder}
        placeholderTextColor={colors.textTertiary}
        returnKeyType="search"
        clearButtonMode="while-editing"
        autoCorrect={false}
        accessibilityLabel={placeholder}
        style={{
          flex: 1,
          alignSelf: 'stretch',
          marginVertical: -REACH,
          paddingVertical: REACH + 8,
          fontSize: 16,
          color: colors.text,
        }}
      />
    </View>
  );
}

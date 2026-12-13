import { Image } from 'expo-image';

import { Radius } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { storageEmulatorOrigin } from '@/lib/firebase/client';
import { displayUrl } from '@/lib/photo/photo-core';

/**
 * The one photo a community post may carry (T555): square, as the upload is
 * cropped, with the card's corner radius. Decorative to a screen reader; the
 * post's text says what it is about.
 */
export function PostPhoto({ url, size }: { url: string; size?: number }) {
  const colors = useTheme();
  return (
    <Image
      source={{ uri: displayUrl(url, storageEmulatorOrigin()) }}
      cachePolicy="memory-disk"
      contentFit="cover"
      accessibilityIgnoresInvertColors
      accessible={false}
      style={{
        width: size ?? '100%',
        aspectRatio: 1,
        maxHeight: 320,
        borderRadius: Radius.md,
        backgroundColor: colors.fill,
      }}
    />
  );
}

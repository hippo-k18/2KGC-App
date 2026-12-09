import Constants from 'expo-constants';
import { Platform } from 'react-native';

import { versionLabel } from '@/lib/app-version-core';

/**
 * "Version 1.0.0 (build 3)", for the foot of Me.
 *
 * From `expo-constants`, already a dependency, rather than `expo-application`,
 * which would be a new native module and a new build. On iOS the build is the
 * binary's own `CFBundleVersion`, so it is right even when Xcode bumped it. On
 * Android `expo-constants` does not expose the native version code, so it is
 * `android.versionCode` from app.json as embedded at build time, which
 * prebuild also writes into build.gradle.
 */
export function appVersionLabel(): string {
  const config = Constants.expoConfig;
  const build =
    Platform.OS === 'ios'
      ? (Constants.platform?.ios?.buildNumber ?? config?.ios?.buildNumber)
      : Platform.OS === 'android'
        ? config?.android?.versionCode
        : null;
  return versionLabel(config?.version, build);
}

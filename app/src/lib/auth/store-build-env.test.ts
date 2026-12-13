import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * The store build's sign-in settings (T553): `scripts/store-build-env.sh`
 * gives the build Google's client ids, and `app.config.js` turns the iOS one
 * into the URL scheme Google's sheet returns through. Sign in with Apple's
 * entitlement comes from app.json. A build that loses any of these ships a
 * sign-in button that cannot work, or none at all.
 */
const appDir = path.resolve(import.meta.dirname, '../../..');
const require = createRequire(import.meta.url);

function storeEnv(): Record<string, string> {
  const out = execFileSync('bash', ['-c', `EXPO_PUBLIC_GOOGLE_STAND_IN=1; source "${appDir}/scripts/store-build-env.sh"; env`], {
    encoding: 'utf8',
  });
  return Object.fromEntries(
    out
      .split('\n')
      .filter((l) => l.startsWith('EXPO_PUBLIC_GOOGLE_'))
      .map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]),
  );
}

describe('store build sign-in settings', () => {
  it('sets both Google client ids, of the right project, and never the stand-in', () => {
    const env = storeEnv();
    expect(env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID).toMatch(/^446276480921-[a-z0-9]+\.apps\.googleusercontent\.com$/);
    expect(env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID).toMatch(/^446276480921-[a-z0-9]+\.apps\.googleusercontent\.com$/);
    expect(env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID).not.toBe(env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID);
    expect(env.EXPO_PUBLIC_GOOGLE_STAND_IN).toBeUndefined();
  });

  it('gives app.config.js the Google URL scheme, and app.json Sign in with Apple', () => {
    const env = storeEnv();
    const appJson = require(path.join(appDir, 'app.json')) as { expo: Record<string, unknown> & { ios: Record<string, unknown>; plugins: unknown[] } };
    const before = process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID;
    process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID = env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID;
    try {
      const makeConfig = require(path.join(appDir, 'app.config.js')) as (a: { config: unknown }) => { plugins: unknown[] };
      const config = makeConfig({ config: appJson.expo });
      const id = env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID.replace('.apps.googleusercontent.com', '');
      expect(config.plugins).toContainEqual([
        '@react-native-google-signin/google-signin',
        { iosUrlScheme: `com.googleusercontent.apps.${id}` },
      ]);
      expect(config.plugins).toContain('expo-apple-authentication');
    } finally {
      if (before === undefined) delete process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID;
      else process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID = before;
    }
    expect(appJson.expo.ios.usesAppleSignIn).toBe(true);
  });
});

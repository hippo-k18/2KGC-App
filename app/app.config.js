/**
 * app.json plus the one plugin whose setting depends on the build: Sign in
 * with Google (T477).
 *
 * The iOS Google sheet returns to the app through a URL scheme that is the
 * iOS OAuth client id reversed. It comes from EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID
 * at prebuild time. Without that id the plugin is left out altogether, so
 * Info.plist carries no placeholder scheme (T490); the button stays hidden in
 * that case (see src/lib/auth/google.ts), and the native module still links on
 * its own. Android needs no plugin setting.
 */
const { assertConferenceEnv } = require('./config-guard');

const SUFFIX = '.apps.googleusercontent.com';

/** The reversed client id, or null when no real iOS client id is set. */
function iosUrlScheme() {
  const id = (process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID || '').trim();
  if (!id || id.startsWith('REPLACE_')) return null;
  return `com.googleusercontent.apps.${id.endsWith(SUFFIX) ? id.slice(0, -SUFFIX.length) : id}`;
}

module.exports = ({ config }) => {
  // KGC 2027 and the Demo Conference never share a project (T522).
  assertConferenceEnv(process.env);
  const scheme = iosUrlScheme();
  return {
    ...config,
    plugins: [
      ...(config.plugins || []),
      ...(scheme ? [['@react-native-google-signin/google-signin', { iosUrlScheme: scheme }]] : []),
    ],
  };
};

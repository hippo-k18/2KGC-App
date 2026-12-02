/**
 * app.json plus the one plugin whose setting depends on the build: Sign in
 * with Google (T477).
 *
 * The iOS Google sheet returns to the app through a URL scheme that is the
 * iOS OAuth client id reversed. It comes from EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID
 * at prebuild time, and until that id exists a clearly marked placeholder is
 * used so prebuild still works (the button stays hidden; see
 * src/lib/auth/google.ts). Android needs no plugin setting.
 */
const SUFFIX = '.apps.googleusercontent.com';

function iosUrlScheme() {
  const id = (process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID || '').trim();
  if (!id || id.startsWith('REPLACE_')) return 'com.googleusercontent.apps.REPLACE-IOS-CLIENT-ID';
  return `com.googleusercontent.apps.${id.endsWith(SUFFIX) ? id.slice(0, -SUFFIX.length) : id}`;
}

module.exports = ({ config }) => ({
  ...config,
  plugins: [
    ...(config.plugins || []),
    ['@react-native-google-signin/google-signin', { iosUrlScheme: iosUrlScheme() }],
  ],
});

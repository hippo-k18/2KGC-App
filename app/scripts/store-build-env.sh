# Sourced by every TestFlight / store build script (T553), after the six
# EXPO_PUBLIC_FIREBASE_* values and before `expo prebuild --clean`:
#
#   source app/scripts/store-build-env.sh
#
# Sign in with Google's OAuth client ids, created 2026-12 in the Google Auth
# Platform of kgc-conference-app-and-website (T519). Client ids are public, not
# secrets: they ship inside every build. With them unset the Google button is
# hidden (src/lib/auth/google.ts), and app.config.js leaves the iOS URL scheme
# out of Info.plist, so a build script that forgets this file ships an app
# with no Google sign-in. Check after prebuild:
#
#   /usr/libexec/PlistBuddy -c 'Print :CFBundleURLTypes' ios/*/Info.plist | grep googleusercontent
#
# The www side lists the same ids, plus Android's, in GOOGLE_OAUTH_CLIENT_IDS.
# Sign in with Apple needs no build variable: app.json sets
# ios.usesAppleSignIn, and the App ID needs the capability in the portal.
export EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID="446276480921-f8mlm5rgb3u5ism4v0ta09n1i1o1eh94.apps.googleusercontent.com"
export EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID="446276480921-83dcodgpa9i74ip6log5jp96khma12bb.apps.googleusercontent.com"
# Never in a store build: the emulator stand-in for Google's sheet.
unset EXPO_PUBLIC_GOOGLE_STAND_IN

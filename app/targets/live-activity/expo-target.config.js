/**
 * The "Today at KGC" Live Activity (T528): a widget extension that draws the
 * Lock Screen banner and the Dynamic Island. @bacons/apple-targets links this
 * folder into the Xcode project on every `expo prebuild`, so nothing here is
 * lost to `prebuild --clean`. The app starts and updates it through
 * app/modules/kgc-live-activity.
 *
 * iOS 16.2 is the floor for ActivityContent and staleDate; on older phones the
 * extension is simply not loaded and the app's calls are no-ops.
 */
/** @type {import('@bacons/apple-targets/app.plugin').ConfigFunction} */
module.exports = () => ({
  type: 'widget',
  name: 'KGCLiveActivity',
  displayName: 'KGC',
  bundleIdentifier: '.liveactivity',
  deploymentTarget: '16.2',
  frameworks: ['SwiftUI', 'WidgetKit', 'ActivityKit'],
  colors: {
    // KGC navy and the logo's brighter blue (app/src/constants/theme.ts Brand).
    KGCNavy: '#1F3A6E',
    KGCBlue: '#2453C9',
    KGCSky: '#D6E2FA',
  },
});

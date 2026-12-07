// What the Zoom Meeting SDK needs from the native projects (T540).
//
// `@zoom/meetingsdk-react-native` ships no config plugin. Its podspec pulls
// `ZoomMeetingSDK` from CocoaPods trunk and its Gradle file pulls
// `us.zoom.meetingsdk:zoomsdk` from Maven Central, so autolinking does the
// rest; what is left is the permission text iOS shows and the permissions
// Android declares. `minSdkVersion 28` (the SDK's own floor) is set through
// `expo-build-properties` in app.json, not here.
//
// Attendees join muted with the camera off, and the app never asks for the
// camera or microphone itself: iOS asks only if somebody taps Unmute or
// Start Video inside the meeting. The strings say that.
const { withInfoPlist, withAndroidManifest, AndroidConfig } = require('expo/config-plugins');

// The camera and microphone strings are set through expo-image-picker's own
// options in app.json: that plugin writes both keys after this one runs, so
// setting them here would be overwritten.
const IOS_STRINGS = {
  NSBluetoothAlwaysUsageDescription: 'KGC uses Bluetooth so Zoom sessions can play through your headphones.',
};

const ANDROID_PERMISSIONS = [
  'android.permission.INTERNET',
  'android.permission.ACCESS_NETWORK_STATE',
  'android.permission.ACCESS_WIFI_STATE',
  'android.permission.CAMERA',
  'android.permission.RECORD_AUDIO',
  'android.permission.MODIFY_AUDIO_SETTINGS',
  'android.permission.BLUETOOTH_CONNECT',
  'android.permission.FOREGROUND_SERVICE',
  'android.permission.FOREGROUND_SERVICE_MICROPHONE',
  'android.permission.FOREGROUND_SERVICE_MEDIA_PLAYBACK',
  'android.permission.POST_NOTIFICATIONS',
];

module.exports = function withZoomMeetingSdk(config) {
  config = withInfoPlist(config, (cfg) => {
    for (const [key, text] of Object.entries(IOS_STRINGS)) cfg.modResults[key] = text;
    return cfg;
  });
  config = withAndroidManifest(config, (cfg) => {
    AndroidConfig.Permissions.ensurePermissions(cfg.modResults, ANDROID_PERMISSIONS);
    return cfg;
  });
  return config;
};

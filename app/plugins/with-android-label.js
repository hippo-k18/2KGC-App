// Sets the Android launcher label without renaming the app. Expo takes the
// label from `name`, and renaming that would also rename the Xcode project.
// The iOS side is ios.infoPlist.CFBundleDisplayName in app.json.
const { withStringsXml, AndroidConfig } = require('expo/config-plugins');

module.exports = function withAndroidLabel(config, label) {
  return withStringsXml(config, (cfg) => {
    cfg.modResults = AndroidConfig.Strings.setStringItem(
      [{ $: { name: 'app_name', translatable: 'false' }, _: label }],
      cfg.modResults,
    );
    return cfg;
  });
};

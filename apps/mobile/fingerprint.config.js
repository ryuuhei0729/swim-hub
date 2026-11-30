/**
 * EAS Update の runtimeVersion (fingerprint) の材料の設定。
 *
 * app.config.js は Android だけ version を EAS_BUILD_PLATFORM で変えている。ビルド機は
 * EAS_BUILD_PLATFORM を設定して計算し、手元の eas build はそれを設定せずに計算して、
 * 2つが違うとビルドを止める (@expo/build-tools の configureExpoUpdatesIfInstalledAsync)。
 * そこで version (と buildNumber・versionCode) を材料から外す。ネイティブ側の変更は
 * 依存・config plugin などの材料で拾えるので、version を外しても合わない JS は届かない。
 *
 * sourceSkips は既定値を置き換えるので、既定の PackageJsonAndroidAndIosScriptsIfNotContainRun も書く。
 */
const { SourceSkips } = require("expo/fingerprint");

module.exports = {
  sourceSkips:
    SourceSkips.PackageJsonAndroidAndIosScriptsIfNotContainRun | SourceSkips.ExpoConfigVersions,
};

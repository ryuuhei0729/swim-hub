/**
 * Expo設定ファイル（動的）
 *
 * SDK 49+ では EXPO_PUBLIC_* は Metro がインライン展開するため、
 * extra への環境変数マッピングは不要。extra は EAS projectId 等の
 * ビルドメタデータのみを保持する。
 *
 * versionName（表示バージョン）はプラットフォームで分岐する。
 * expo.version は iOS/Android 共有のため、Android だけ別バージョンにするには
 * ここで上書きする必要がある。
 *   - iOS:     app.json の version（本番リリース中。維持する）
 *   - Android: 新規 Play ストアリリースのため 1.0.0 から開始
 * versionCode / buildNumber は eas.json の appVersionSource: "remote" +
 * autoIncrement で EAS が管理するため、ここでは扱わない。
 *
 * EAS Update の runtimeVersion は fingerprint (ネイティブ依存・config plugin・この設定の
 * 評価結果などのハッシュ) で自動的に決まる。ネイティブ側が変わると値が変わり、
 * 合わない JS が古いビルドに届かない。version は fingerprint.config.js で材料から外している
 * (理由はそのファイル)。OTA は scripts/eas-update.js から公開する (manifest の version を
 * ビルドと同じにするため、EAS_BUILD_PLATFORM を設定して評価する)。
 */

const ANDROID_VERSION = "1.0.0";
const EAS_PROJECT_ID = "fb40c5df-d4ba-4bb6-adea-41d49d34a6be";

module.exports = ({ config }) => {
  const isAndroid = process.env.EAS_BUILD_PLATFORM === "android";
  return {
    ...config,
    version: isAndroid ? ANDROID_VERSION : config.version,
    runtimeVersion: {
      policy: "fingerprint",
    },
    updates: {
      url: `https://u.expo.dev/${EAS_PROJECT_ID}`,
    },
    extra: {
      ...config.extra,
      eas: {
        projectId: EAS_PROJECT_ID,
      },
    },
  };
};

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
 * EAS Update の runtimeVersion は fingerprint (ネイティブ側に効くもののハッシュ) にする。
 * ネイティブモジュール・config plugin・app 設定が変わると自動で変わるので、版の上げ忘れで
 * 古いバイナリに合わない JS が届くことがない。何を計算に含めるかは fingerprint.config.js
 * (表示用の version は含めない。Android だけ version を差し替えているため)。
 *
 * OTA のコード署名: certs/certificate.pem があれば、その証明書で署名した update だけを
 * 受け付けるビルドになる (証明書はコミットし、秘密鍵はリポジトリの外に置く。README 参照)。
 * production のストアビルドは証明書なしでは作らない (EAS のワーカーで止める)。署名の設定は
 * バイナリに入るので、後から足すにはストアビルドを出し直すしかないため。
 */

const fs = require("fs");
const path = require("path");

const ANDROID_VERSION = "1.0.0";
const EAS_PROJECT_ID = "fb40c5df-d4ba-4bb6-adea-41d49d34a6be";
const CODE_SIGNING_CERTIFICATE = "./certs/certificate.pem";
/** 署名を必須にするビルドプロファイル (eas.json の build.<name>) */
const PROFILES_REQUIRING_CODE_SIGNING = ["production"];

function resolveCodeSigning() {
  if (fs.existsSync(path.join(__dirname, CODE_SIGNING_CERTIFICATE))) {
    return {
      codeSigningCertificate: CODE_SIGNING_CERTIFICATE,
      codeSigningMetadata: { keyid: "main", alg: "rsa-v1_5-sha256" },
    };
  }
  // EAS_BUILD_PROFILE は EAS のワーカーだけが設定する (ローカルの eas-cli・expo start では未設定)
  const profile = process.env.EAS_BUILD_PROFILE;
  if (profile && PROFILES_REQUIRING_CODE_SIGNING.includes(profile)) {
    throw new Error(
      `${CODE_SIGNING_CERTIFICATE} がありません。${profile} のビルドには OTA のコード署名が必須です ` +
        "(apps/mobile/README.md の「OTA のコード署名」の手順で作り、証明書をコミットしてください)",
    );
  }
  return {};
}

module.exports = ({ config }) => {
  const isAndroid = process.env.EAS_BUILD_PLATFORM === "android";
  return {
    ...config,
    version: isAndroid ? ANDROID_VERSION : config.version,
    runtimeVersion: { policy: "fingerprint" },
    updates: {
      url: `https://u.expo.dev/${EAS_PROJECT_ID}`,
      ...resolveCodeSigning(),
    },
    extra: {
      ...config.extra,
      eas: {
        projectId: EAS_PROJECT_ID,
      },
    },
  };
};

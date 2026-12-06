/**
 * EAS Update の runtimeVersion (app.config.js の policy: "fingerprint") の計算から外すもの。
 *
 * fingerprint は、ネイティブ側に効くもの (autolinking される native module とその版、
 * config plugin のファイル、app 設定、eas.json、アイコン等の参照ファイル) のハッシュ。
 * これが同じビルドにだけ OTA が届くので、ネイティブを変えたのに版を上げ忘れて
 * 古いバイナリに合わない JS が届く事故が起きない。
 *
 * - ExpoConfigVersions: app 設定の version (と versionCode / buildNumber)。
 *   app.config.js は EAS_BUILD_PLATFORM=android のときだけ version を ANDROID_VERSION に
 *   差し替える。一方、ローカルの `eas build` は EAS_BUILD_PLATFORM を付けずに runtimeVersion を
 *   計算し、EAS のワーカーは付けて計算し、2つが違うとビルドを失敗させる
 *   (@expo/build-tools の configureExpoUpdatesIfInstalledAsync)。version を含めたままだと
 *   Android の fingerprint がこの2つで変わる (2026-11-29 に runtimeversion:resolve で実測。
 *   expoConfig の差分は version の 1.11.0 / 1.0.0 だけだった)。
 *   表示用の version はネイティブの互換性に関係しないので外してよい。外すと、次の版の準備で
 *   app.json の version を先に上げても、ネイティブが同じなら今ストアにある版に hotfix が届く。
 * - PackageJsonScriptsAll: package.json の scripts。ここにあるのは開発・テスト・OTA 用の
 *   コマンドと、JS パッケージをビルドする eas-build-post-install だけで、ネイティブには効かない。
 *   含めたままだと、scripts を直しただけで既存のビルドに OTA が届かなくなる (エラーも出ない)。
 *   ネイティブに効く EAS のフック (eas-build-pre-install など) を足すときは見直すこと。
 * - GitIgnore: apps/mobile/.gitignore。CNG (ios/・android/ はコミットしない) なので、
 *   ネイティブの中身には効かない。
 *
 * 足すもの:
 * - certs/certificate.pem (OTA のコード署名の証明書) の中身。app 設定にはパスしか入らないが、
 *   証明書はバイナリに埋め込まれ、別の鍵で署名した update は端末が拒否する。証明書を作り直したら
 *   runtime も変えて、古いバイナリに届かない (拒否される) update を配らないようにする。
 *
 * 逆に、eas.json は丸ごと含まれる (env を1つ変えただけでも runtime が変わる)。eas.json の
 * build を変えるのはストアに出し直すときにまとめること。
 *
 * ここを変えると、既にストアにあるビルドと fingerprint が合わなくなる (OTA が届かなくなる)。
 * 変えるのはストアビルドを出し直すときだけにすること。
 */
const fs = require("fs");
const path = require("path");
const { SourceSkips } = require("expo/fingerprint");

const CODE_SIGNING_CERTIFICATE = "certs/certificate.pem";

/** @type {import('expo/fingerprint').Config} */
module.exports = {
  sourceSkips:
    SourceSkips.ExpoConfigVersions | SourceSkips.PackageJsonScriptsAll | SourceSkips.GitIgnore,
  extraSources: fs.existsSync(path.join(__dirname, CODE_SIGNING_CERTIFICATE))
    ? [{ type: "file", filePath: CODE_SIGNING_CERTIFICATE, reasons: ["codeSigningCertificate"] }]
    : [],
};

# Swim Hub Mobile

水泳選手マネジメントシステム - モバイルアプリケーション

## 環境構築

### 必要な環境

- Node.js 20.x
- pnpm 9以上
- Expo CLI（グローバルインストール不要、pnpm execで実行）

### セットアップ

1. 依存関係のインストール（ルートディレクトリから）

```bash
pnpm install
```

2. 環境変数の設定

環境変数ファイルは以下の構成になっています：

- `.env.development` - 開発環境用（共有設定、git管理される）
- `.env.example` - テンプレート（git管理される）
- `.env.production` - 本番環境用（共有設定、git管理される）
- `.env.local` - 個人固有の設定（git管理されない、手動で作成）

**初回セットアップ**:

```bash
# .env.exampleをコピーして.env.localを作成
cd apps/mobile
cp .env.example .env.local
```

`.env.local`ファイルを編集して、必要に応じて個人固有の設定を追加してください。

**注意**:

- `.env.local`ファイルは`apps/mobile`ディレクトリのルート（`package.json`と同じ階層）に配置してください
- Expoは自動的に環境に応じて適切な`.env`ファイルを読み込みます（開発時は`.env.development`、本番ビルド時は`.env.production`）
- `.env.local`は他の環境変数ファイルより優先されます

3. 開発サーバーの起動

```bash
# ルートディレクトリから
pnpm run dev:mobile

# または、apps/mobileディレクトリから
cd apps/mobile
pnpm start
```

## スクリプト

### 開発用

- `pnpm start` - Expo開発サーバーを起動
- `pnpm run android` - Androidエミュレータで起動
- `pnpm run ios` - iOSシミュレータで起動
- `pnpm run web` - Webブラウザで起動
- `pnpm run type-check` - TypeScriptの型チェック
- `pnpm run lint` - ESLintの実行
- `pnpm run clean` - キャッシュをクリア

### プロダクションビルド（EAS Build）

プロダクションビルドには **EAS CLI** が必要です。

#### EAS CLI のセットアップ

```bash
# グローバルインストール
pnpm install --global eas-cli

# Expo アカウントでログイン
eas login

# プロジェクトの設定（初回のみ）
eas build:configure
```

#### ビルドコマンド

- `pnpm run build:mobile:android` - Android向けプロダクションビルド（EAS Build）
- `pnpm run build:mobile:ios` - iOS向けプロダクションビルド（EAS Build）

**CI/CD 環境での認証**:
CI/CD パイプラインでは、`EXPO_TOKEN` 環境変数を使用して認証してください：

```bash
# Expo トークンの生成（ローカル環境で実行）
eas token:create

# CI/CD 環境変数に設定
export EXPO_TOKEN=your_token_here
```

### OTA アップデート（EAS Update）

JS だけの修正は、ストア審査を通さずに配信できます。届くのは `expo-updates` を含むビルド (b98aa2d5 = 2026-11-29 以降のコミットから作ったストアビルド) だけです。今ストアに出ているビルドには届きません。

- `pnpm ota:production --message "変更内容"` - production チャンネルに iOS・Android の順で公開する
- `pnpm ota:production --message "..." --rollout-percentage 10` - 10% の端末にだけ配る (段階配信。下記)
- `pnpm ota:production --platform android --message "..."` - 片方だけ公開し直す
- `pnpm ota:preview --message "..."` - preview チャンネルに公開する

`eas update` を直接実行しないでください (特に、Expo のドキュメントでよく案内されている `eas update --auto`)。eas.json のビルド用の `env` が入らず、`--auto` では EAS の environment の確認も飛ばされて `.env.local` の値 (ローカルの Supabase など) がバンドルに埋め込まれます。`scripts/eas-update.js` は `--auto`・`--channel`・`--branch`・`--environment`・`--skip-bundler`・`--input-dir`・`--private-key-path` を受け付けません (冒頭コメント参照)。

#### production の公開前に確かめること (スクリプトが止める)

`pnpm ota:production` は、次を満たさなければ何も公開せずに止まります (問題はまとめて表示します)。

- 作業ツリーに未コミットの変更が無い (`git status --porcelain` が空)
- HEAD が `origin/main` と同じ (`git fetch origin main` してから比べる)。hotfix は `--source-ref` (下記)
- `node_modules` が `pnpm-lock.yaml` どおり (`node_modules/.pnpm/lock.yaml` と一致する)。OTA はこのマシンの `node_modules` でバンドルするので、マージの後に `pnpm install` を忘れると、ビルドと違う依存で公開してしまう
- OTA のコード署名の証明書 (`certs/certificate.pem`) と秘密鍵 (環境変数 `OTA_PRIVATE_KEY_PATH`) がある
- iOS と Android の公開の間に HEAD が変わっていない (変わったら Android は公開せずに止める)

eas.json の `cli.requireCommit: true` で、`eas build` と `eas update` (preview の公開を含む) も、コミットしていない変更があると止まります (コミットを促されます)。EAS のビルドはコミットした内容だけから作られます。

`eas update` が失敗したときは、アップロードの後で失敗していて公開済みのことがあります。表示される案内に従い、`eas update:list --branch production` で確かめてから公開し直してください (公開済みのものをもう一度公開すると、同じ内容が二重に配られます)。

#### runtimeVersion (fingerprint)

OTA は runtimeVersion が同じビルドにだけ届きます。runtimeVersion は `fingerprint` (app.config.js) で、ネイティブ側に効くもの (autolinking される native module とその版、config plugin、app.json の設定、eas.json、アイコン等) から自動で計算されます。ネイティブモジュールを足す・更新する、plugins や権限を変える、SDK を上げると runtimeVersion が変わり、古いビルドにはその後の OTA が届かなくなります (落ちる JS が届くことはない)。**ネイティブを変えた後の修正は、ストアに出し直してから OTA で配ってください。**

- 計算から外しているのは、表示用の `version`・package.json の `scripts`・`.gitignore` だけです (`fingerprint.config.js`)。表示用の version を上げても runtime は変わりません。
- eas.json は丸ごと計算に入ります。eas.json の `build` を変えるのは、ストアに出し直すときにまとめてください。
- 今の runtimeVersion は `EAS_BUILD_PLATFORM=android npx expo-updates runtimeversion:resolve --platform android` (ios も同様) で確かめられます。ビルドの runtimeVersion は EAS のビルドの画面に出ます。
- `fingerprint.config.js` を変えると、既にストアにあるビルドと値が合わなくなります。変えるのはストアに出し直すときだけにしてください。

#### OTA のコード署名

Expo のアカウントか `EXPO_TOKEN` が漏れても、審査を通さない JS を配られないよう、OTA に署名します。署名の設定 (証明書) はバイナリに入るので、**expo-updates を含む最初のストアビルドより前に必ず用意してください** (後から足すにはストアに出し直すしかありません)。`certs/certificate.pem` が無いと、production のストアビルド (EAS のワーカーで app.config.js を評価したとき) と `pnpm ota:production` は止まります。

1. 鍵と証明書を作る。**秘密鍵はリポジトリの外に出力する** (`--key-output-directory`)。
   ```bash
   cd apps/mobile
   npx expo-updates codesigning:generate \
     --key-output-directory ~/.swimhub-ota-keys \
     --certificate-output-directory certs \
     --certificate-validity-duration-years 10 \
     --certificate-common-name "SwimHub OTA"
   ```
2. `certs/certificate.pem` (証明書) だけをコミットする。app.config.js が自動で `updates.codeSigningCertificate` と `codeSigningMetadata` (`keyid: main`, `alg: rsa-v1_5-sha256`) を設定します。`certs/` のそれ以外のファイルと `*private-key*.pem` は .gitignore で除外しています。
3. 秘密鍵 (`~/.swimhub-ota-keys/private-key.pem`) をパスワードマネージャーなどにバックアップする。**失くすと、そのビルドには二度と OTA を配れません** (ストアに出し直すしかない)。公開鍵 (`public-key.pem`) は無くても困りません。
4. 公開するときは、秘密鍵の場所を環境変数で渡す。スクリプトが iOS・Android の両方に `--private-key-path` を付けます (リポジトリの中のパスは拒否します)。
   ```bash
   export OTA_PRIVATE_KEY_PATH=~/.swimhub-ota-keys/private-key.pem
   pnpm ota:production --message "..."
   ```

あわせて、Expo のアカウントで 2 段階認証を必須にし、CI 用のトークンはロボットユーザーで権限を絞ってください。

#### 段階配信とロールバック

OTA はビルドのように審査を通らず、`--rollout-percentage` を付けなければ全員にすぐ配られます。影響の大きい変更は段階的に配ってください。

`pnpm ota:production` は iOS と Android を別々に公開するので、**1 回の公開で update group が 2 つ (iOS 用と Android 用) できます**。runtimeVersion (fingerprint) も iOS と Android で別の値です。以下の操作は、どれもプラットフォームごとに 2 回行ってください (片方だけだと、もう片方は戻りません)。

group の ID・プラットフォーム・runtimeVersion は `eas update:list --branch production` で確かめられます (`--json` を付けると一覧で出る)。ストアのビルドの runtimeVersion は EAS のビルドの画面か `eas build:list --platform ios --build-profile production --status finished --limit 1` (android も同様) に出ます (`--build-profile` を付けないと preview などのビルドが返ることがある)。

```bash
pnpm ota:production --message "..." --rollout-percentage 10     # iOS・Android とも 10% に配る
eas update:list --branch production                               # iOS と Android の group ID を確かめる
eas update:edit <iOS の group ID> --rollout-percentage 50         # 50% に広げる (100 で全員)
eas update:edit <Android の group ID> --rollout-percentage 50
# 段階配信を取り消す
eas update:revert-update-rollout --group <iOS の group ID> --private-key-path "$OTA_PRIVATE_KEY_PATH"
eas update:revert-update-rollout --group <Android の group ID> --private-key-path "$OTA_PRIVATE_KEY_PATH"
```

段階配信していない update を戻すときは、前の update をもう一度配るか、ストアのバイナリの JS に戻します。どちらもバンドルし直さないので、`eas` を直接実行してかまいません (署名に秘密鍵が要ります)。

```bash
# 前の update をもう一度配る (republish は元の update の runtimeVersion のまま配る)
eas update:republish --group <前の iOS の group ID> --destination-branch production --private-key-path "$OTA_PRIVATE_KEY_PATH"
eas update:republish --group <前の Android の group ID> --destination-branch production --private-key-path "$OTA_PRIVATE_KEY_PATH"

# ストアのバイナリの JS に戻す。--platform を省略すると all になり、1 つの runtimeVersion を
# 両方に使うので、片方 (値が違う方) は戻らない。必ずプラットフォームごとに分ける
eas update:roll-back-to-embedded --branch production --platform ios --runtime-version <iOS の runtimeVersion> --private-key-path "$OTA_PRIVATE_KEY_PATH"
eas update:roll-back-to-embedded --branch production --platform android --runtime-version <Android の runtimeVersion> --private-key-path "$OTA_PRIVATE_KEY_PATH"
```

アプリはフォアグラウンドに戻ったとき (15 分に 1 回まで) に新しい update を確かめてダウンロードし、適用待ちがあれば画面の上に「新しいバージョンを利用できます」と「更新」ボタンを出します (`components/layout/UpdateAvailableBanner.tsx`)。押さなくても、次にアプリを起動し直したときに適用されます。開発中と dev クライアントでは出ません。

#### hotfix とリリースのタグ

main にネイティブの変更 (runtimeVersion が変わるもの) が入った後は、main から公開した OTA は今ストアにあるビルドに届きません。今のストアの版を直すときは、そのビルドを作ったコミットから公開します。

1. ストアに出すビルドを作ったら、そのコミットにタグを打って push する。
   ```bash
   git tag mobile-ios-1.11.0 <commit>               # iOS: app.json の version
   git tag mobile-android-1.0.0-vc42 <commit>       # Android: versionName と versionCode (EAS のビルドの画面に出る)
   git push origin mobile-ios-1.11.0 mobile-android-1.0.0-vc42
   ```
2. hotfix は、タグから切ったブランチで直して push し、そのブランチの先頭から公開する。
   ```bash
   git switch -c hotfix/1.11.1 mobile-ios-1.11.0
   # 修正してコミット
   git push -u origin hotfix/1.11.1
   pnpm ota:production --source-ref origin/hotfix/1.11.1 --message "..."
   ```
   公開の前に、`runtimeversion:resolve` の値がストアのビルドの runtimeVersion と同じか確かめてください。違うと何も届きません (エラーも出ません)。
3. 同じ修正を main にも入れる。

## 技術スタック

- **フレームワーク**: React Native + Expo SDK 58
- **言語**: TypeScript 5.9 (SDK 58 の推奨は 6.0 だが、TypeScript 6 は未対応のため `package.json` の `expo.install.exclude` で `expo install --check` の対象から外している)
- **React**: 19.3.0
- **React Native**: 0.88.1
- **状態管理**: Zustand + React Query
- **ナビゲーション**: React Navigation
- **バックエンド**: Supabase

## モノレポ構成

このプロジェクトはモノレポ構成で、`packages/shared`パッケージを共通利用しています。

- `packages/shared` - Web/Mobile共通のAPI層、型定義、React Queryフック
- `apps/web` - Next.js Webアプリケーション
- `apps/mobile` - React Nativeモバイルアプリケーション

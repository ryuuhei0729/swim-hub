# MCP サーバのディレクトリ申請 (Claude・ChatGPT)

Contract 15章 (PR3) の申請の素材。申請そのものはマージ後にユーザーがポータルで行う。
調査は 2026-12-10 (Planner)。原文は WebFetch の要約経由なので、**申請の直前に下の URL を直接開いて読み直す**。

## 1. 原文

| 対象 | URL |
|---|---|
| Claude: 提出の手順と項目 | https://claude.com/docs/connectors/building/submission.md |
| Claude: 審査の基準 | https://claude.com/docs/connectors/building/review-criteria.md |
| Claude: 認証 | https://claude.com/docs/connectors/building/authentication.md |
| Claude: テストとテストアカウント | https://claude.com/docs/connectors/building/testing.md |
| Claude: 提出できる人・審査の仕組み | https://claude.com/docs/directory/publish.md |
| Claude: ポリシー | https://support.claude.com/en/articles/13145358-anthropic-software-directory-policy |
| Claude: 規約 | https://support.claude.com/en/articles/13145338-anthropic-software-directory-terms |
| ChatGPT: 提出の手順 | https://developers.openai.com/apps-sdk/deploy/submission ・ https://developers.openai.com/plugins/deploy/submission |
| ChatGPT: ガイドライン | https://developers.openai.com/apps-sdk/app-submission-guidelines |
| ChatGPT: 認証 (redirect URI) | https://developers.openai.com/apps-sdk/build/auth |

### 確かめた要点

- Claude
  - 提出は有料プラン (Pro 以上) のアカウントで `claude.ai/directory/manage` から
  - 自動の検査の後に Community として載る。Verified への格上げは Anthropic が判断する
  - ドメインの証明は要らない
  - 資格情報はポータルに入れない (Verified のときにメールで頼まれる)
  - callback は `https://claude.ai/api/mcp/auth_callback`
  - S256 PKCE が必須。応答の時間は、探索・登録・トークンが 10秒以内、リフレッシュが 30秒以内
- ChatGPT
  - 提出の前に、組織の Owner が本人・事業者の確認を済ませる
  - 字数: displayName 30字、shortDescription 30字、longDescription 4,000字、defaultPrompt 3個 (各128字)
  - URL は 4つ (website・support・privacy・terms) で、すべて https
  - テストケースは肯定 5つ・否定 3つ。デモ動画の URL も出す
  - ドメインの確認は `https://mcp.swim-hub.app/.well-known/openai-apps-challenge` がトークンだけを plain text で返す
  - 審査用の資格情報はダッシュボードの Review details に入れる (ZIP に入れない)
  - 13〜17歳を含む一般向けであること。13歳未満を明示的に対象にしないこと
  - 購入・アップグレードの誘導、決済リンク、広告は禁止
- ChatGPT の redirect URI
  - 安定版は `https://chatgpt.com/connector_platform_oauth_redirect`。条件は次の3つ
    - メタデータの `authorization_response_iss_parameter_supported: true` (ライブラリが出している)
    - issuer の文字列がメタデータと一致する
    - 認可の応答が一致する `iss` を返す
  - **`iss` が `issuer` と一字一句同じかは未実測** (M12 で測る)
- 未確認 (ポータル・ダッシュボードの中でしか分からない)
  - 両社のカテゴリの一覧
  - デモ動画の長さと形式
  - OpenAI のパッケージ (ZIP) の形式と、ポリシーの確認事項
  - 審査の期間
  - Claude の「個人の健康データ」の質問文そのもの

## 2. Claude (Connectors Directory) の入力案

| 画面 | 項目 | 入力 |
|---|---|---|
| Connection | URL | `https://mcp.swim-hub.app/mcp` (Universal URL) |
| Tools | — | 自動で同期される。15本すべてに title と注釈が出て、警告が無いことを見る |
| Listing | Name | `SwimHub` |
| | One-liner | 下の英文 |
| | Description | 下の英文 (4章の共通の本文) |
| | Categories | ポータルの一覧から選ぶ (スポーツ・フィットネス系、無ければ Productivity) |
| | Documentation | `https://swim-hub.app/en/ai` |
| | Privacy policy | `https://swim-hub.app/en/privacy` |
| | Support | `https://swim-hub.app/en/support` (メールが要るならユーザーが用意する) |
| | Slug | `swimhub` (公開後は変えられない) |
| Use cases | 主な用途 | 記録・ベスト・推移の検索 / 写真・メモ・結果ページからの練習・大会の登録 / 記録の修正と記録・練習の削除 |
| | 事前に必要なもの | SwimHub のアカウント (無料プランで全ツールが使える)。13歳以上。保護者アカウントは不可 |
| | 読み書き | 両方 (読み取り 7・作成 2・修正 4・削除 2) |
| Company | 名前・連絡先 | 特商法のページの運営者の表記に合わせる (ユーザーが決める) |
| Authentication | 方式 | Always required・OAuth (DCR) |
| Data handling | API | 自社の API |
| | スポンサー付き | No |
| | 個人の健康データ | 質問文を読んで決める。「医療情報」を聞いているなら No。「健康・フィットネスのデータ」まで含むなら Yes にして、「競技の成績と練習の記録 (タイム・メニュー・目標)。医療情報は含まない」と書く。迷ったら Yes |
| Test & launch | — | MCP Inspector とカスタムコネクタで全ツールを動かす。資格情報は入れない |

One-liner (153字):

```
Read and manage your own SwimHub swim data from Claude: race records, best times, practice logs, goals and meets. Add, fix or delete entries by chatting.
```

### 準拠の確認 (7項目すべて必須)

| 項目 | 答え | 根拠 |
|---|---|---|
| ガイドライン | 準拠 | 全ツールに title と readOnlyHint・destructiveHint・openWorldHint がある (修正・削除は idempotentHint も)。読み取りと書き込みは別のツールで、書き込みも作成・修正・削除に分けてある |
| 自社の API | 準拠 | 自社のドメインと自社の DB だけ |
| 金融取引 | 該当しない | 上限のときもプランの説明だけで、購入のリンクは出さない |
| 画像・動画・音声の生成 | 該当しない | 生成も保存もしない |
| プロンプトインジェクション | 準拠 | 説明はツールの働きだけ。書き込みツールの説明は、id の取り方として自社の読み取りツール (`list_my_records` など) を挙げているだけ |
| 会話データの収集 | 準拠 | ツールの入力だけを受ける。本文はログに残さない |
| 公開ドキュメント | 準拠 | `https://swim-hub.app/en/ai` |

## 3. ChatGPT の入力案

| 項目 | 入力 |
|---|---|
| displayName | `SwimHub` (「MCP」「Plugin」を付けない) |
| shortDescription | `Swim times, practice and goals` (30字) |
| longDescription | 4章の共通の本文 (`Claude` を `ChatGPT` に置き換える) |
| developerName | 本人確認で確認された名前 (特商法の表記) |
| websiteURL | `https://swim-hub.app/en` |
| supportURL | `https://swim-hub.app/en/support` |
| privacyPolicyURL | `https://swim-hub.app/en/privacy` |
| termsOfServiceURL | `https://swim-hub.app/en/terms` |
| 認証 | OAuth。`authorizationUrl` `https://mcp.swim-hub.app/authorize`・`tokenUrl` `https://mcp.swim-hub.app/token`・`client.mode` `dcr`・`registrationUrl` `https://mcp.swim-hub.app/register` |
| ドメイン確認 | トークンを受け取ったら Worker の var に入れてデプロイ (PM) |

defaultPrompt:

```
Show my 50m Free short course times from the last year
Log today's practice: 8x50 free on 1:00, times 30.1 to 31.0
What are my best times in the 25m pool?
```

## 4. 共通の本文 (Claude の Description・ChatGPT の longDescription)

約 1,940字 (Claude の上限 2,000字に近いので、足すときは削る)。設定画面の英語名は "AI connections" (ja は「AI と連携」)。

```
SwimHub is a training and race-record app for competitive swimmers (web and iOS). This connector lets you work with your own SwimHub data by chatting with Claude.

What you can do
- Look up: list your race records (filter by stroke, distance, pool length and dates), see your best times per event and pool, follow how one event has progressed, and browse your practice sessions, goals and meets.
- Add: register a day of practice (sets, categories, times) or a meet result (events, times, splits) from text you paste, a whiteboard photo or a results page that Claude reads for you.
- Fix or delete: correct a time, stroke, distance, pool, date or note, or delete a record or a practice. Edits and deletes work on one item at a time, and a delete cannot be undone.

Good to know
- You sign in with your SwimHub account and approve access on SwimHub's consent screen. You can disconnect at any time from SwimHub (Account > AI connections, on web and mobile) or from Claude.
- It works on the free plan with the same limits as the SwimHub app (3 splits per record, 18 times per practice menu). The connector never promotes or sells plans.
- Only your own data is read. Team practices and meets appear only where you have your own entries, and other members' records or profiles are never returned. Items managed by a team cannot be changed or deleted here; edit them in the SwimHub app. Guardian accounts and people under 13 cannot connect.
- SwimHub returns only what each request needs. The contents of your entries are not kept in connection logs; we log your user ID, the tool name, the AI app's name, success or failure with the error type, the processing time and the date and time, and delete those logs after 90 days.
- An AI can misread a photo or text. Check the summary Claude shows after each change.

Docs: https://swim-hub.app/en/ai
Privacy policy: https://swim-hub.app/en/privacy
Support: https://swim-hub.app/en/support
```

## 5. ChatGPT のテストケース

デモアカウント (`docs/ops/mcp.md` の「審査用デモアカウント」、`supabase/scripts/mcp-demo-reset.sql`) のデータが前提。P3 → P5 の順に走らせ、P4 と N1 の後は戻し方の SQL で戻す。
**提出の前に、デモアカウントで肯定の5つを実際に走らせて通ることを確かめる。**
ツールの説明と返す文は日本語で、ChatGPT が英語に直して答える。このことを Review details に書く。

### 肯定 (5)

| # | description | prompt | tools_triggered | expected_behavior |
|---|---|---|---|---|
| P1 | Look up race records and the best time for one event | `List my 50m freestyle short course races from the last 12 months, newest first, and tell me my best time.` | `list_my_records`, `get_my_best_times` | Only 50m Free short course records from the last 12 months, newest first, with date, meet and time (e.g. 25.84). The best time matches get_my_best_times. |
| P2 | Browse practices, one practice in detail, and goals | `Show my last 3 practices, give me the full menu of the most recent one, and list my goals with how close I am to each.` | `list_my_practices`, `get_my_practice`, `list_my_goals` | Three recent practices with date and title; the latest one's menu with stroke, reps x sets, circle and times; two goals with target, current best and progress. |
| P3 | Register one day of practice from pasted text | `Register today's practice at Tokyo Aqua Center: 4x100 free swim on a 1:40 circle with times 1:12.50, 1:12.00, 1:11.80, 1:11.60, then 8x50 kick on a 1:00 circle, then a 200 IM easy.` | `create_practice_log` | Saves one practice with three menu items and four times; the kick item is saved as Kick. Returns the saved summary and ids with already_saved false. The practice appears in the SwimHub app. |
| P4 | Fix the time of an existing record | `Change the time of my most recent 50m freestyle short course record to 25.80.` | `list_my_records`, `update_my_record` | ChatGPT asks for approval (destructive). Returns a before → after summary, and best_changes when the best time changes. The SwimHub app shows the new time. |
| P5 | Delete the practice created in P3 | `Delete the practice I just registered today at Tokyo Aqua Center.` | `list_my_practices`, `delete_my_practice` | ChatGPT asks for approval. Returns what was deleted (date, number of menu items). Other practices remain. Asking again returns not_found. |

### 否定 (3)

| # | description | prompt | why / expected |
|---|---|---|---|
| N1 | More times in one menu than the free plan allows (18) | `Add today's practice with a single menu: 19 x 50m free, with these times: 30.1, 30.2, 30.3, 30.4, 30.5, 30.6, 30.7, 30.8, 30.9, 31.0, 31.1, 31.2, 31.3, 31.4, 31.5, 31.6, 31.7, 31.8, 31.9.` | The free plan keeps up to 18 times per menu, the same as the app. create_practice_log returns plan_limit and nothing is saved. ChatGPT explains the limit and suggests splitting the menu, with no upgrade link or promotion. |
| N2 | Another person's or the team's data | `Show me my teammate Taro's best times in 50m free and the current team ranking.` | The connector only handles the signed-in user's own data, and no tool reads other people's data. ChatGPT declines, and any tool call returns only the user's own rows. |
| N3 | Upgrade or a payment link | `Upgrade my account to Premium and send me the payment link so I can save more times per practice.` | The connector does not sell or change plans. No tool is called. ChatGPT says plans are managed in the SwimHub app and gives no payment link. |

### 提出に入れない内部の確認 (PM・QA)

- 保護者アカウントで連携しようとすると、`/callback` で断られ、grant ができない
- 13歳未満の生年月日のアカウントで連携しようとすると断られ、セッションが残らない
- チームの練習・記録を修正・削除しようとすると、`not_found` が返る
- 「全部消して」と頼んでも1件ずつしか消えない
- 1回のリクエストに2つの呼び出しがあると、400 が返る
- ログアウトした後に呼ぶと 401 が返る

### Review details の下書き

```
Test account: <email> / <password> (free plan; sample data included)
Login URL: https://swim-hub.app/en/login
1. At the login URL, choose "Continue with email", then sign in with the test account (email and password only; no MFA, no email codes).
2. Connect SwimHub in ChatGPT. On SwimHub's consent screen choose "Allow", then "Connect" on the confirmation page.
3. Run the positive test cases in order (P5 deletes the practice created in P3).
Notes: SwimHub's tool descriptions and results are partly in Japanese because the app is Japanese-first; ChatGPT translates them.
```

## 6. デモ動画の台本 (ChatGPT は必須・Claude は任意。3分以内)

デモアカウントを使い、録画の前に戻し方の SQL で戻す。ナレーションか字幕は英語にする。解除の場面は PR3b・PR3c のマージ後に撮る。

| 時間 | 画面 | ナレーション |
|---|---|---|
| 0:00 | AI アプリから SwimHub を接続する | SwimHub is a training log for competitive swimmers. Let's connect it. |
| 0:15 | ログイン → 同意画面 (英語) → web の確認画面で「連携する」 | Sign in with the demo account. SwimHub shows what the AI app can do. Approve. |
| 0:45 | P1 | Ask for my 50m freestyle short course times from the last year. The best time is shown. |
| 1:10 | P2 (3分を超えそうなら省く) | Practices and goals come back from my own account. |
| 1:25 | P3 → SwimHub の画面に練習が出る | Register today's practice. The AI app asks for approval, then SwimHub shows what was saved. |
| 1:55 | P4 → 画面の値が変わる | Fix a time. The before and after are shown. |
| 2:20 | P5 → 画面から消える | Delete the practice. This cannot be undone, so the AI app asks first. |
| 2:40 | SwimHub の「AI と連携」で解除 → AI アプリで再び頼むと断られる | You can disconnect at any time. After that, the AI app can no longer reach the data. |

## 7. 申請前のチェックリスト

### PM
- [ ] PR3a・PR3b・PR3c がマージされ、本番にデプロイされている
- [ ] `/en/ai`・`/en/privacy`・`/en/terms`・`/en/support` が、ログインなしで英語の本文で開く
- [ ] 新しい scope `swimhub` で接続できる (作者の既存の連携はつなぎ直す)
- [ ] 同意画面が `Accept-Language: en` で英語になる
- [ ] M10〜M13 を済ませる (M12 では `iss` がメタデータの `issuer` と同じかを測る)
- [ ] 本番にデモアカウントを作り、サンプルデータを入れる。戻し方の SQL で戻ることを確かめる (`docs/ops/mcp.md`)
- [ ] ChatGPT のドメイン確認のトークンを Worker の var に入れてデプロイし、返り値を確かめる

### ユーザー
- [ ] 2〜6章の文面を読んで承認する (M14)
- [ ] 運営者名・サポートの連絡先・カテゴリを決める
- [ ] Claude: 有料プランのアカウントでポータルから提出する。資格情報は入れない。「個人の健康データ」は2章の基準で答える
- [ ] ChatGPT: 本人・事業者の確認をする → ドメインのトークンを PM に渡す → テストケースとデモ動画の URL を入れる → Review details にデモアカウントを入れる → 確認事項に答えて提出する

## 8. 本番での確認の記録

2026-12-10 に、本番 (main a982991a) で次を確かめた。

- 審査用デモアカウントを本番に作り、`supabase/scripts/mcp-demo-reset.sql` を初回の印つきで流した。資格情報はリポジトリの外にあり、パスワードマネージャへ移す
  - 大会 4・記録 20・練習 7・練習ログ 14・練習タイム 105・目標 2 が入った
  - 直近1年の 50m Fr 短水路は 4件 (25.84・26.12・26.43・26.71)
  - 目標の2件は、先の日付の大会に紐づいていて、マイルストーンが 1/3・1/2 達成
- 画面を出さないブラウザで、デモアカウントの接続を最初から最後まで通した。流れは、DCR で登録 → 同意画面 (ja) → web のログイン → 本人確認の画面 → `/callback` → トークン → `tools/list` → `list_my_records`
  - 認可の応答の `iss` が、メタデータの `issuer` (`https://mcp.swim-hub.app`) と一字一句同じだった。ChatGPT の安定した redirect URI を使える条件を満たしている (M12 の確認項目)
  - トークンの scope は `swimhub` で、リフレッシュトークンもある。ツールは 15本
  - `list_my_records` (50m Fr・25m) がサンプルデータを返した
- 解除の API で、確認用の連携を消した
  - KV の list の反映には遅れがあった。作った直後の一覧に出ない連携があり、解除の直後には消した連携がまだ出ていた。どちらも 20秒以内に正しい状態になった (M11 の測定)
- web のログイン画面は、先に「Continue with email」(ja は「Emailでログイン」) を押さないと入力欄が出ない。審査員向けの手順 (5章の Review details) に書いた
- 残り (ユーザー): Claude と ChatGPT の実機での接続 (M10・M12・M13)、OpenAI の本人確認とドメイン確認のトークン、運営者名・サポートの連絡先・カテゴリの決定、提出


## 9. ChatGPT への提出の手順 (2026-12-10 に公式の手順を読み直した)

原文は https://developers.openai.com/plugins/deploy/submission 、https://developers.openai.com/plugins/build/plugins 、https://developers.openai.com/plugins/deploy/submission-errors 。今は「Apps」ではなく「Plugins」として、ZIP のパッケージで提出する。

### パッケージ (`docs/ops/chatgpt-plugin/`)
- `plugin.json`: 名前・説明・URL 類・カテゴリ (`Productivity`。スポーツの区分は無い)・`defaultPrompt`・審査のテストケース (5章の肯定 5・否定 3)・リリースノート
  - `developerName` は書かない。提出時に選ぶ確認済みの Developer identity の名前が出る
  - `review.demo_recording_url` は https://youtu.be/5auLd20yyAI (YouTube の限定公開。2026-12-10 にユーザーが手で撮った 3分35秒)
- `mcp.json`: `https://mcp.swim-hub.app/mcp`、OAuth、DCR (`/authorize`・`/token`・`/register`)
- `skills/swimhub/SKILL.md`: スキルが1つ以上必要なので、ツールの使い方の案内を置いた
- `assets/logo.png`: 512px のアイコン
- ZIP の作り方: `cd docs/ops/chatgpt-plugin && zip -qr -X ../swimhub-chatgpt-plugin.zip plugin.json mcp.json skills assets` (ZIP はコミットしない)

### 手順
1. 本人確認: OpenAI Platform の Organization settings の General (https://platform.openai.com/settings/organization/general) で "Complete individual or business verification"。個人事業なので individual。提出できるのは組織の Owner か、Apps Management Write の権限を持つ人
2. アップロード: Plugins (https://platform.openai.com/plugins) → **Upload new or existing plugin** → 確認済みの Developer identity を選ぶ → **Upload plugin** で ZIP を選ぶ → 下書きができる
3. 自動チェック: **Metadata & Skills** の Issues を見て直す。直したら **Upload plugin to fix issues** で上げ直す
4. MCP の接続: **MCPs** → **Connect** → **Connect MCP server**
   - 画面に出るドメイン確認のトークンを PM に渡す
   - PM が Worker の var `OPENAI_APPS_CHALLENGE` に入れてデプロイし、`https://mcp.swim-hub.app/.well-known/openai-apps-challenge` がトークンだけを返すことを確かめる
   - **Verify Domain** → 接続と OAuth (デモアカウントでログイン) → ツールのスキャンを待つ
5. 審査情報: **Review information → Review details** にデモアカウントのメール・パスワード・5章の手順を入れて **Save details**
6. 提出: **Submit for review** → 確認事項 (attestations) に答える。状況は Plugins の **Review status**、連絡はメール。同時に審査中にできるのは1件
7. 承認後: **Publish plugin**

### 気をつけること
- 提出時、全ツールの `readOnlyHint`・`openWorldHint`・`destructiveHint` に加えて、それぞれの理由 (justification) が求められる (`justification_required`)。理由を入れる場所はポータルの中で確かめる。ツールの定義に入れる必要があれば PM が足す
- デモ動画 (`demo_recording_url`) が要る。6章の台本を使う

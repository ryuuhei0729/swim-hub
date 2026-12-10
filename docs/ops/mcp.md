# MCP サーバ (apps/mcp) の運用

仕様は `docs/specs/mcp-server.md`。AI アプリ (Claude・ChatGPT) から利用者本人の SwimHub のデータを読む Cloudflare Worker (`swim-hub-mcp`、`mcp.swim-hub.app`)。PR1 の範囲は読み取りツール 7 本。

## 構成

| もの | 置き場所 |
|---|---|
| Worker | `apps/mcp` (web の Worker とは別) |
| OAuth のトークン・同意の状態 | Workers KV `OAUTH_KV` (本番と preview で別の namespace) |
| 本人確認 | Worker の `/authorize` (同意) → web の `/{locale}/mcp/authorize` (ログイン済みページ) → Worker の `/callback` |
| 受け渡しコード | `packages/shared/utils/mcpBridgeCode.ts`。`BRIDGE_SECRET` から HKDF で導いた鍵の AES-GCM で暗号化 (token_hash は URL に平文で出ず、Worker だけが取り出せる)・state に束縛・300 秒。1 回限りの保証は Worker の KV ではなく、(1) ライブラリの upstream トランザクション (state。`finishUpstream` が消費する) と (2) GoTrue の token_hash (`verifyOtp` で消費される) の2つ |
| ツール呼び出しログ | `mcp_tool_calls` (本文は保存しない。90 日で pg_cron が消す) |
| レート制限 | RPC `reserve_mcp_tool_call()` (1 分 30 回・1 日 500 回。日は日本時間の暦日) |

## Worker の secret (3 つだけ)

`wrangler secret put <名前>` で、本番は `--env` なし、preview は `--env preview` を付けて入れる。`service_role` は置かない。

| 名前 | 値 |
|---|---|
| `SUPABASE_URL` | Supabase プロジェクトの URL (本番は本番、preview は dev の DB) |
| `SUPABASE_ANON_KEY` | anon キー |
| `BRIDGE_SECRET` | web と共有する署名鍵。32 バイト以上のランダム値 (`openssl rand -base64 48`) |

vars (`wrangler.jsonc` に平文): `PUBLIC_ORIGIN`・`WEB_AUTHORIZE_URL`・`ACCESS_TTL_SECONDS`・`OPENAI_APPS_CHALLENGE`。

### OpenAI のドメイン確認 (`OPENAI_APPS_CHALLENGE`)

ChatGPT (OpenAI) の申請で、ドメインの所有確認のトークンを受け取る。`apps/mcp/wrangler.jsonc` の top-level `vars.OPENAI_APPS_CHALLENGE` にそのトークンを入れてデプロイすると、`GET https://mcp.swim-hub.app/.well-known/openai-apps-challenge` がトークンだけをプレーンテキストで返す (前後の空白・改行は付けない)。空のあいだは 404。secret ではなく公開される値なので vars でよい。preview (`env.preview`) には必要なら `env.preview.vars` に別途書く (vars は環境ごとで継承されない)。

## web 側の設定

web の Worker に、同じ `BRIDGE_SECRET` を `MCP_BRIDGE_SECRET` として secret に入れる (暗号化の鍵の元なので、web と Worker で必ず同じ値)。`/mcp/authorize` は GET では確認画面 (「{メール} で AI 連携しますか？」) を出すだけで、「連携する」を押したときの Server Action だけが `generateLink` を呼ぶ。`MCP_CALLBACK_URL` は `apps/web/wrangler.jsonc` の vars (本番 `https://mcp.swim-hub.app/callback`、preview `https://mcp-dev.swim-hub.app/callback`)。`/mcp/authorize` が `SUPABASE_SERVICE_ROLE_KEY` で `auth.admin.generateLink` を呼ぶ (既存の secret)。

preview の `WEB_AUTHORIZE_URL` (`https://dev.swim-hub.app/mcp/authorize`) と `PUBLIC_ORIGIN` (`https://mcp-dev.swim-hub.app`) は仮の値。preview の web と MCP の実際のドメインに合わせて直す。

## KV namespace の作成とデプロイの有効化

本番は 2026-12-09 に作成済み (KV namespace `swim-hub-mcp-oauth`、カスタムドメイン `mcp.swim-hub.app` は `wrangler.jsonc` の `routes` でデプロイ時に割り当てる)。preview は使っておらず、id は仮の値 (`0000…0002`) のまま。preview を使うときは次の手順で作る。

1. namespace を作る

   ```bash
   cd apps/mcp
   pnpm exec wrangler kv namespace create swim-hub-mcp-oauth-preview   # preview。出た id を控える (「OAUTH_KV」という名前の別プロジェクトの namespace があるので、その名前は使わない)
   ```

2. `wrangler.jsonc` の `kv_namespaces` の id を、控えた値に差し替えてコミットする
3. secret を入れる (上の表)
4. カスタムドメインは `wrangler.jsonc` の `routes` (`custom_domain: true`) に書く (本番は `mcp.swim-hub.app`。preview は `routes: []` なので、使うときに足す)
5. CI の `deploy-mcp` (main への push) と `deploy-mcp-preview` (feature ブランチの手動実行) は、それぞれ対象の環境 (本番は top-level の `kv_namespaces`、preview は `env.preview` の `kv_namespaces`) の id だけを見る。その id が仮の値のあいだは、警告を出してデプロイを飛ばす。差し替えた後の最初の実行から実際にデプロイされる

## 手元で動かす

```bash
cd apps/mcp
pnpm test        # vitest。Node 20.19.5 か 22.16.0 (Node 22 が要る: supabase-js が WebSocket を使う)
pnpm dev         # wrangler dev (Node 22.12 以上)。.dev.vars に上の 3 つの secret と、ローカル用の vars を置く。
                 # --local-upstream を付けているのは、routes のカスタムドメイン (mcp.swim-hub.app) にホストが書き換えられて PUBLIC_ORIGIN と合わなくなるのを防ぐため
```

## 審査用デモアカウント

Claude (Connectors Directory) と ChatGPT の審査員が、メールとパスワードでログインして使うアカウント。審査員は書き込み・削除も試すので、サンプルデータを入れ直す SQL (`supabase/scripts/mcp-demo-reset.sql`) で初期状態に戻せる。手で確かめる条件は Contract の M13。

要件と、それを満たす方法:

| 要件 | 方法 |
|---|---|
| メールとパスワードでログインできる (マジックリンク・メールのコード・2FA は不可) | メール確認済みのユーザーを作る。web のログインは `signInWithPassword` (`apps/web/contexts/AuthProvider.tsx`) |
| 本物の利用者ではない | SwimHub が管理するドメインのメールアドレス (`<デモ用アドレス>`) で作る。実際のアドレスと資格情報はリポジトリに入れず、パスワードマネージャに置く (申請フォームにはそこから貼る) |
| 無料プランのまま | 購読の行は作成時に free になる。課金・トライアルを入れない。入れていると SQL は中止する |
| 成人・保護者でない・チームに入れない | SQL が生年月日を 1998-04-01 にする。保護者・チーム所属 (退会済みの行も含む) なら SQL は何もせずに中止する (審査員が web でチームを作ると、以後この SQL は中止し続ける。下の「チームを作られたとき」) |
| オンボーディング済み | SQL が `users.onboarding_completed = true` と名前・性別・生年月日を入れる (下) |

### 作り方

1. Supabase の Dashboard (Authentication > Users > Add user > Create new user) で、メールアドレスとパスワードを入れ、「Auto Confirm User」を入れて作る。パスワードは `openssl rand -base64 18` などで作り、パスワードマネージャに保存する。
   admin API でもよい (`POST /auth/v1/admin/users` に `{"email": ..., "password": ..., "email_confirm": true}`、`service_role` のキーで。キーは手元の環境変数から渡し、履歴に残さない)。
2. 作ると `on_auth_user_created` トリガ (`handle_new_user`) が `public.users` の行 (名前は meta になければメールアドレス・性別 0・生年月日なし・`onboarding_completed = false`) と `user_subscriptions` (plan = free) を作る。何もしないと、ログインした直後に web は `/onboarding` へ飛ばす (`app/[locale]/(authenticated)/layout.tsx` が `onboarding_completed` を見る)。
3. 次の「サンプルデータの入れ方」を流す。オンボーディング (プロフィール) は SQL がまとめて済ませる。
4. 審査員の代わりに一度、web でメールとパスワードでログインし、ホームが開くこと (オンボーディングに飛ばないこと) を確かめる。

### サンプルデータの入れ方・戻し方

`supabase/scripts/mcp-demo-reset.sql` を Dashboard の SQL Editor (または psql) に貼って流す。入れるときも、審査員が書き込み・削除した後に戻すときも、同じ SQL を同じ手順で流す。何度流しても同じ状態になる。

1. ファイルの `v_email text := 'REPLACE_WITH_DEMO_EMAIL';` をデモアカウントのメールアドレスに書き換えて流す (書き換えた版は保存・コミットしない)。作ったばかりのアカウントへの初回だけ、`v_initialize boolean := false;` も `true` に書き換える。2 回目以降 (戻すとき) は false のまま。メールの書き間違いで別の利用者の記録を消さないための安全装置で、次の 2 つで守る
   - `v_initialize = false` のとき、`users.name` が `SwimHub Demo` でなければ中止する (初回に SQL が名前をこれにする)
   - `v_initialize = true` のとき、作ったばかりのアカウント (名前がメールアドレスのまま・オンボーディング未済) でなければ中止する。記録・練習・目標・大会が 1 件でもあっても中止する。初回はアカウントを作った直後、ログインする前に流す
   - 審査員が web で名前を変えると、false でも中止する。SQL Editor で `update public.users set name = 'SwimHub Demo' where id = '<デモの id>';` と名前を戻してから流す
2. 成功すると `NOTICE: mcp-demo-reset: <メール> (id=...) のサンプルデータを入れ直した` が出る。止まったときは `ERROR: mcp-demo-reset: ...` の理由が出て、何も変更されていない (トランザクションごと巻き戻る)

入る内容 (日付は流した日 (日本時間) からの相対):

| もの | 件数 | 中身 |
|---|---|---|
| 練習 | 7 | 2〜140 日前。練習ログ 14 件・練習タイム 105 件 (1 ログあたり最大 15 件) |
| 大会 | 4 | 22 日前 (短水路)・97〜96 日前 (長水路・2 日間)・214 日前 (短水路) と、45 日先の短水路 (目標の期限。記録は無い) |
| 記録 | 20 | 50m Fr 短水路が 4 件 (25.84・26.12・26.43・26.71)、100m Br・200m IM・100m Fr ほか。ラップ 18 件 (1 記録あたりゴールを除いて最大 3 件) |
| 目標 | 2 | 50m Fr 25.50・100m Br 1:12.00。どちらも 45 日先の大会に紐付く。現在のベストは 25.84・1:13.42 (短水路の自己ベスト) |
| マイルストーン | 5 | 目標 1 が 3 件 (達成 1) = 達成率 33.3%、目標 2 が 2 件 (達成 1) = 50% (アプリと同じ形の練習タイム目標 `reps_time` と自由記述 `other`) |

無料プランの上限 (ラップ 3 件/記録・練習タイム 18 件/ログ) の内側に収めてある。「直近 1 年の 50m Fr 短水路の記録を一覧にして」に 4 件で答えられる。

SQL が直接消すのは、`user_id` が対象ユーザーの goals と、`user_id` が対象ユーザーで `team_id` が NULL の records・practices・competitions (goals に `team_id` は無い)。次の行は連鎖して消える。

- goals → milestones → milestone_achievements
- records → split_times・record_feedbacks・record_split_limit_exemptions
- practices → practice_logs → practice_times・practice_log_tags・practice_log_time_limit_exemptions
- competitions → entries・relay_records

練習・大会の画像は `practices` / `competitions` の `image_paths` 列 (別テーブルは無い) なので行ごと消えるが、Storage のファイルは残る。練習タグ・テンプレート・購読・`mcp_tool_calls`・`mcp_rate_limits` は触らない (審査員が足したタグ・テンプレートは残る)。

本番に流すときの注意:

- 対象は `auth.users` のメールアドレスで決める (大文字小文字は区別しない)。1 件に決まらなければ中止する。メールアドレスを他の利用者のものに書き換えたまま流さない。SQL は保護者・チーム所属・無料でない利用者を拒み、さらに初回は作ったばかりのアカウント、2 回目以降は名前が SwimHub Demo のアカウントでなければ拒む
- 流す前に、`select id, email from auth.users where lower(email) = lower('<メール>')` で 1 件・デモアカウントだと確かめる
- 戻すたびに行を作り直す。大会・記録・練習・練習ログ・目標・マイルストーンの `id` は同じ値 (対象ユーザーの id から決まる) で、練習タイム・ラップの `id` は毎回変わる。`created_at` は各行の日付 (流した日ではない)。審査員が書いた行は消える
- 本番の審査員は Claude・ChatGPT の両方でつなぐので、審査の前後と、書き込みを試された後に流す

### 運用上の注意

- 週次利用レポートの利用者数 (書き込みをしたユーザー・MCP 利用者) に混ざる。審査員が書き込む週と、`mcp_tool_calls` の呼び出し回数は、その週のメールから手で差し引く。レポートに除外の仕組みは無い。サンプルデータは `created_at` を各行の日付に合わせてあるが、直近の練習 (2 日前・6 日前など) と、達成日が直近のマイルストーン (`achieved_at`) は、入れ直した週に入ることがあり、入れ直しだけで数えられることがある
- 審査員が web でチームを作る・入ると、`team_memberships` に行ができ、以後この SQL は「チームに所属しているので中止」で止まり続ける。戻すには、先にそのアカウントでチームを抜ける (自分が作ったチームは削除する) か、SQL Editor でそのユーザーの `team_memberships` の行 (と、作られたチーム) を確かめて消してから流す。消す前に、そのチームが審査員以外の利用者のものでないことを確かめる
- レート制限 (1 分 30 回・1 日 500 回。日は日本時間の暦日) に審査員が当たり得る。ツールは HTTP 200 のまま `rate_limited` と `retry_at` を返す。1 分の枠は待てば解ける。1 日の枠に当たったら翌日 0 時 (日本時間) まで使えない。枠は `mcp_rate_limits` に数えていて、戻し方の SQL はこのテーブルを触らないので戻らない。申請の自由記述欄にもこの上限を書いておく
- 申請の「デモアカウント」欄には、メールアドレスとパスワードをパスワードマネージャから貼る。審査が終わったら、パスワードを変えるか、ユーザーを消す (削除は Dashboard の Users から。個人の記録は連鎖して消える)

## 既知の挙動

- web・mobile のログアウト (既定の global) で、MCP の連携は切れる。次のツール呼び出しが 401 になり、AI アプリが再接続を求める
- 保護者アカウントは MCP を使えない。`/callback` で断り、その連携のために作った Supabase セッションを消す
- ツールを呼ぶたびに `getUser` で Supabase のセッションを確かめる。通信の一時失敗は 503 (再認可を求めない)
- レート制限の上限に達したツール呼び出しは、HTTP 200 のまま `isError: true`・`code: "rate_limited"`・`retry_at` を返す。予約の RPC に届かないときは 503 で、制限を通さない

## 連携の一覧・解除 API (`/grants`)

web のアカウント設定とモバイルの「AI と連携」が使う。どちらも `Authorization: Bearer <Supabase の access_token>` を要し、Worker が `auth.getUser` で確かめる。対象の利用者は確かめた JWT の user id だけで決まり、パス・クエリ・ボディからは取らない (service_role・`BRIDGE_SECRET` は使わない)。CORS のヘッダは付けない (web はサーバー側の Server Action から、モバイルはネイティブの fetch で呼ぶ)。

| 要求 | 応答 |
|---|---|
| `GET /grants` | 200 `{ "grants": [{ "id", "client_name", "created_at" }] }`。連携した日の新しい順。`client_name` は連携時に控えた名前 (無ければ登録クライアントの名前、それも無ければ null)。`created_at` は ISO 8601 |
| `DELETE /grants/:id` | 本人の grant を解除して 204。他人の id・無い id・形の不正な id は 404 |
| 上記以外のメソッド | 405 (`Allow` つき) |
| 共通 | JWT が無い・失効・改ざんは 401、Supabase に届かないときと KV の障害は 503 (`Retry-After`) |

- 解除は KV の結果整合で、他の拠点に届くまで最大 60 秒ほどかかる見込み。MCP 専用の Supabase セッションの行は期限まで残るが、Worker は grant の中身の鍵を持たないので使われない
- scope は `swimhub` だけ (すべてのツールを使える)。クライアントが何を求めても (scope 無し・旧 `mcp:read` を含む) 新しい grant は `swimhub` になる。旧 scope だけの grant のトークンは `/mcp` が 403 (`insufficient_scope`) で拒否するので、AI アプリでつなぎ直す
- 連携の期限は、使っている間は延び、30 日使わなければ切れる (`refreshTokenIdleTTL`)。DCR で登録したクライアントは既定の 90 日で消えるが、`/token` が成功するたびにライブラリが延ばすので、使っている間は消えない
- 13 歳未満 (日本時間の今日の時点。13 歳の誕生日の当日から連携できる) は `/callback` で断り、grant を作らずセッションを消す。生年月日が未入力なら通す

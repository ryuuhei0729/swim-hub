# SwimHub MCP サーバ — Sprint Contract

- 状態: ユーザー承認済み (2026-12-09)。フェーズ 0 のスパイク完了。PR1 実装中
- 規模: L (OAuth・migration・課金判定・3アプリ共有の Supabase に影響)
- 根拠の調査: Planner・PdM の報告 (2026-12-09)。要の主張は PM が migration とコードで再確認済み

## 1. 目的

利用者が Claude・ChatGPT との会話で、自分の SwimHub のデータを読み、練習ログと大会記録を作成・修正・削除できるようにする。

想定する使い方:

- 「今日の練習これです (ホワイトボードの画像)。SwimHub に登録して」
- 「(Result of Swimming の URL か結果のスクショ) これ登録して」
- 「さっきの記録、タイムを 1:02.45 に直して」「やっぱり削除して」
- 「直近1年間の 50m Fr 短水路の記録を一覧にして」

## 2. 決定事項

| 項目 | 決定 | 理由 |
|---|---|---|
| 料金 | 無料プランでも連携・全ツールを使える。上限はアプリと同じ | AI の費用は利用者側の負担。DB トリガが上限を強制している。ChatGPT はアップグレード誘導を禁止 |
| 無料プランの上限 | ラップ 3件/記録、練習タイム 18件/ログ (`FREE_PLAN_LIMITS`) | アプリと同じ |
| 上限を超えるリクエスト | 書き込む前に件数を確かめ、1件も書かずに説明を返す。作成は親 (練習・大会) と子 (ログ・記録・タイム・ラップ) を1つのトランザクションにする RPC (`SECURITY INVOKER`) で行う | スパイクで実測: 1文の INSERT ならタイムは0件になるが、親の練習と練習ログが残る。1行ずつなら18件だけ保存される |
| Premium の判定 | `user_subscriptions` の本人の行を `checkIsPremium()` で判定。3アプリのどこで買った Premium でも有効。呼び出しのたびに判定 | 統一課金。`product_id` は DB に無い |
| AI に渡すトークン | Supabase の JWT は渡さない。`workers-oauth-provider` で MCP 専用のトークンを発行する | Supabase OAuth server (beta) のトークンは PostgREST・3アプリの退会 API に通り、範囲の制限と上限を迂回できる |
| DB への書き込み | Worker は利用者本人の権限で書く。service_role は Worker に置かない | service_role では RLS と無料上限トリガ (`auth.uid()` が NULL で素通り) が効かない |
| 読み取りの絞り込み | 全クエリに `user_id = 本人` を明示する | `records` の RLS はチーム管理者にメンバーの記録も見せる |
| 修正・削除の範囲 | 本人の記録すべて (アプリで作ったものも含む)。1件ずつ | ユーザー決定 (2026-12-09) |
| 種目・距離・水路・大会の修正 | できる。水路は大会の属性として扱う (4章の規則) | ユーザー決定 (2026-12-09)。記録の水路は大会の水路にトリガで揃えられる (`20261121000000_sync_record_pool_type_with_competition.sql`) |
| Result of Swimming | SwimHub は取りに行かない。利用者の AI が URL を読む (読めなければスクショ) | このマシンの IP は ROS に止められている。サイトは SPA で WAF がある |
| 画像 | AI が読んだ中身だけを保存する。画像ファイルは保存しない | MCP でツールへ画像ファイルを渡すのが難しい |

## 3. 構成

- 新しい Worker `swim-hub/apps/mcp` (名前 `swim-hub-mcp`、ドメイン `mcp.swim-hub.app`)。web の Worker (OpenNext) とは分ける
- OAuth: `workers-oauth-provider`。S256 PKCE・DCR・RFC 9728 の protected resource metadata。トークンの保存は KV (`OAUTH_KV`、本番と preview で別)
- 同意画面: Worker の `/authorize` が出す (ライブラリの `beginConsent`・`approveConsent` がフレーム禁止・cookie への束縛・1回限りを担う)。クライアント名・戻り先のホスト名・できること (読み取り・作成・修正・削除) を表示する。クライアント名を query で web に渡して表示する方式は、偽装できるので採らない
- 本人確認 (スパイクで確定): 同意の後、Worker は `beginUpstream` で state を作り、web の `/{locale}/mcp/authorize?state=...` (ログイン済みページ、既存のログインを使う) へ送る。web は GET では確認画面 (「{メールアドレス} で AI 連携しますか？」と [連携する]) だけを出す。[連携する] (Server Action の POST) のときだけ、service_role の `auth.admin.generateLink({type:'magiclink'})` で `token_hash` を作り、`BRIDGE_SECRET` から HKDF で導いた鍵で AES-GCM 暗号化した短命のコード (中に state と期限 300秒) にして、Worker の固定の `/callback` に戻す (open redirect を防ぐため戻り先は固定)。1回限りは、ライブラリの upstream トランザクション (state の消費) と GoTrue の token_hash の消費の2つで担保する。Worker が anon キーで `verifyOtp` して MCP 専用の Supabase セッションを新しく作り、暗号化された props に持つ。ブラウザには Supabase の refresh token が流れない
- Worker の env は `SUPABASE_URL`・`SUPABASE_ANON_KEY`・`BRIDGE_SECRET` だけ。service_role は web にだけ置く
- トークンの寿命: MCP のアクセストークンは `min(設定値 3000秒, Supabase JWT の残り - 30秒)`。`tokenExchangeCallback` の refresh で `refreshSession` し、新しい refresh token を props に保存する。Supabase が 4xx なら `invalid_grant`、通信失敗・5xx なら `temporarily_unavailable`
- 失効の検出: ツールを呼ぶたびに `getUser` で Supabase のセッションを確かめる (平均 15ms)。セッションが無い (`AuthSessionMissingError` など) なら 401 と `WWW-Authenticate: Bearer error="invalid_token", resource_metadata=...` を返して再認可に誘導する。通信の一時失敗 (`AuthRetryableFetchError`) は 503 にする (再認可を強いない)
- protected resource metadata は `/.well-known/oauth-protected-resource/mcp` (パス付き) で返す。パス無しは 404 (ライブラリの挙動)
- 依存: `@cloudflare/workers-oauth-provider` 1.3.0・`@modelcontextprotocol/sdk` 1.32.2 の `WebStandardStreamableHTTPServerTransport` (ステートレス・Durable Object 不要)。wrangler は Node 22.12 以上で動かす
- 保存・検証は `packages/shared` から deep import する (barrel は react-query を引く恐れがあるので避ける)
- 日付: Worker は UTC で動く。「今日」の既定値は `format(toZonedTime(new Date(), "Asia/Tokyo"), "yyyy-MM-dd")`

## 4. ツール

共通:

- 全ツールに `title`・`readOnlyHint`・`destructiveHint`・`openWorldHint` を明示する (Claude・ChatGPT のディレクトリ要件)
- 返り値は `content` (テキスト) と `structuredContent` の両方。種目は `100m Br`、タイムは `formatTime` の形式 (`1:02.34`・`31.20`)
- 生の行・内部列・生年月日・性別・メールは返さない
- 種目の入力は `style: Fr|Br|Ba|Fly|IM`・`distance`・`pool: "25m"|"50m"`。`toStyleCode()` と `styles` の照合で `style_id` に解決する
- タイムの入力は `1:02.34` か `62.34`。`quickTimeParser` の略記 (`31-2`) は受けない
- 作成・修正・削除の返り値には、対象の ID と表示形式の要約を含める (「さっきの記録」を AI が特定できるように)
- エラーは `isError: true` と `code`・`field`・直し方を書いた日本語の文で返す。生の Postgres・RLS エラーは返さない (`UserFacingError` の方式)
- 保護者アカウントの書き込みは「このアカウントは閲覧専用です」と返す

### 読み取り (`readOnlyHint: true`)

| ツール | 入力 | 返り値 |
|---|---|---|
| `list_my_records` | `style?`・`distance?`・`pool?`・`from?`・`to?`・`limit` (既定 20・最大 50)・`cursor?` | 日付・大会名・種目・タイム・水路・ベストかどうか・メモ・ID |
| `get_my_best_times` | `pool?`・`style?` | 種目×水路ごとのベスト・達成日・大会名 |
| `get_event_progress` | `style`・`distance`・`pool`・`from?`・`to?` | 時系列のタイム・ベスト・直近との差・件数 |
| `list_my_practices` | `from`・`to`・`limit` | 日付・タイトル・場所・メニューの要約・ID |
| `get_my_practice` | `practice_id` | メニュー (種目・本数×セット・サークル) と各タイム |
| `list_my_goals` | `status?` | 目標の種目・タイム・期限・現在のベスト・達成率 |
| `list_my_competitions` | `from?`・`to?`・`upcoming?` | 大会名・日付・場所・水路・出場種目と結果 |

### 作成 (`readOnlyHint: false`・`destructiveHint: false`)

| ツール | 入力 | 返り値 |
|---|---|---|
| `create_practice_log` | `request_id` (UUID・必須)・`date`・`title?`・`place?`・`note?`・`logs[]` (`style`・`swim_category`・`distance`・`rep_count`・`set_count`・`circle?`・`note?`・`times?`) | 保存した内容の要約・ID・`already_saved` |
| `create_competition_result` | `request_id`・`competition` (`{id}` か `{title, date, end_date?, place?, pool}`)・`results[]` (`style`・`distance`・`time`・`splits?`・`reaction_time?`・`note?`) | 大会名と各種目の結果・ベスト更新の有無・ID |

- 冪等: `UUIDv5(namespace, userId + ":" + request_id)` を主キーにする。重複したら上書きせず、既存の内容を `already_saved: true` で返す
- ホワイトボードの表記 (Kick・Pull・Drill・Choice・S1 など) を `swim_category`・`style` のどの値に入れるかを、ツールの入力スキーマで列挙して決める (`practice_logs.style` は CHECK 制約の無い text 列なので、書き込みは canonical の値に限る)

### 修正 (`readOnlyHint: false`・`destructiveHint: true`)

| ツール | 直せる |
|---|---|
| `update_my_record` | タイム・リアクションタイム・メモ・ラップ・種目・距離・大会 (別の大会へ移す)・水路 (大会に紐づかない記録だけ) |
| `update_my_competition` | 大会名・日付・終了日・場所・水路 |
| `update_my_practice_log` | 種目・本数・セット数・サークル・距離・メモ・各タイム |
| `update_my_practice` | 練習の日付・タイトル・場所・メモ |

種目・距離・水路・大会の規則:

- 種目・距離: 変更後の組み合わせを `isInvalidCombination` で確かめる。既存のラップに変更後の距離以上の地点があれば (例: 100m → 50m でラップ 75m・100m)、拒否して「ラップも一緒に指定してください」と返す。新しいラップを同じ呼び出しで渡せば一緒に入れ替える
- 水路: 記録の水路は大会の水路に従う。大会に紐づく記録の水路を直す依頼は、`update_my_competition` で大会の水路を変える。その大会の他の記録も一緒に変わるので、返り値に「この大会の記録 N件の水路も 短水路 → 長水路 に変わりました」と件数を書く。大会に紐づかない記録だけは `update_my_record` で水路を直接変えられる
- 大会を移す: 移し先は本人の個人の大会 (`team_id` なし) の ID か、新しく作る大会の情報。記録の水路は移し先の大会の水路に揃える。移した結果、元の大会に記録が残らなくても、元の大会は消さない
- 種目・距離・水路が変わると、ベストタイムの扱いも変わる。返り値に「ベストタイムが変わった種目」を書く

- 返り値は変更前後を並べる (「100m Br 1:02.34 → 1:02.45 に修正しました」)
- ラップ・練習タイムの入れ替えは、削除と入れ直しを1つのトランザクションにする RPC で行う。既存の `replaceSplitTimes` は2つの操作が別々で、入れ直しが失敗すると元の行が消える
- `destructiveHint: true` にする理由: 既存の値を上書きするため (ChatGPT・Claude の定義)

### 削除 (`readOnlyHint: false`・`destructiveHint: true`)

| ツール | 対象 |
|---|---|
| `delete_my_record` | 本人の記録 1件 (ラップも一緒に消える) |
| `delete_my_practice` | 本人の個人の練習 1件 (練習ログ・タイムも一緒に消える) |

- 削除した内容を表示形式で返す。元には戻せない (論理削除の列が無い)
- まとめての削除はしない

### 修正・削除の対象外

- チームの練習 (`practices.team_id` あり) と、チームに紐づく記録 (`records.team_id` あり)。「チームで管理されているデータは SwimHub のアプリから操作してください」と返す
- 他人のデータ (RLS で見えても対象外)
- チームの大会への移動と、チームの大会の修正

## 5. migration

| 内容 | 備考 |
|---|---|
| `records`・`competitions`・`practices`・`practice_logs` に `created_via text NOT NULL DEFAULT 'app' CHECK (created_via IN ('app','mcp'))` | 集計用の目印。本人が任意の値を書けるので監査には使わない |
| `mcp_tool_calls` (`user_id`・`tool`・`client_name`・`status`・`error_code`・`duration_ms`・`created_at`) | 本文 (タイム・メモ) は保存しない。90日で消す。RLS・GRANT・週次レポートの分類を同じ migration に入れる |
| レート制限の RPC | 既存の `atomic_usage_reservation_rpc` と同じ方式 (`INSERT ... ON CONFLICT DO UPDATE ... WHERE count < limit`)。初期値 30回/分・500回/日 |
| ラップ・練習タイムを1つのトランザクションで入れ替える RPC | `SECURITY INVOKER` にして、RLS と無料上限トリガを効かせる |

## 6. フェーズ

| フェーズ | 内容 |
|---|---|
| 0. スパイク (マージしない) | 2026-12-09 に完了 (ブランチ `ryuuhei0729/mcp-spike`)。ローカルの検証に加え、Claude Code (v2.1.332) を実クライアントにして localhost の Worker に接続し、メタデータの探索 → OAuth → `list_my_records` で本人の2件だけが返ることを確認した。claude.ai からの接続は PR1 の preview で M1 として確かめる |
| PR1 | migration・`apps/mcp` の土台 (OAuth・判定・レート制限・ログ)・web の同意画面・読み取りツール 7本・CI のデプロイ |
| PR2 | 作成ツール 2本・冪等・検証・エラー文 |
| PR2b | 修正ツール 4本・削除ツール 2本・入れ替えの RPC |
| PR3 (別の Contract) | プライバシーポリシーと規約の追記・公開ドキュメント・デモアカウント・設定画面の「AI と連携」(連携の解除)・ディレクトリへの申請 |

## 7. 完了条件 — 自動で検証

| # | 条件 | 検証方法 |
|---|---|---|
| A1 | 全ツールに `title`・`readOnlyHint`・`destructiveHint`・`openWorldHint` が明示され、名前が 64 字以内。修正・削除は `destructiveHint: true` | 単体テストでツール定義を走査 |
| A2 | 返り値が表示規約どおりで、内部列・生年月日・性別・メールを含まない | 単体テスト (文字列の厳密一致) |
| A3 | 種目・距離・水路の組み合わせ、タイム、日付が不正なら、直し方つきの `isError` を返す | 単体テスト |
| A4 | 無料ユーザーで上限 (ラップ 4件以上・練習タイム 19件以上) を超える作成・修正は、1行も書かずに説明を返す。上限内なら保存できる | 単体テスト + pgTAP |
| A5 | Premium は上限なしで保存できる。期限切れ・解約済みは次の呼び出しから上限が戻る。判定は呼び出しのたびに行う | 単体テスト (2回目の呼び出しで `user_subscriptions` を取り直すことを確かめる) |
| A6 | 同じ `request_id` の再送で行が増えず、上書きもせず `already_saved: true` を返す | 単体テスト + pgTAP |
| A7 | チーム管理者で他人の記録が見える状態でも、読み取り・修正・削除の対象に他人の行が入らない | pgTAP |
| A8 | `created_via` の追加後も、既存の web・mobile (ストアの旧版を含む) の INSERT が既定値 `'app'` で通る。不正な値は CHECK で拒否 | pgTAP |
| A9 | 保護者アカウントの作成・修正・削除は「閲覧専用」と返す | pgTAP + 単体テスト |
| A10 | ラップ・練習タイムの入れ替えで、入れ直しが失敗したら元の行が残る | pgTAP (上限トリガで失敗させる) |
| A11 | チームに紐づく練習・記録の修正・削除は拒否する | pgTAP + 単体テスト |
| A12 | 新しいテーブルの RLS・GRANT・週次レポートの分類が揃っている | pgTAP `20_weekly_usage_report` の K-1 が緑 |
| A13 | レート制限が分・日の両方で効き、同時に呼ばれても上限を超えない | pgTAP |
| A14 | 未認証は 401 と `WWW-Authenticate: Bearer resource_metadata=...`。`/.well-known/oauth-protected-resource/mcp` と `/.well-known/oauth-authorization-server` を返し、`code_challenge_methods_supported: ["S256"]`、`resource` が URL と一致。Supabase のセッションが失効していれば `error="invalid_token"` の 401、refresh は `invalid_grant`。通信の一時失敗は 503 | 統合テスト (wrangler dev) |
| A15 | Worker の env は `SUPABASE_URL`・`SUPABASE_ANON_KEY`・`BRIDGE_SECRET` だけで、service_role が無い。ログと応答に Supabase の JWT・MCP のトークンが出ない | 設定と secret 一覧の確認・ログ出力のテスト |
| A21 | web から Worker へ渡すコードは、使い回し・別の state・期限切れ・署名の改ざんをすべて拒否する。`/callback` のエラーは 500 ではなく説明つきの画面を返す | 統合テスト |
| A22 | 作成で途中の行が拒否されたら、親 (練習・大会) も含めて何も残らない | pgTAP |
| A16 | 「今日」の既定値が日本時間で決まる (JST 0〜9時の境目) | 単体テスト (`TZ` を固定) |
| A17 | 型チェック・lint・既存のテストが緑 | `pnpm type-check`・`pnpm lint`・`pnpm test:unit` |
| A18 | 種目・距離の変更で、変更後の距離に合わないラップがあれば拒否し、新しいラップを一緒に渡せば1つのトランザクションで入れ替わる | 単体テスト + pgTAP |
| A19 | 大会の水路を変えると、その大会の本人の記録の水路が揃い、返り値の件数と一致する。大会に紐づく記録の水路を `update_my_record` で直接変える依頼は拒否する | pgTAP + 単体テスト |
| A20 | 記録を別の大会へ移すと、記録の水路が移し先の大会に揃う。移し先がチームの大会・他人の大会なら拒否する | pgTAP |

## 8. 完了条件 — 手で確認

| # | 条件 |
|---|---|
| M1 | Claude のカスタムコネクタに URL を入れ、ログインと同意を経て接続できる |
| M2 | 「直近1年の 50m Fr 短水路の記録を一覧にして」に、表示形式のタイムで答えられる |
| M3 | ホワイトボードの画像から練習ログを登録でき、web と mobile の画面に正しく出る |
| M4 | Result of Swimming の URL (AI が読めなければスクショ) から大会記録を登録できる |
| M5 | 「さっきの記録のタイムを直して」「種目を 100m Br に直して」「別の大会に移して」「大会を長水路に直して」「削除して」が、AI アプリの確認を経て反映され、web と mobile の画面でも正しく見える |
| M6 | 同じ依頼を再送しても二重登録されない |
| M7 | 無料ユーザーで上限を超えると説明が返り、何も保存されない。Premium にすると次の呼び出しから保存できる |
| M8 | Claude に渡ったトークンで Supabase を直接呼んでも何も読めない |
| M9 | ChatGPT でも動く (手元で確かめられなければ、理由を書いて外す) |

## 9. スコープ外

- チームのデータの読み書き
- まとめての削除・削除の取り消し
- 画像・動画の保存
- SwimHub から Result of Swimming を取りに行くこと
- アップグレードへの誘導 (プランの説明だけを返す)
- PR3 の内容 (別の Contract)

## 10. 既知のリスク

- web・mobile のログアウト (既定の global) で、MCP の連携は切れる (スパイクで実測。`local` では切れない)。切れると 401 → refresh が `invalid_grant` になり、AI アプリが再接続を求める。ログアウトを `local` に変えると安全面で後退するので、global のまま「ログアウトすると AI 連携の再接続が必要」と案内する (PM 判断)
- `generateLink` を使うので、Supabase の監査ログに連携のたびに `user_recovery_requested` と `login` が残る (メールは送られない)
- ツールを呼ぶたびに `getUser` の往復 (平均 15ms) がかかる
- スパイクでは pnpm の hoisting で、`apps/mcp` が指定と違う版 (`supabase-js` 2.99.1・ルートの wrangler 4.151.0) を読んでいた。PR1 で lockfile の specifier を揃える
- AI の読み間違い (32.5 秒が 3:25 になるなど) は防げない。保存後の要約で利用者が気づく形にする
- ChatGPT のアプリ規約の文言は Planner の要約経由。申請前に原文を読み直す
- 利用規約・プライバシーポリシーに外部 AI 連携の記載が無い。一般に案内する前 (PR3) に追記が必要

## 11. PM の裁定 (2026-12-09、QA Phase A の質問への回答)

| # | 論点 | 裁定 |
|---|---|---|
| 1 | 保護者アカウントと `guardian_read_only_guard` | 保護者アカウントは MCP を使えない。Worker の `/callback` で保護者 (`is_guardian_account`) と分かったら、grant を作らず「保護者アカウントでは AI 連携を使えません」の HTML を返す。新しいテーブル (`mcp_tool_calls`・`mcp_rate_limits`) にも他のテーブルと同じく保護者のトリガを付け、25 番の「全テーブルに付いている」を崩さない。保護者は自分の水泳データを持たず、閲覧専用の作りを例外で崩す理由が無い |
| 1b | 保護者で拒否したときの Supabase セッション | `/callback` で `verifyOtp` により作ったセッションは、拒否した時点でそのセッションだけを `signOut({ scope: "local" })` で消す (失敗しても拒否の画面は返す)。Phase B で QA がセッションが残らないことを確かめる |
| 2 | 読み取りに含めるチームのデータ | `user_id = 本人` の行はチームに紐づいていても含める (本人の記録・本人の練習ログ)。練習・大会の行は、本人の行の入れ物としてだけ返す (チームの練習の中の本人のログ、本人の記録がある大会)。他のメンバーの行・入れ物だけの行 (本人の行が無いチームの練習・大会) は返さない |
| 3 | 引き継ぎ (`is_relaying`) とベスト | アプリと同じ扱いにする。`packages/shared/api/records.ts` のベストの組み立て (引き継ぎは `relayingTime` に分ける) を再利用し、MCP 用に別の規則を作らない |
| 4 | 「直近との差」「達成率」「目標の現在のベスト」 | 「直近との差」は、期間内で最新のタイムから1つ前のタイムを引いた値 (`+0.35` / `-0.12`)。達成率と現在のベストは、アプリの `packages/shared/utils/` (goal・milestone 系) の既存の計算を再利用する。新しい定義を作らない |
| 5 | レート制限 | 上限に達したら HTTP は 200 のまま、ツールのエラー (`isError: true`・`code: "rate_limited"`・再試行できる時刻) を返す。RPC の通信失敗は 503 (再試行) にし、制限を通さない。`tools/list` は数えない。日の区切りは日本時間の暦日 |
| 6 | A15 の env | 解釈どおり。secret は `SUPABASE_URL`・`SUPABASE_ANON_KEY`・`BRIDGE_SECRET` の3つだけ。`PUBLIC_ORIGIN` などの vars は置いてよい |
| 7 | PR1 の同意画面の表示 | PR1 では実際にできる「読み取り」だけを表示する。PR2・PR2b で作成・修正・削除を足すときに文言を足す (カスタムコネクタの段階なので、既存の連携の再同意は求めない) |
| 8 | 検証方法の読み替え | 認める。A13 の同時呼び出しは Phase B の並行スクリプトで、A14 の wrangler dev は Phase B で確かめる |
| 9 | チームメイトの個人記録は見えるがラップは見えない RLS | 既存の不整合でスコープ外。最終報告の「任意の改善」に載せる |

## 12. PM の裁定 (2026-12-09、PR1 の Reviewer 指摘)

直す:

| # | 指摘 | 直し方 |
|---|---|---|
| R1 | 受け渡しコードの中身 (token_hash) が平文で URL に載り、GoTrue の OTP 期限 (3600秒) まで state と無関係に使える | payload を AES-GCM で暗号化する (鍵は `BRIDGE_SECRET` から HKDF で導く。Web Crypto)。`token_hash` は Worker でしか取り出せない |
| R2 | レート制限の窓が境目で過去に巻き戻る | `window_start = GREATEST(r.window_start, EXCLUDED.window_start)` |
| R3 | オンボーディング前の利用者は layout のリダイレクトで state を失う | layout で `/mcp/` のときだけ query も `redirect_to` に載せる |
| R4・R5 | `/mcp/authorize` は GET で開くだけで generateLink が走る / どのアカウントで連携するかを見せない (共用端末で別の人が連携される) | GET は確認画面 (「{メールアドレス} で AI 連携しますか？」と [連携する]) だけを出し、generateLink は POST (Server Action) のときだけ呼ぶ。既存の `OtherAccountNotice` の作りに合わせる |
| R6 | 「1回限りは Worker が KV で行う」というコメントと ops の記述が実装と違う | 実装 (ライブラリの upstream トランザクションの消費と GoTrue の token_hash の消費) に合わせて直す |
| R7 | CI の KV id の判定が本番と preview を区別せず、本番のデプロイが黙って飛ぶ | 対象の env の id だけを判定する |
| R9 | 知らない入力キーを黙って捨て、絞り込まれていない結果を返す | 入力スキーマを `.strict()` にし、`invalid_input` を返す |
| R10 | 件数の上限で黙って切り捨てる (`list_my_practices`・`list_my_competitions`) | 続きがあるときは `has_more: true` を返す。`list_my_competitions` に `limit` (既定 20・最大 50) を足す。個人の練習の問い合わせもページ送りする |
| R11 | 同じ日の記録の順序が UUID で決まり「直近との差」が不定 / 差の表示を手書きしている | 同じ日は `created_at` で順序を決める。差の表示は shared の `formatTimeDiff` を使う |
| R15 | `/callback` が途中で失敗すると、作った Supabase セッションが残る | 失敗したときもそのセッションだけを `signOut({ scope: "local" })` で消す (裁定1b と同じ) |
| テスト | middleware の query 保持・確認画面・1000件を超えるページ送り・窓の巻き戻りのテストが無い | QA が足す |

直さない (最終報告の任意の改善に載せる): R8 (Node 20 で mcp のテストが落ちる。CI は 22)・R12 (サークルの表示がアプリと違う)・R13 (週次レポートの表示名)・R14 (/authorize の GET と POST のエラーの扱い)・R16 (日の区切りを TS と SQL で二重に計算)・R17 (Supabase Auth の IP 単位の制限)・R18 (同意画面が日本語だけ)・R19 (batch のレート制限の応答形)・R20 (ツール定義の型検査が `as unknown as` で外れている)・テストの部分一致 (実害なし)

## 13. PR2 (作成ツール) の細部 (2026-12-09 PM 裁定)

| 項目 | 決定 |
|---|---|
| 1つのトランザクションで書く | RPC `mcp_create_practice_log(p_payload jsonb) returns jsonb` と `mcp_create_competition_result(p_payload jsonb) returns jsonb` を新しく作る。`SECURITY INVOKER`・`search_path = public` にして、RLS と無料上限トリガ・保護者トリガをそのまま効かせる。親と子を1つの関数の中で書くので、途中で拒否されたら親も残らない (A22) |
| 冪等 | Worker が `UUIDv5(namespace, userId + ":" + request_id)` で親の id を、`UUIDv5(親の id, 子の通し番号)` で子の id を決めて payload に入れる。RPC は親の id が本人の行として既にあれば、何も書かずに既存の内容を `already_saved: true` で返す (上書きしない) |
| 作成元 | RPC が書く行は全部 `created_via = 'mcp'`・`user_id = auth.uid()` |
| 練習 | 個人の練習として作る (`team_id` は null)。`practice_logs.style` は canonical (`Fr`/`Br`/`Ba`/`Fly`/`IM`) だけを受け付ける。`swim_category` は `Swim`/`Pull`/`Kick` (省略時 `Swim`)。ドリルや Choice などはメモ (`note`) に書く |
| 大会 | `competition` が `{id}` なら、本人の個人の大会 (`user_id = 本人` かつ `team_id` が null) に限る。それ以外は `not_found`。`{title, date, ...}` なら個人の大会を新しく作る。記録の水路は大会の水路にそろえる |
| 無料プランの上限 | Worker が書く前に件数を確かめ、上限 (練習タイム 18件/ログ・ラップ 3件/記録) を超える依頼は何も書かずに `code: "plan_limit"` と、上限と直し方 (絞る・分ける) を書いた文を返す。DB のトリガは二重の防御として残る (判定の直後に解約された場合も、RPC ごと巻き戻る) |
| エラーの code | `invalid_input` (field つき)・`plan_limit`・`not_found`・`read_only_account` (保護者)・既存の `rate_limited` |
| 返り値 | 保存した内容の要約 (表示形式)・作った行の id・`already_saved`。大会の記録は、ベストを更新したかも返す (判定はアプリの shared の計算) |
| 同意画面 | 「できること」に「作成: 練習ログ・大会の記録を登録する」を足す (修正・削除の文言は PR2b まで出さない) |
| CI の時間切れ | `read.test.ts` の「記録が 1000 件を超えても next_cursor で全件をたどれる」が CI で 5 秒の制限を超えて落ちた (#369、手元では通る)。このテストに個別の制限時間 (30 秒) を付ける。読み取りのたびに全件を取る性能の改善は任意の改善のまま |

### 13.1 QA Phase A の論点への裁定 (2026-12-09)

| # | 論点 | 裁定 |
|---|---|---|
| 1 | 既存の大会に付けるときの冪等の鍵 | payload の記録の id のどれかが本人の行として既にあれば `already_saved` (冪等用の表は作らない) |
| 2 | ラップの上限の数え方 | ゴール (種目の距離と同じラップ) は数えない。DB のトリガ・アプリと同じ |
| 3 | 「ベスト更新」の定義 | 同タイムは更新にしない。同じ呼び出しに同じ種目が複数あるとき (予選と決勝) は、保存後のベストの1本だけを `is_best: true` にする |
| 4 | 練習ログの種目×距離 | 確かめない (練習の距離は自由) |
| 5 | 練習タイムの入力の形 | PR2 は文字列の平坦な配列のまま |
| 6 | 配列の件数の上限 | `logs`・`results` は 50 件まで、1 ログの `times` は 200 件まで、1 記録の `splits` は 100 件まで。超えたら `invalid_input` |
| 7 | タイムの細部 | 小数第3位 (`62.345`) は拒否。秒が 60 以上の `1:75.00` も拒否 |
| 8 | アプリでのログの並び順 | RPC が入力の順に `created_at` を `clock_timestamp()` で入れ、並びを入力どおりにする。M3 で実機の並びを見る |
| 9 | OAuth の scope | PR2 は `mcp:read` のまま。書き込みの scope を分けるかは、ディレクトリ申請 (PR3) の前に決める |
| 10 | request_id の大文字・小文字 | Worker で小文字に揃えてから id を作る |
| 11 | PR2b で消すテスト | `definitions.test.ts` の「修正・削除のツールは PR2 ではまだ無い」は PR2b で消す |

### 13.2 PR2 の QA Phase B の指摘への裁定 (2026-12-09)

| 指摘 | 裁定 |
|---|---|
| [Medium] 同じ依頼を同時に2本送ると、後の1本が主キーの重複 (23505) で `internal_error` | 直す。RPC は親・子の INSERT が主キーの重複になったら、保存済みの内容を `already_saved: true` で返す (例外にしない) |
| [Medium] 同じ request_id のまま大会の指定を変えて再送すると、返り値が壊れる・別の大会を返す | 直す。保存済みのときは、payload の大会ではなく、保存済みの記録が実際に入っている大会を返す。ベストの比べる元もその大会の水路 |
| [Low] 連携後に保護者にされたアカウントは、レート制限の予約が 42501 になり毎回 503 | 直す。予約の 42501 + hint `guardian_read_only` は HTTP 200 の `read_only_account` にする (AI アプリが再試行し続けないように) |
| [Low] distance・rep_count・set_count に上限が無く、極端な値で integer があふれて `internal_error` | 直す。`distance` は 1〜10000、`rep_count` は 1〜200、`set_count` は 1〜50。超えたら `invalid_input` |
| [Low] web の確認画面の説明が読み取りだけ (`confirmLead`) | 直す。登録もできることを書く (5 言語) |
| [Low] 書き込みの失敗の文言が「データの取得に失敗しました」 | 直す (PR2b から前倒し)。読み取りと書き込みのどちらでも正しい文にする |
| [Low・既存] カレンダーの同じ日の中の並びが決まっていない | 直さない (MCP 以前から。スコープ外) |
| [Low] `list_my_competitions` で個人の大会とチームの大会を区別できない | 直さない (チームの大会を渡しても `not_found` と案内が返る) |

### 13.3 PR2 の Reviewer 指摘への裁定 (2026-12-09)

| 指摘 | 裁定 |
|---|---|
| [Medium] 同じ request_id で別の内容を送ると、新しい内容が保存されないまま `already_saved` と返る (LLM は例の UUID を使い回しがち) | 直す。`already_saved` のとき、Worker が保存済みの内容と依頼を比べる (練習: 日付・ログの件数と各ログの種目・距離・本数・セット数・タイム。大会: 記録の件数と各記録の種目・距離・タイム。練習のタイムは再確認のレビューを受けて足した)。食い違えば何も返さず `invalid_input` (field `request_id`)、文は「この request_id は別の内容の登録に使われています。新しい UUID で送ってください。」。request_id のエラー文から具体的な UUID の例を外す |
| [Low] 大会だけが消え、記録 (competition_id が null) が残ったあとの再送で `competition: null` が返り、Worker が TypeError で落ちる | 直す。Worker は `competition` が null でも落ちずに返す (大会は null、`is_best` は false・`previous_best` は null) |
| [Low] 記録だけが消えたあとの再送が、記録0件のまま `already_saved` | 上の内容の比較で、件数の食い違いとして `invalid_input` になる |
| [Low] RPC が `competition.mode` を確かめていない | 直す。`existing`・`new` 以外は例外 (`invalid_parameter_value`) |
| [Low] `create_competition_result.ts` の発火しない `?? "25m"` (TS 規約違反) | 直す。フォールバックを外し、型で絞る |
| [Low] `is_best` の意味が読み取りツール (同タイムも true) と作成ツール (同タイムは false) で違う | 直す。作成ツールの説明文に「is_best は今回の登録でベストを更新したか (同タイムは更新にしない)」と書く |
| テスト: `createRpcFake.ts` が本物の RPC と食い違う (他人の id の衝突・並び順・competition_id が null) / Phase A の名残 (`unresolved()`・`ids()` の回り道) | 直す (QA)。実装が入ったので普通の import にする |
| [Low] PR1 の同意で連携した利用者にも、同意し直しなしで書き込みが開く | PR3 で scope を分けるときに、既存の grant の扱いと一緒に決める |
| [Low] 期限切れ後の再送で `plan_limit` が先に返る・入力の緩さ (`1:5.00`・長水路の 25m 種目・ラップの整合・文字列の長さ・circle の小数第3位)・pgTAP G-1 の弱さ | 直さない (アプリの入力フォームと同程度、または RLS で足りる) |

## 14. PR2b (修正・削除ツール) の細部 (2026-12-09 PM 裁定)

対象のツールは 4章の「修正」「削除」の表のとおり (`update_my_record`・`update_my_competition`・`update_my_practice_log`・`update_my_practice`・`delete_my_record`・`delete_my_practice`)。

| 項目 | 決定 |
|---|---|
| 1つのトランザクションで書く | 修正・削除はそれぞれ RPC (`mcp_update_record`・`mcp_update_competition`・`mcp_update_practice_log`・`mcp_update_practice`・`mcp_delete_record`・`mcp_delete_practice`、引数は `p_payload jsonb`) で行う。`SECURITY INVOKER`・`search_path = public`、authenticated だけが実行できる。ラップ・練習タイムの入れ替えは、消してから入れ直すまでを同じ関数の中で行い、入れ直しが拒否されたら元の行が残る (A10) |
| 対象にできる行 | 本人の行 (`user_id = auth.uid()`) で、チームに紐づかないもの。記録は `records.team_id` が null かつ (大会があれば) その大会の `team_id` が null。練習は `practices.team_id` が null で作成者が本人。練習ログは、その練習が上の条件を満たすもの。それ以外の id は、存在しても `not_found` (他人やチームのものがあるかを漏らさない)。チームのものには「チームで管理されているデータは SwimHub のアプリから操作してください」を返す区別はしない (`not_found` に統一) |
| 修正の入力 | 変えたい項目だけを渡す (渡さない項目は変えない)。少なくとも1項目が必要。値の検証は作成ツールと同じ (種目×距離の組み合わせ・タイムの形式・距離・本数・セット数の上限・件数の上限・小数第3位の拒否・知らないキーの拒否) |
| 種目・距離の変更 | 変更後の距離に合わないラップがあれば、そのラップも同じ呼び出しで渡していない限り `invalid_input` (field `splits`)。渡せば入れ替える (4章) |
| 水路 | 記録の水路は大会に従う。大会に紐づく記録の水路を `update_my_record` で変える依頼は `invalid_input` (field `pool`、文で `update_my_competition` を案内)。`update_my_competition` で水路を変えると、既存のトリガがその大会の記録の水路を揃える。返り値に、水路が変わった本人の記録の件数を書く |
| 大会を移す | 移し先は本人の個人の大会の `{id}` か、新しく作る大会の情報。記録の水路は移し先に揃える。元の大会は消さない |
| 無料プランの上限 | 修正では Worker の事前判定をしない。DB のトリガ (Premium 期間に入れた分の免除を含む) に任せ、RPC ごと巻き戻ったら `plan_limit` を返す。免除の表は利用者から読めないため |
| 冪等 | 修正は同じ値への上書きなので、そのままで再送しても同じ結果。削除の再送は `not_found` (すでに消えている) |
| 返り値 | 修正は、変更前と変更後を表示形式で並べた要約 (「100m Br 1:02.34 → 1:02.45」)・対象の id・ベストが変わった種目 (shared の `aggregateBestTimes` で、修正の前と後を比べる)。削除は、消した内容の要約 (記録なら種目・タイム・日付、練習なら日付・メニューの件数) |
| 注釈 | 修正・削除とも `readOnlyHint: false`・`destructiveHint: true`・`idempotentHint` は修正が true、削除が false でよい |
| 作成元 | 修正では `created_via` を変えない (誰が作った行か) |
| 削除の連鎖 | 記録を消すとラップも消える。練習を消すとログ・タイムも消える (既存の外部キー)。外部キーで消せない参照 (タイマーの受け渡しの表など) があれば、RPC はそれを例外にせず、PR 前に QA が実測して PM に報告する |
| 同意画面 | 「できること」に「修正: 登録済みの記録・練習を直す」「削除: 登録済みの記録・練習を消す」を足す。web の確認画面の説明 (5 言語) にも修正と削除を足す |
| エラーの code | 既存の `invalid_input`・`plan_limit`・`not_found`・`read_only_account`・`rate_limited` だけを使う |
| テストの片付け | `definitions.test.ts` の「修正・削除のツールは PR2 ではまだ無い」を消す (13.1 の 11) |
| 本番への反映 | PR2 と同じく、マージの前に本番 DB に migration を当てる |

### 14.1 PR2b の QA Phase A の論点への裁定 (2026-12-09)

| # | 論点 | 裁定 |
|---|---|---|
| 1 | 新しい大会へ移す依頼の再送で大会が増える | 新しい大会の id を依頼から決める (同じ依頼なら同じ id)。RPC は本人の大会として既にあれば作らずにそこへ移す |
| 2 | ラップを拒否する条件 | 距離が変わるときだけ、変更後の距離を「超える」地点のラップがあれば拒否する (ちょうど変更後の距離のラップはゴールとして残る) |
| 3 | 練習ログの本数・セット数を減らしたときのタイム | ラップと同じ規則。範囲外のタイムが残るなら `invalid_input` (field `times`)、新しいタイムを一緒に渡せば入れ替える |
| 4 | `update_my_practice_log` の `swim_category` | 直せる項目に足す |
| 5 | 削除の返り値の「ベストが変わった種目」 | 入れない |
| 6 | 大会の水路の同期トリガ (既存) が他人の記録の水路も変える | 記録のみ。PR2b では対応しない |

### 14.2 PR2b の Reviewer 指摘への裁定 (2026-12-10)

| 指摘 | 裁定 |
|---|---|
| [Medium] 利用者から見えないチームの大会 (チームを抜けた後など) に入った本人の記録を、修正・削除できる (`LEFT JOIN` の条件が RLS の下で大会を NULL にする) | 直す。記録が大会に紐づくなら、その大会が見えて `team_id` が null のときだけ対象にする (`r.competition_id IS NULL OR (c.id IS NOT NULL AND c.team_id IS NULL)`)。2つの関数とも |
| [Medium] Google カレンダーの同期: アプリは練習・大会の更新・削除をカレンダーにも反映するが、MCP の修正・削除は反映しない (日付を直しても予定が残る。削除すると予定が取り残され、後から消せない) | 安全側に倒す。`google_event_id` がある練習・大会の修正 (`update_my_practice`・`update_my_competition`) と削除 (`delete_my_practice`) は、何も変えずに `invalid_input` (field は対象の id の項目) と「この練習 (大会) は Google カレンダーと連携しています。カレンダーにも反映されるよう、SwimHub のアプリから変更してください。」を返す。MCP からカレンダーへの同期は作らない |
| [Low] 16進でない `competition.id` が `record_id` の not_found として返る | 直す。`update_my_record` の移し先の大会の id を `uuidSchema` にする (作成ツールと同じ) |
| [Low] 保護者が style か distance の片方だけを渡すと、Worker が先に not_found を返す / 大文字の id で片方だけを渡すと not_found | 直す。対象の id は小文字に揃えてから探す。本人の記録に見つからないときは、`is_guardian_account` を呼び、保護者なら `read_only_account`、そうでなければ not_found |
| [Low] 大会名が null の大会を直すと、本文に `null` と出る | 直す。`(大会名なし)` と出す |
| [Low] hint `splits` の文が、ラップを渡した場合にも「ラップも一緒に指定してください」になる | 直す。どちらの場合にも通じる文にする |
| テスト: `updateRpcFake.ts` の食い違い (見えない大会・範囲外の既存タイム・エラーの順序)、`modifyErrorResult.test.ts` の何も検証していない行、competition.id の 22P02・保護者の片方だけの経路・pgTAP の見えないチームの大会のケースが無い | 直す (QA) |
| [Low] 記録の修正でマイルストーンが更新されない (PR2 の作成ツールにも同じ漏れ)・同じ名前の大会へ移したときの本文・前後で全記録を読む性能・内容から決める大会の id の帰結 | 直さない (任意の改善に載せる) |

### 14.3 PR2b の再確認の指摘への裁定 (2026-12-10)

| 指摘 | 裁定 |
|---|---|
| [Low] iOS カレンダーだけと連携した練習・大会 (`ios_calendar_event_id`) は止まらない | 直さない。web から直したときも iOS の予定は直らない (扱うのはモバイルだけ) ので、MCP は web と同じ扱い。任意の改善に載せる |
| [Low] Google と連携した大会では、カレンダーに載らない水路だけの修正も止まる | 受け入れる (安全側に倒した 14.2 の裁定どおり。最後はアプリへの案内の文が返る) |
| [Low] `common.ts` の JSDoc の位置のずれ | 直した |

## 15. PR3 (広く公開する準備) の Contract (2026-12-10)

- 規模 L。前提: 6章の PR3 行、10章の最終行 (規約の記載なし)、13.1 の #9 (scope)、13.3 の最終 Low (同意と権限のずれ)
- 調査 (Planner、2026-12-10): ディレクトリの条件は公式ページの要約経由。申請の直前に原文を読み直す。本番 KV の既存 grant は 1件 (作者本人) だけ (PM が `wrangler kv key list --prefix grant:` で実測)

### 15.1 ユーザーの決定 (2026-12-10)

| # | 論点 | 決定 |
|---|---|---|
| 1 | OAuth の scope を読み取り・書き込みに分けるか | 分けない。1つの scope ですべてのツールを使える |
| 2 | 「AI と連携」(一覧・解除) を出すアプリ | web と mobile を同時に |
| 3 | 申請するディレクトリ | Claude (Anthropic の Connectors Directory) と ChatGPT (OpenAI) の両方を同時に。申請はマージ後にユーザーがポータルで行う |
| 4 | 13歳未満の利用者 | 連携させない。生年月日から 13歳未満と分かる利用者は、保護者アカウントと同じく `/callback` で断る。生年月日が未入力なら通す |

### 15.2 PM の裁定

| # | 項目 | 裁定 |
|---|---|---|
| 1 | scope の名前 | `mcp:read` のまま書き込みもできるのは、審査で誤解される。scope を `swimhub` 1つに付け替える (`scopesSupported`・`requiredScopes`)。既存の grant (作者の1件) はつなぎ直しが要る |
| 2 | 解除の本人確認 | Worker に `GET /grants`・`DELETE /grants/:id` を足す。`Authorization: Bearer <Supabase の access_token>` を `getUser` で確かめ、`userId` は確かめた JWT からだけ取る。service_role・`BRIDGE_SECRET` は使わない。web はサーバー側 (Server Action) から、mobile は直接 Worker を呼ぶ |
| 3 | 一覧に出すもの | AI アプリの名前 (新しい grant は `metadata.clientName`、無ければ `lookupClient`)・連携した日。最終利用日は出さない |
| 4 | 年齢の判定 | `/callback` で本人の `users.birthday` を本人のセッションで読み、日本時間の今日の時点で 13歳未満なら grant を作らず説明の画面を返す (作ったセッションは `signOut({ scope: "local" })`)。連携後に生年月日を入れた場合は、次の連携から効く (毎回の呼び出しでは見ない) |
| 5 | 公開ドキュメントの場所 | `/{locale}/ai` (ログイン不要)。`/mcp` はログインが要る本人確認の画面なので使わない。日本語と英語 |
| 6 | 規約・ポリシーの言語 | 本文は今は日本語だけ。ja は日本語、それ以外の locale は英語の本文を出す (審査員は英語で読む)。文面はユーザーが確かめる (M14) |
| 7 | 同意画面・エラー画面の言語 | Worker の画面を `Accept-Language` で ja / en に分ける。ツールの `title`・`description`・返す文は日本語のまま |
| 8 | OpenAI のドメイン確認 | Worker に `GET /.well-known/openai-apps-challenge` を足し、Worker の var のトークンをプレーンテキストで返す (トークンは申請時にユーザーが受け取り、PM が設定する) |
| 9 | 連携の期限 | 今は `refreshTokenTTL` が既定 (30日) のままで、使い続けていても連携から 30日で切れる (PR3a の Reviewer が指摘、PM がライブラリの d.ts で確認)。PR3b で `refreshTokenIdleTTL` を 30日にして、使っている間は延び、30日使わなければ切れるようにする |
| 10 | PR3a のマージの順序 | PR3a の文面は PR3b・PR3c の機能 (13歳未満の拒否・設定からの解除) を前提にするので、PR3b・PR3c と同時か後にマージする |

### 15.3 PR の分け方

| PR | 内容 |
|---|---|
| PR3a (文書) | プライバシーポリシー・利用規約の追記 (ja・en)、公開ドキュメント `/{locale}/ai`、審査用デモアカウントの手順とサンプルデータ・戻し方の SQL (`docs/ops`)、申請用の文面一式 (Claude と ChatGPT の各項目・使い方の例・OpenAI の肯定 5・否定 3 のテストケース・デモ動画の台本) |
| PR3b (Worker と web) | scope の付け替え、grants の API、13歳未満の判定、同意画面の英語、ドメイン確認のルート、grant の `metadata.clientName`、web のアカウント設定の「AI と連携」タブ (一覧・解除の確認・空・エラー・読み込み中、5 言語) |
| PR3c (mobile) | アカウント設定の「AI と連携」の画面。PR3b の Worker の API を使う。PR3b と同じ時期に出す |

- 画面 (web・mobile の「AI と連携」) は、モックの案 A (アプリごとのカードと「解除」ボタン、https://claude.ai/artifact/W6ijaDkMKwvQFUM85tSnqH ) にする (2026-12-10 ユーザー決定)。アイコンは名前の頭文字に色を付けたもの (他社のロゴは使わない)。解除の確認には「登録済みの記録は消えない」ことを書く
- migration は要らない (grant は KV、生年月日は既存の列)

### 15.4 完了条件 — 自動で検証

| # | 条件 | 検証方法 |
|---|---|---|
| A23 | `GET /grants` は有効な JWT で本人の grant だけを返す。JWT なし・失効・改ざんは 401。他人の userId を指定する経路が無い | 統合テスト + 変異 (userId をリクエストから取ると赤) |
| A24 | `DELETE /grants/:id` は本人の grant だけを消す。他人の id・無い id は 404。消した後、その grant のトークンは `/mcp` と `/token` で拒否される | 統合テスト |
| A25 | 新しい scope `swimhub` で全ツールが使える。旧 scope `mcp:read` だけのトークンは拒否される | 統合テスト |
| A26 | 生年月日から 13歳未満 (日本時間の今日で判定、誕生日の前日・当日・翌日の境目) の利用者は grant が作られず説明の画面になり、セッションが残らない。未入力・13歳以上は通る | 単体テスト |
| A27 | 保護者アカウントは従来どおり断られ、一覧は空 | 単体テスト |
| A28 | ドメイン確認のルートがトークンだけをプレーンテキストで返す。var が無ければ 404 | 単体テスト |
| A29 | 同意画面・エラー画面が `Accept-Language` で ja / en になる (既定は ja) | 単体テスト |
| A30 | web・mobile の「AI と連携」が一覧・空・エラー・読み込み中・解除の確認を描画し、解除の後に一覧から外れる。5 言語のキーが揃う | コンポーネントテスト + キー整合テスト |
| A31 | `/{locale}/ai` がログインなしで開け、robots・sitemap の扱いが他の公開ページと同じ。ポリシー・規約に AI 連携の節があり、更新日が新しい | 単体テスト |
| A32 | Worker の env に service_role が無く、ログ・応答に JWT と MCP のトークンが出ない (A15 の維持)。型チェック・lint・既存のテストが緑 | 設定の確認・`pnpm type-check`・`pnpm lint`・`pnpm test:unit` |

### 15.5 完了条件 — 手で確認

| # | 条件 |
|---|---|
| M10 | Claude でつなぎ直し、新しい scope で読み取り・書き込みができる |
| M11 | web と mobile の「AI と連携」に接続中の AI アプリが出て、解除するとそのアプリからの呼び出しが拒否される (KV の反映の遅れを測る) |
| M12 | ChatGPT で接続し、読み取り・書き込みができる |
| M13 | デモアカウントでメールとパスワードでログインし (メールのコードなし)、Claude と ChatGPT の両方で接続・読み取り・書き込みができる。戻し方の SQL で元に戻る |
| M14 | ユーザーが、規約・ポリシーの追記 (ja・en) と公開ドキュメントと申請の文面を読んで承認する |

### 15.6 スコープ外

- ディレクトリへの申請そのもの (マージ後にユーザーが行う)
- 最終利用日・利用回数の表示
- 規約・ポリシーの韓国語・中国語・ドイツ語 (英語を出す)
- ツールの説明・返す文の英語化
- 解除したときの MCP 専用の Supabase セッションの signOut (Worker は grant の中身の鍵を持たない。リフレッシュトークンごと消えるので使われない)

### 15.7 リスク

- KV は結果整合で、解除が他の拠点に届くまで最大 60 秒ほどかかる見込み (M11 で測る)
- 解除しても MCP 専用の Supabase セッションの行は期限まで残る (使う手段は無い)
- ChatGPT の条件 (Apps から Plugins への名前の変更中) は要約経由。申請前に原文を読み直す
- 規約・ポリシーの文面の法的な妥当性は確かめていない
- 13歳未満の判定は自己申告の生年月日による。未入力の利用者は通る
- デモアカウントが週次レポートの利用者数に混ざる

### 15.8 PR3b (Worker と web) の細部 (2026-12-10 PM 裁定)

PR3b は PR3a のブランチ (`ryuuhei0729/mcp-pr3`) の上に重ねる (`ryuuhei0729/mcp-pr3b`)。PR3a と同時に本番に出す (15.2 の 10)。

| 項目 | 決定 |
|---|---|
| scope | `scopesSupported`・`requiredScopes` を `["swimhub"]` にする。scope を指定しない・旧 `mcp:read` を指定するクライアントの扱いはライブラリの実物で確かめ、新しい grant が必ず `swimhub` になるようにする。旧 scope だけのトークンは拒否される (A25) |
| 連携の期限 | `refreshTokenIdleTTL` を 30日 (2,592,000秒) にする。`clientRegistrationTTL` は既定 (90日) のまま。ライブラリが `/token` の成功のたびに残りが半分を切った登録を延ばすので、使っている間は消えない (PR3b の Reviewer の指摘で、当初の 1年から戻した) |
| grant の metadata | `completeAuthorization` の `metadata` に `clientName` (100字で切る) を入れる |
| `GET /grants` | `Authorization: Bearer <Supabase の access_token>`。`getUser` で確かめ、無い・失効・改ざんは 401、通信の一時失敗は 503。本人の grant をすべて (ページ送りを最後まで) 読み、`{ "grants": [{ "id", "client_name", "created_at" }] }` を連携した日の新しい順で返す。`client_name` は `metadata.clientName`、無ければ `lookupClient` の `clientName`、それも無ければ null。`created_at` は ISO 8601 |
| `DELETE /grants/:id` | 同じ認証。本人の grant なら `revokeGrant` して 204。他人の id・無い id・形の不正な id は 404。`userId` は確かめた JWT からだけ取る |
| その他のメソッド | `/grants` への GET・DELETE 以外は 405。CORS のヘッダは付けない (web はサーバーから、mobile はネイティブの fetch で呼ぶ) |
| 13歳未満 | `/callback` で保護者の判定の後に、本人のセッションで `users.birthday` を読む。日本時間の今日の時点で 13歳未満 (13歳の誕生日の当日から連携できる) なら、grant を作らず説明の画面を返し、そのセッションを `signOut({ scope: "local" })` で消す。生年月日が未入力なら通す。読み取りの失敗は、既存の `/callback` の失敗と同じ扱い (説明の画面・セッションを消す) |
| 画面の言語 | 同意画面と、Worker が返すエラー・拒否の画面を ja / en に分ける。`Accept-Language` の一番目の言語が `ja` で始まれば ja、それ以外は en、ヘッダが無ければ ja |
| 同意画面の文 | 解除の方法に「SwimHub のアカウント設定の『AI と連携』」を足す (今は「AI アプリの設定から」だけ) |
| ドメイン確認 | `GET /.well-known/openai-apps-challenge` は var `OPENAI_APPS_CHALLENGE` を `text/plain` で、前後の空白や改行を足さずに返す。var が空か無ければ 404 |
| web の Worker の URL | 既にある `MCP_CALLBACK_URL` の origin を使う (新しい環境変数を増やさない) |
| web の画面 | アカウント設定のタブ `ai` (ja「AI と連携」・en "AI connections"、5言語)。15.3 の案 A。一覧・空・読み込み中・エラー (再試行)・解除の確認 (アプリ名と「登録済みの記録は消えない」)。解除の後は一覧から外す。説明ページ `/ai` へのリンク。Worker は Server Action からサーバー側で呼び、access_token をブラウザに出さない |
| アイコン | 名前の頭文字に色を付けたもの。Claude と ChatGPT は決まった色、それ以外は名前から決まる色 |
| PR3c (mobile) | アカウント設定に「AI と連携」の行と画面。Worker を `EXPO_PUBLIC_MCP_SERVER_URL` (既定 `https://mcp.swim-hub.app`) に直接、本人の access_token で呼ぶ。見た目と状態は web と同じ。保護者アカウントには行を出さない |

#### 15.8.1 PR3b の QA Phase A への裁定 (2026-12-10)

| # | 論点 | 裁定 |
|---|---|---|
| Critical | Worker の解除が grant の id を `[A-Za-z0-9]` に限り、`-`・`_` を含む約4割の grant を解除できない (web は 404 を解除済みとして一覧から外すので、解除できたように見える) | 直した (PM)。`^[A-Za-z0-9_-]{1,64}$` |
| 1 | うるう日生まれ | 平年は 3/1 から 13歳 |
| 2 | `Accept-Language` の細部 | 大文字小文字は区別しない。一番目の言語の主タグが `ja` のとき ja (`jav` は en)。空のヘッダは無いのと同じで ja。q 値は見ない (PM が直した) |
| 3 | 旧 scope のトークン | `/mcp` で 403 `insufficient_scope`。リフレッシュで旧 scope のトークンが出るのは許す (`/mcp` で拒否される)。M10 で Claude の挙動を見る |
| 4 | scope 指定なし・旧 scope・知らない scope での連携 | すべて `swimhub` で許可する (`invalid_scope` で断らない) |
| 5 | `DELETE /grants`・`GET /grants/:id`・`/grants/` | 405 のまま |
| 6 | web の解除が 404 | 一覧から外す (本人の一覧に無い = 解除済み)。Critical を直したので、404 は本当に無いときだけ |
| 7 | web の一覧が unauthorized | 通常のエラーと再試行のまま |
| 8 | users の行が無い | 未入力と同じく通す |
| 9 | 保護者の web のタブ | 保護者は web を使えない (アプリ専用) ので対応しない |
| 10 | `OPENAI_APPS_CHALLENGE` の前後の空白 | `.trim()` してよい |

#### 15.8.2 PR3b の Reviewer・QA Phase B の指摘への裁定 (2026-12-10)

| 指摘 | 裁定 |
|---|---|
| [Low] `DELETE /grants/` が 405 にならない | 直した (PM)。id の無い `/grants/` はどのメソッドでも 405 |
| [Low] `clientRegistrationTTL` を 1年にした理由が誤り (使っている間はライブラリが延ばす) | 既定 (90日) に戻した (PM)。誰でも登録できる DCR のごみを長く残さない |
| [Low] 解除の存在確認が一覧 (KV の list) 頼みで、反映の遅れで 404 になり得る | 直した (PM)。`grant:{userId}:{id}` を直接読む |
| [Low] web のカードの中の見出しと説明が、タブの見出し・説明と二重 | 直した (PM)。カードの中は「使い方」のリンクだけ |
| [Low・QA] ChatGPT のアイコンの頭文字が Claude と同じ「C」 | 直した (PM)。モックの案 A どおり「G」 |
| [Low] `/token` に `scope=mcp:read` を明示して送るクライアントは `invalid_scope` | 直さない (ライブラリの判定が先)。M10・M12 で Claude・ChatGPT の挙動を見る |
| [Low] 名前の自己申告で Claude の色になる・生年月日の読み取りの再試行で約7秒 | 受け入れる |
| テスト | QA が足す: 解除の `not_found` で一覧から外れる、405 の3経路 (`DELETE /grants`・`GET /grants/:id`・`/grants/`)、旧 scope は 403 `insufficient_scope` に絞る、`dataQueries` の除外を `/callback` の読み取りに限る、登録の期限のテストを既定 (90日・使えば延びる) に合わせる |

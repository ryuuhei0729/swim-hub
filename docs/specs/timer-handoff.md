# SwimHub Timer → SwimHub 計測結果の受け渡し (swimhub-tasks #51 / #52 / #53)

Sprint Contract v1.2 (2026-12-07)。PM が Planner・PdM の調査とユーザーの判断から確定し、QA Phase A の質問への決定と、PdM の最終確認を受けた変更 (#53 のキャンセル時の文言) を §7 に足した。

v1.3 (2026-12): timer のゲスト利用を廃止し、ログイン必須にした。ゲスト前提の記述 (ログインのシート・「ログインせずに戻る」・書き出し済み動画のログイン後の復帰) を、未ログインで `measure` を受けたら get-started に要求の1行とキャンセルを出し、ログイン後にホームのバナーから続ける挙動に置き換えた。番号は振り直していない。

- 本体: swim-hub `ryuuhei0729/feature-swimhub-tasks-51` (`~/SwimHub/.worktrees/timer-handoff/swim-hub`)
- timer: swimhub-timer `ryuuhei0729/feature-swimhub-tasks-51` (`~/orca/workspaces/swimhub-timer/sealion`)

## 0. ユーザーが決めたこと

| 論点 | 決定 |
|---|---|
| 着地先 | **大会タブフォーム (`CompetitionTabForm`) の記録タブ**。issue の `RecordForm` ではない (RecordForm は今「大会未紐付け記録の編集」でしか開かれず、新規記録は全部 CompetitionTabForm で作られているため)。#53 のボタンも記録タブに置く |
| 無料ユーザーの送信 | **書き出し完了画面だけ** (issue どおり。書き出しとリワード広告の後) |
| #53 で timer が未ログインのとき | timer はログイン必須 (2026-12 にゲスト廃止)。get-started に要求があることの1行と「キャンセルして戻る」を出し、ログイン後にホームのバナーから計測を続ける |
| Google Play | **本体・timer とも未公開**。Android で相手アプリが無いときはストアを開かず案内文だけ |

PM が推奨案で確定したこと (issue の未決事項ほか):

| 論点 | 決定 |
|---|---|
| スプリットのメモ | `records.note` にまとめる (`split_times.note` 列は足さない) |
| 合成前の元動画 | 送らない。編集済み動画だけ |
| 動画の紐づけ | 案 B: 保存後にサーバーで `videos/{uid}/records/{recordId}.mp4` へコピー (既存 `team-assign` と同じ手順) |
| ディープリンクの受け方 | React Navigation の `linking` は使わない。自前の受信ストア + `navigationRef` (認証で出し分けるスタック・既存の `auth/callback` 処理と衝突させないため) |
| 二重保存の防止 | 新しい行の記録 ID = handoff ID (`createOrUpdateById` の仕組みに乗せる) + consume API の claim |
| 定期削除 | pg_cron → Edge Function (weekly-report と同じ方式)。期限切れの行を全部 (使用済みも) 消す |
| 相手アプリの有無の判定 | `canOpenURL` は使わず、`Linking.openURL` を試して失敗したらフォールバック。**両アプリともネイティブ設定・ネイティブ依存を変えない** (`LSApplicationQueriesSchemes` も足さない)。これで両アプリとも OTA で配れる |
| 購入直後に送る動画 | 書き出し済みの動画 (無料条件で書き出したもの) をそのまま送る |
| 別アカウントの判定 | 状態だけを返す SECURITY DEFINER の RPC を足す (RLS では「別アカウント」と「存在しない」を区別できないため) |

## 1. 共通の契約

### 1.1 受け渡しデータ (`timer_handoffs` の行)

| 列 | 型 | 内容 |
|---|---|---|
| `id` | uuid PK | timer が発行。#53 では本体が発行した `requestId` |
| `user_id` | uuid NOT NULL DEFAULT auth.uid() → `users(id)` ON DELETE CASCADE | |
| `race_distance` | numeric(10,1) NULL, > 0 | timer の最後のマークの距離 |
| `finish_time` | numeric(10,2) NOT NULL, 0 < x < 36000 | 秒。**timer 側で 1/100 秒未満を切り捨て済み** |
| `splits` | jsonb NOT NULL DEFAULT '[]', 配列・100 件以下 | `[{ "distance": number, "split_time": number, "memo": string }]`。累計タイム。**ゴール (race_distance と同じ距離) は入れない**。`split_time` も切り捨て済み |
| `finish_memo` | text NULL, 500 文字以下 | |
| `video_path` / `video_thumbnail_path` | text NULL | `videos/{user_id}/timer-handoff/{id}.mp4` / `thumbnails/{user_id}/timer-handoff/{id}.jpg` に CHECK で固定 |
| `created_at` / `expires_at` | timestamptz NOT NULL | `expires_at` 既定 `now() + 24h`。クライアントは指定できない (列 GRANT から外す) |
| `consumed_at` / `consumed_record_id` | NULL | `consumed_record_id` → `records(id)` ON DELETE SET NULL |

切り捨て: timer の表示 (`apps/shared/utils/stopwatch-formats.ts`) と同じ epsilon 付きの切り捨てを `finish_time` と `split_time` の両方にかける。動画に焼き込まれた数字と記録が一致すること。

### 1.2 URL

- 本体を開く: `swimhub://timer-result/{handoffId}` (`handoffId` は UUID。クエリは無視)
- timer を開く (#53): `swimhubtimer://measure?requestId={uuid}&distance={number?}&returnUrl={encoded}`
  - timer は `returnUrl` が **`swimhub://timer-result/{requestId}` と完全一致**するときだけ要求を受け付ける。違えば要求ごと無視する
- 相手アプリが無いとき: iOS は App Store (本体 `https://apps.apple.com/app/id6756808731`、timer `https://apps.apple.com/app/id6759323295`)。Android は案内文だけ

### 1.3 状態 RPC

`public.get_timer_handoff_status(p_id uuid) RETURNS text` (SECURITY DEFINER、`search_path` 固定、authenticated のみ EXECUTE)。
返り値は `'ok' | 'not_found' | 'other_account' | 'expired' | 'consumed'` のどれかだけで、行の中身は返さない。

### 1.4 consume API

`POST /api/timer-handoffs/consume` (swim-hub web。Bearer / Cookie 認証、`rejectIfGuardian`)
- 入力 `{ handoffId: uuid, recordId: uuid }`
- 404: 行が見えない / 409: 別の記録で使用済み・claim 競合 / 410: 期限切れ / 403: `recordId` が自分の記録でない
- 同じ `recordId` で使用済みなら 200 `alreadyConsumed: true` (冪等)
- 先に `consumed_at IS NULL` 条件で claim してから動画を処理する
- 動画: パスはサーバーで再計算する (DB の値を信用しない)。Premium なら `records/{recordId}` へコピー → `records.video_path` 等を更新 → 一時動画を削除。Premium でなければ紐づけずに一時動画を削除。コピー・更新の失敗は記録を壊さず `attach_failed` を返す
- 出力 `{ consumed: true, alreadyConsumed: boolean, videoAttached: boolean, videoDropped: null | "premium_required" | "attach_failed" }`

### 1.5 upload-url

`POST /api/storage/videos/upload-url` に `type: "timer-handoff"` を足す。既存の Premium チェック (非 Premium は 403 `PREMIUM_REQUIRED`) を通る。`id` が UUID でなければ 400。所有者確認は無し (パスを `user.id` で固定)。`confirm` は呼ばない。

## 2. 成果物と担当

**web-developer (swim-hub: DB・web・Edge Function)**
- W1 migration: `timer_handoffs` (§1.1)、RLS (本人だけ SELECT / INSERT。UPDATE は未使用・未期限切れの自分の行に対し `consumed_at` / `consumed_record_id` だけ。`consumed_record_id` は自分の記録だけ)、列単位 GRANT (anon 無し・authenticated に DELETE 無し)、`guardian_read_only_guard` トリガ、index、状態 RPC (§1.3)
- W2 cron 登録 migration と `invoke_timer_handoff_cleanup()` (weekly-report と同じ形)
- W3 Edge Function `cleanup-timer-handoffs` (cron secret の定数時間比較、`verify_jwt=false`、期限切れの行の R2 オブジェクトを正規表現で検証したパスだけ削除 → 成功した行だけ DELETE、最大 200 件/回)
- W4 upload-url の `timer-handoff` (§1.5)
- W5 consume API (§1.4)
- W6 生成型 `packages/shared/types/supabase-schema.ts` の更新
- W7 運用手順 `docs/ops/timer-handoff.md` (vault secret・Edge Function デプロイ・本番適用前の `migration list --linked` 確認)

**app-developer A (swim-hub mobile)**
- A1 受信: `swimhub://timer-result/{id}` の純関数パーサ、受信ストア (メモリ)、`navigationRef`。`MainStack` を表示できる状態 (ログイン済み・オンボーディング完了・保護者でない) になるまで保留する。保護者アカウントでは開かずに案内を出す
- A2 #51/#52 の着地: 状態 RPC を確認 → `ok` なら「記録を追加する大会」を選ぶ画面 (自分の大会を日付の新しい順 + 「新しい大会として入力」) → `CompetitionTabForm({ competitionId?, date, initialTab: "record", timerHandoffId })`。`ok` 以外は状態ごとの文言 (§3) を出して開かない
- A3 `CompetitionTabForm` での反映: 新しい記録行を作り (既存大会なら行を追加)、その行をアクティブにして、タイム・スプリット・メモ (`finish_memo` + `"{distance}m: {memo}"` の行) ・受け渡し動画のプレビューを入れる。種目は `race_distance` と同じ距離の候補に絞る (自動選択はしない。候補が無ければ絞らずに案内)。「SwimHub Timer から読み込みました」バナー
- A4 スプリットの上限: 既存の Free 上限ロジック (課金対象 3 件・ゴールは数えない) を純関数に切り出して共用する。受け渡し分は「上書き」として既存件数を 0 から数える。超えた分を落としたら既存の `splitTimeLimit` 文言で知らせる
- A5 保存: 受け渡しで作った新しい行は記録 ID = handoff ID。保存成功後に consume API を呼ぶ (失敗時 1 回再試行、それでも失敗なら「記録は保存されています」と表示)。`videoDropped` に応じて案内。目標・マイルストーン判定は通常の保存と同じ経路で走る
- A6 #53 の「SwimHub Timer で計測」ボタン (記録タブの各行のタイム入力のそば、`stopwatch-outline`): フォーム全体の下書き (大会・エントリー・記録の各行・アクティブ行・対象行。端末のローカル画像・動画は除く) を `requestId`・`userId`・`savedAt` と一緒に AsyncStorage に保存 → `swimhubtimer://measure?...` を開く (失敗時 §1.2 のフォールバック)
- A7 #53 の戻り: `swimhub://timer-result/{requestId}` に一致する下書きがあれば、大会選択を挟まずに `CompetitionTabForm` を下書きから復元し、対象行に受け渡しデータを上書きで反映する (タイム・スプリットは置き換え、メモは追記)。状態が `ok` 以外なら復元だけ行い、状態ごとの文言を出す
- A8 下書きの寿命: 24 時間・別ユーザーのものは捨てる。保存成功・フォームの破棄で消す。復元しただけでは消さない。アプリ再起動時に有効な下書きがあれば「入力途中の記録があります。続きから入力しますか？」
- A9 i18n: `packages/shared/messages/{ja,en,ko,zh,de}.json`

**app-developer B (swimhub-timer mobile)**
- B1 本体 API の設定: `EXPO_PUBLIC_SWIMHUB_API_URL` (既定 `https://swim-hub.app`)、ストア URL
- B2 受け渡しデータの組み立て (純関数): editor-store から §1.1 の形へ。ゴールを除く・切り捨て・距離はそのまま
- B3 書き出し完了画面に「SwimHub に送る」(補足「SwimHub で大会と種目を選んで保存します」)
  - 未ログイン: timer はログイン必須のため、このシートは出ない (セッション切れで get-started に戻された場合、書き出し済みの動画への復帰は行わない)
  - 無料: 案内シート (見出し「動画の添付は Premium 会員限定です」、本文「タイムとスプリットは無料で SwimHub に送れます」、「Premium にアップグレード」/「動画なしで送る」)。paywall で購入したら `user_subscriptions` の反映を数秒おきに数回待ち、反映されたら書き出し済みの動画付きで送る。反映されなければ案内を出す
  - Premium: 動画が 200MB または 600 秒を超えたら「動画なしで送る」を案内。upload-url (`type: "timer-handoff"`) で動画とサムネイル (ffmpeg-kit で1フレーム。失敗したらサムネイル無し) を PUT、進捗表示。失敗時は「動画なしで送る / やり直す」。`PREMIUM_REQUIRED` なら無料の案内シートへ
  - `timer_handoffs` に insert (主キー重複 23505 は成功扱い)。insert が権限エラーのときは「このアカウントでは送れません」
  - `swimhub://timer-result/{id}` を開く (失敗時 §1.2)
- B4 #53 の受信: ルートの Linking ハンドラ (今の `completeAuthDeepLink` と同じ場所) で `measure` を受け、検証して MMKV の要求ストアに保存 (24 時間)。ログイン状態に関係なく要求を保存する (未ログインならログイン後にホームのバナーから続ける)。`app/(app)/measure.tsx` はホームへリダイレクトするだけ
- B5 `distance` があれば、レース距離 (最後のマークの距離) の初期値に使う
- B6 要求があるとき: ホームとエディタに「SwimHub から計測中・キャンセルして戻る」バナー (キャンセル = 要求を消して `returnUrl` を開く)。書き出し完了画面の主ボタンは「SwimHub に戻って反映」(B3 と同じ送信処理を `id = requestId` で行い、`returnUrl` を開く)。未ログインで受けた要求は get-started に1行と「キャンセルして戻る」(= キャンセル) を出し、ログイン後にホームのバナーから続ける
- B7 要求を消すタイミング: 送信成功・キャンセル・サインアウト・24 時間。`clearVideo` / `reset` では消さない
- B8 timer からは `records` / `split_times` に書かない
- B9 i18n: `packages/i18n/src/locales/{ja,en,ko,zh,de}.ts`

## 3. 本体で出す状態ごとの文言 (A2 / A7)

| 状態 | 文言の要旨 |
|---|---|
| `not_found` | 計測結果が見つかりません (#53 で下書きを復元する経路では「計測結果は送られていません。入力途中の内容を戻しました」。v1.2・§7) |
| `other_account` | SwimHub Timer で別のアカウントにログインして計測された結果です |
| `expired` | 計測結果の期限 (24 時間) が切れています |
| `consumed` | この計測結果はすでに記録に保存されています |
| Premium 切れで動画を落とした | Premium ではないため、動画は添付せずに保存しました |

## 4. 成功条件と検証方法

### DB・API (#51)
1. RLS: 他人の行を SELECT / UPDATE できない。anon は何もできない。authenticated は DELETE できない — pgTAP
2. UPDATE できる列は `consumed_at` / `consumed_record_id` だけ。`expires_at` / `created_at` は INSERT でも指定できない — pgTAP
3. 他人のパス・規約外のパスを `video_path` / `video_thumbnail_path` に入れた INSERT は拒否 — pgTAP
4. `consumed_record_id` に他人の記録を入れた UPDATE、使用済み・期限切れの行の UPDATE は拒否 — pgTAP
5. 保護者アカウントは INSERT / UPDATE できない — pgTAP
6. 状態 RPC が 5 つの状態を正しく返し、行の中身を返さない。anon は実行できない — pgTAP
7. 非 Premium は `type: "timer-handoff"` の upload-url で 403 `PREMIUM_REQUIRED`。`id` が UUID でなければ 400。パスが §1.1 どおり — web vitest
8. consume: 冪等 (同じ recordId の2回目は 200 `alreadyConsumed`)、別 recordId は 409、並行2回で片方 409、期限切れ 410、他人の記録 403。Premium ならコピー → 記録更新 → 一時削除の順。非 Premium なら一時削除して `premium_required`。コピー失敗で `attach_failed` かつ記録は無傷 — web vitest (R2 モック)
9. 定期処理: 期限切れの行 (未使用・使用済みとも) と一時動画が消え、R2 削除に失敗した行は残る。規約外のパスは R2 に送らない。secret が違えば 401 — Deno テスト。`invoke_timer_handoff_cleanup` は vault が無い環境で NOTICE だけ — pgTAP

### 本体 mobile (#51 / #53)
10. `swimhub://timer-result/{id}` のパーサは UUID の完全一致だけを受け付ける — 単体テスト
11. ログアウト中・オンボーディング中に届いたリンクは保留され、MainStack に入ってから開く。保護者アカウントでは開かずに案内 — 単体テスト + 手動
12. `ok` のとき大会選択を経て `CompetitionTabForm` の記録タブが開き、新しい行にタイム・スプリット・メモ・(Premium なら) 動画プレビューが入っている。既存大会を選んだときは行が追加される — 単体テスト + 手動
13. `ok` 以外は §3 の文言を出してフォームを開かない — 単体テスト
14. 保存すると `records` / `split_times` に入り、記録詳細でラップが表示され、Premium なら動画が再生できる。目標・マイルストーン判定が走る — 単体テスト (保存経路) + 手動
15. 同じリンクをもう一度開いても記録が二重にできない (保存後は `consumed`。保存済みで consume だけ失敗した後の再保存は同じ記録の更新になる) — 単体テスト + 手動
16. 受け渡し後に Premium が切れていたら、動画なしで保存され §3 の文言が出る — 単体テスト + 手動
17. 無料ユーザーに 4 件以上のスプリットが届いたら 3 件に切られ `splitTimeLimit` で知らせる。ラップ 3 + ゴールの計測は種目選択の前後どちらでも 3 件とも残る — 単体テスト (純関数の境界)
18. 1/1000 秒の端数を含む計測 (例 83.456、2.55、30.009 / 60.001) で、timer の表示と本体フォーム・DB の値が一致する — 単体テスト (timer の組み立て + 本体の反映)
19. `race_distance` が本体の種目に無い距離 (75、12.5 など) なら候補を絞らずに案内が出る — 単体テスト
20. #53: 大会・エントリー・記録 (種目・メモ) を入力した状態で計測に行き、戻ると入力が残ったまま対象行にタイム・スプリット・(Premium なら) 動画が上書きで反映される — 単体テスト (下書きの保存・復元・反映順) + 手動
21. #53: 本体が終了されていても戻ったときに復元される。再起動時に有効な下書きがあれば続きを聞く — 単体テスト (AsyncStorage モック) + 手動
22. #53: 計測をやめて戻った (`not_found`)・期限切れ・使用済み・別アカウントでは、下書きの復元だけ行い §3 の文言を出す (`not_found` は §7 の v1.2 の文言) — 単体テスト
23. 下書きは 24 時間で、別ユーザーのものは復元しない。保存成功で消える — 単体テスト
24. timer が無いとき、iOS は App Store (id6759323295)、Android は案内文 — 単体テスト

### timer (#52 / #53)
25. 組み立て: ゴールを除き、`finish_time` と `split_time` を表示と同じ方法で切り捨て、メモ・距離を §1.1 の形にする — 単体テスト
26. 書き出し完了画面に「SwimHub に送る」が出る。timer はログイン必須で、ログイン済みならログインのシートを経由せずに送信へ進む — jest + 手動
27. 無料は案内シート。「動画なしで送る」でアップロードせずに insert して本体を開く — jest
28. 案内シートから購入すると、反映を待って動画付きで送れる — jest (subscription の変化をモック) + 手動 (サンドボックス)
29. Premium は upload-url → PUT → insert → 本体を開く。進捗が出る。アップロード失敗で「動画なしで送る / やり直す」、`PREMIUM_REQUIRED` で無料の案内シート、200MB / 600 秒超えで動画なしを案内 — jest
30. insert の主キー重複は成功扱い — jest
31. 本体が無いとき iOS は App Store (id6756808731)、Android は案内文 — jest
32. `measure` のパーサ: `returnUrl` が `swimhub://timer-result/{requestId}` と完全一致しなければ要求ごと無視 (`swimhub://auth/callback?...`、`https://...`、別の UUID、大文字小文字違い、`requestId` が UUID でない、`distance` が数でない) — 単体テスト
33. 未ログインで `measure` を開いてもパラメータが失われず、get-started に要求の1行と「キャンセルして戻る」が出る。キャンセルで要求を消して `returnUrl` を開き、ログイン後はホームのバナーから続けられる — jest
34. 要求があるとき、主ボタンが「SwimHub に戻って反映」になり、`id = requestId` で送って `returnUrl` を開く。キャンセルバナーで要求が消えて `returnUrl` が開く。`clearVideo` / `reset` では要求が消えず、サインアウトで消える — jest
35. `distance` がレース距離の初期値に入る — jest
36. timer のコードは `records` / `split_times` に書き込まない — grep (レビュー)

### 共通
37. 既存の記録作成・編集 (`CompetitionTabForm`・`RecordForm`)、動画のアップロード・削除、`swimhub://auth/callback`、`swimhubtimer://auth/callback` に回帰が無い — 既存テストが全部通る
38. 追加した文言が両アプリの 5 ロケールに揃い、製品名は「SwimHub Timer」、累計タイムは「スプリット」 — `messages-coverage.test.ts` (本体)、型チェック (timer)
39. 両アプリともネイティブ設定 (`app.json` / `app.config.js` の infoPlist・plugins) とネイティブ依存が変わっていない — diff 確認
40. 型チェック・lint・テストが両リポジトリで通る

## 5. 対象外

- timer から `records` / `split_times` への書き込み
- `RecordForm` への着地とボタン (大会未紐付け記録の編集画面は今回触らない)
- 無料ユーザーが書き出し前に送る導線
- 合成前の元動画、`split_times.note` 列
- アップロード後に insert が失敗した R2 の孤児 (退会時の `videos/{uid}/` 一括削除で消える)
- 古いバージョンのアプリにリンクが届いたときの表示
- 「SwimHub アカウントでワンタップログイン」、Universal Links / App Links

## 7. v1.1 の補足 (QA Phase A の質問への PM の決定)

### 共通・受信 (A1)
- A1 のモジュールは scanner 連携 (swimhub-tasks #147/#148、`docs/specs/scanner-handoff.md` §1.7) と共通: `lib/handoff-link.ts`・`stores/handoffInboxStore.ts`・`navigation/navigationRef.ts`・`hooks/useHandoffLinkReceiver.ts`・`navigation/handoffRoutes.ts`・`components/HandoffLinkDispatcher.tsx`。共通ファイルは scanner 側が書き、timer 側は写して `HANDOFF_ROUTES["timer-result"]` と自分の画面だけを足す
- `HANDOFF_ROUTES["timer-result"](id)` → `{ name: "TimerResultCompetitionSelect", params: { handoffId } }`

### DB・API
- 状態 RPC の優先順位: 行が無い → `not_found`、自分の行でない → `other_account` (期限・使用済みに関係なく)、自分の行で使用済み → `consumed`、自分の行で期限切れ → `expired`、それ以外 → `ok`
- cron は毎時 17 分。vault の secret 名は `timer_handoff_cleanup_cron_secret`、Edge Function の環境変数は `TIMER_HANDOFF_CLEANUP_CRON_SECRET`
- 定期削除のパス検証は、その行の `user_id` と `id` から組み立てた正しいパスとの完全一致。一致しないパスは R2 に送らず、DB の行は消す
- consume API: 入力が UUID でなければ 400

### 本体 mobile
- メモの形: `finish_memo` を先頭に、続けて `"{distance}m: {memo}"` を `\n` 区切りで並べる。メモが空のスプリットは行を作らない。#53 の追記は、既存のメモが空でなければ `既存 + "\n" + 追加分`
- #53 で対象が未保存の新しい行なら、記録 ID = `requestId` (= handoff ID)。既存の記録の行なら、その記録の ID のまま consume に渡す
- 受け渡し後に Premium でなくなっていたら、動画のプレビューは出さず、既存の `PremiumBadge` (compact、video_upload) と「動画は添付されません」の1行を出す
- (v1.2・PdM の最終確認を受けて) #53 で下書きを復元する経路で状態が `not_found` のときは、利用者が timer で計測をやめて戻った (キャンセルして戻る) 場合と区別できないため、エラー調の「見つかりません」ではなく「計測結果は送られていません。入力途中の内容を戻しました」の趣旨の文言を出す。下書きの無い経路 (#51/#52) の `not_found` は今のまま
- 再起動時の「続きから入力しますか？」は、MainStack に入って最初の1回だけ、`HandoffLinkDispatcher` と同じ層で出す。その時点で処理待ちの timer-result リンクがあるときは出さない (リンクの処理が復元を兼ねるため)

### timer
- 未ログインで `measure` を開いたら、いつもどおり get-started に出す。要求は保持したまま、要求があることの1行と「キャンセルして戻る」を出し、ログインすればホームのバナーから続けられる
- セッション切れで get-started に戻された場合は、再ログイン後にホームへ戻る。書き出し済みの動画への復帰は行わない
- paywall から戻ったとき: 購入・復元が成功していたら、`user_subscriptions` の反映を待つ。反映されたら動画付きで送る。反映されなければ `premiumNotReflected` を出し、「動画なしで送る / 閉じる」を選ばせる。購入せずに閉じたときは、無料の案内シートをもう一度出す
- `distance`: 無い・空 → null (要求は有効)。数でない・0 以下 → 要求ごと無視
- 要求がある間に新しい `measure` 要求が来たら、新しい方で上書きする。要求がある間、書き出し完了画面には「SwimHub に戻って反映」だけを出し、通常の「SwimHub に送る」は出さない
- `finish_memo` が空 (空白だけを含む) なら null
- `distance` の初期値は「最後のマークの距離が未入力のとき」に入れる
- 進捗は動画のアップロードの分だけ (サムネイルは含めない)。upload-url の 5xx・通信エラーも「アップロード失敗」と同じ扱い (動画なしで送る / やり直す)
- 200MB は 200×1024×1024 バイト (本体の VideoUploader と同じ)

## 8. 実機での手動確認 (自動テストで確かめられない項目)

前提: ステージングに migration 3本・Edge Function・vault を適用し、web をデプロイしておく (`docs/ops/timer-handoff.md`)。本体と timer を同じ Supabase・web に向けたビルドか OTA を入れる。Free・Premium (サンドボックス)・保護者のアカウントを1つずつ用意する。

**timer → 本体 (#51 / #52)**
- [ ] M-1 Premium: 端数のある計測 (例 1:23.456) を書き出して「SwimHub に送る」を押す。進捗 → 本体の大会選択 →「新しい大会として入力」で、タイム 1:23.45 (動画の数字と一致)・スプリット・メモ・動画のプレビュー・バナーが出て、種目の候補が距離で絞られる。保存すると記録詳細でラップが出て、動画を再生できる。同じリンクを開き直すと「すでに記録に保存されています」が出て、記録は増えない
- [ ] M-2 既存の大会を選ぶと、記録が1行追加されて選ばれた状態になる
- [ ] M-3 Free:「動画なしで送る」でアップロードせずに送れる。7ラップ以上の計測は3件に切られて案内が出る。75m の計測では種目の候補が絞られず、案内が出る
- [ ] M-4 200MB または 600秒を超える動画では「動画なしで送る」の案内が出る。アップロード中に機内モードにすると失敗し、「やり直す」で送れる
- [ ] M-5 未ログインで timer を開くとゲストを選ぶボタンが無く、「アカウントをお持ちの方はログイン」からログインできる。ログイン済みで書き出し完了画面の「SwimHub に送る」を押すと、ログインのシートを経由せずに送信へ進む
- [ ] M-6 paywall で購入すると、反映を待って動画付きで送られる。購入せずに閉じると、無料の案内シートがもう一度出る
- [ ] M-7 本体を削除した iOS では App Store (id6756808731) が開く。Android では案内文だけが出る
- [ ] M-8 本体が未ログイン・オンボーディング中なら保留され、ログイン後に開く。保護者アカウントでは開かずに案内が出る。timer の保護者アカウントでは「このアカウントでは送れません」が出る
- [ ] M-9 timer と本体で別のアカウントにログインしていると「別のアカウント」の文言が出る。`expires_at` を過去にすると「期限切れ」の文言が出る
- [ ] M-10 Premium で送った後に `user_subscriptions` を非 Premium にすると、プレビューが出ず、保存は動画なしになる。R2 の一時動画も消える
- [ ] M-11 consume の通信だけを遮断して保存すると「記録は保存されています」が出る。開き直して保存しても、記録は二重にならない

**本体 → timer → 本体 (#53)**
- [ ] M-12 大会タブフォームに入力 →「SwimHub Timer で計測」→ timer にバナーが出て、距離の初期値が入っている →「SwimHub に戻って反映」だけが出る → 同じフォームに戻り (戻るでもう1枚のフォームが出ない)、対象の行が上書きされ、メモは追記される
- [ ] M-13 1つのフォームで2行を続けて計測して保存すると、両方とも使用済みになる (Premium なら動画が両方に付く)。2行目の計測中に本体が終了されても同じ
- [ ] M-14 計測中に本体を強制終了してから戻ると、下書きから復元されて反映される。アイコンから起動すると「続きから入力しますか？」が出る。timer から戻るリンクで起動した場合は、この問いかけは出ない
- [ ] M-15 timer の「キャンセルして戻る」で戻ると、入力はそのままで「計測結果は送られていません…」が出る
- [ ] M-16 timer をログアウトした状態でリンクを開くと get-started が出て、要求があることの1行と「キャンセルして戻る」が出る (自動でゲストにはならない。ゲストは廃止)。ログインするとホームにバナーが出て計測を続けられる。timer を終了・再起動してもバナーが残り、サインアウトすると消える。続けて2回頼むと、後の依頼で上書きされる
- [ ] M-17 timer を削除した iOS では App Store (id6759323295) が開き、下書きは残らない

**共通**
- [ ] M-18 回帰: 本体のメール確認・Google ログイン (`swimhub://auth/callback`)、timer のログイン (`swimhubtimer://auth/callback`)、通常の記録作成・編集、動画のアップロード・削除
- [ ] M-19 定期削除: 動画付きの行を期限切れにして Edge Function を手で叩くと、行と R2 の動画・サムネイルが消える。secret が違えば 401。cron が毎時17分に動いている
- [ ] M-20 両アプリとも OTA で既存のビルドに配って M-1 が動く (ネイティブの変更は無い)

## 6. リリース順

1. swim-hub: migration 本番適用 (ユーザー承認の後)・vault secret・Edge Function・web デプロイ
2. swim-hub mobile / timer mobile (どちらも JS だけの変更なので OTA でも配れる)

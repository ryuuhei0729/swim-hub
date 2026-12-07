# SwimHub Scanner → SwimHub 解析結果の受け渡し (swimhub-tasks #147 / #148)

Sprint Contract v2 (2026-12-06)。Planner 素案に PdM 評価・PM 裁定・ユーザーの判断 (UI・ポリシー) を反映した。先例は `docs/specs/timer-handoff.md` (timer 連携。未コミット)。

v2.1 (2026-12): scanner のゲスト利用を廃止し、ログイン必須にした。ゲスト前提の記述 (ログインのシート・`isGuest` 分岐・ゲストの新規登録) を、セッション切れで再ログインする間の復元 (mobile は `step`、web は sessionStorage) の記述に置き換えた。番号は振り直していない。

- 本体: swim-hub `ryuuhei0729/feature-swimhub-tasks-147` (`~/SwimHub/.worktrees/scanner-handoff/swim-hub`)
- scanner: swimhub-scanner `ryuuhei0729/implement-issues-147` (`~/orca/workspaces/swimhub-scanner/blenny`)

設計は「受け渡しテーブル → 本体で入力済みフォームを開く → 保存は本体だけ」で timer 連携に揃える。揃えない箇所は 0.2 に理由を書いた。

## 0. 決めたこと

### 0.1 ユーザーが決めたこと (#147 の未決事項)

| 論点 | 決定 |
|---|---|
| 「読み取った後の画面」 | 作り直さない。`TimesheetScanModal` (mobile) と `OcrScanModal` (web) の results 段階に `initialResult` の入口を足すだけ。作り直しは別 issue |
| 本体の中の読み取り機能 | 閉じたまま残す (`SHOW_TIMESHEET_SCAN_ENTRY = false`)。今回は触らない |
| Web の範囲 | `/{locale}/scanner-import/{id}` は最初はチームの取り込みだけ。個人の練習への取り込みはモバイルだけ |
| 練習を新しく作るとき | **既存の練習作成フォーム** (場所・タグなど全部) を挟む |

### 0.2 timer に揃えた判断と、揃えない判断 (PM 確定)

| 論点 | 提案 | timer との関係 |
|---|---|---|
| 状態 RPC | `get_scanner_handoff_status(p_id) → 'ok' / 'not_found' / 'other_account' / 'expired' / 'consumed'`。SECURITY DEFINER | 揃える |
| ディープリンクの受け方 | React Navigation の `linking` は使わない。自前の受信ストア + `navigationRef`。MainStack に入れるまで保留。保護者は開かずに案内。**timer と同じモジュールを共用** (1.7) | 揃える |
| 相手アプリの有無 | `canOpenURL` は使わず `Linking.openURL` の失敗でフォールバック。`LSApplicationQueriesSchemes` / `<queries>` は足さない (OTA で配れる)。iOS は App Store、Android は案内文だけ (本体は Google Play 未公開) | 揃える。**#148 本文の「LSApplicationQueriesSchemes / `<queries>` に足す」とは食い違う** |
| 二重保存の防止 | 個人 = 練習ログの ID を handoff ID にする (主キーで二重を構造的に防ぐ)。チーム = `replace_practice_logs` が練習単位の置き換えなので、フォームの再保存では二重にならない。残る穴は「保存成功 → consume 失敗 → 再度リンクを開いて追加を選ぶ」で、端末マーカーで塞ぐ (1.6) | 一部揃えない。timer の「記録 ID = handoff ID」は、チームの保存 (`replace_practice_logs`) が ID を DB 側で採番するため使えない |
| consume | **RPC `consume_scanner_handoff`** (SECURITY DEFINER)。API Route は作らない | 揃えない。timer は R2 の動画の移動があるので API Route が要る。scanner は DB だけで完結し、mobile・web とも `supabase.rpc` で呼べる。**テーブルの UPDATE 権限を authenticated に一切与えずに済む** (issue 本文の「update は `consumed_*` だけ許可」より狭い) |
| 定期削除 | **pg_cron の SQL だけ** (`DELETE ... WHERE expires_at < now()`)。Edge Function・vault secret・R2 削除は要らない | 揃えない。scanner の受け渡しには R2 のファイルが無い。先例: `20260320000001_cleanup_webhook_events.sql` |
| 列単位 GRANT | INSERT は `id, menu, swimmers` だけ。`expires_at` / `created_at` / `consumed_*` / `user_id` は指定させない。UPDATE・DELETE は付けない | 揃える (より狭い) |
| `guardian_read_only_guard` | 付ける (新しいテーブルには自動では付かない。20261129000000 のループは「その時点の既存テーブル」だけ) | 揃える |
| `generate_weekly_usage_report` | **除外リスト `v_excluded` に入れる**。数えない | 揃える方向。期限後に削除されるので週次の件数が実態を表さない (`processed_webhook_events` と同じ扱い)。timer の `timer_handoffs` と同じ分類にそろえる |
| 保存の担当 | 練習ログ (`practices` / `practice_logs` / `practice_times`) は本体だけが書く。scanner は `scanner_handoffs` にだけ書く | 揃える |
| 解析結果の呼び方 | ユーザー向けの文言は「解析結果」で統一 (「読み取り結果」は使わない)。timer の「計測結果」と同じ位置づけ | timer §3 と言い回しを揃える |
| メニューの直し | scanner の結果画面ではメニュー (距離・本数・セット・サークル・メモ) は直せない (`stores/scanResultStore.ts` に更新関数が無い)。**メニューは本体のフォームで直す前提** | 前提の明記 |
| 日付 | 受け渡しデータは日付を持たない。取り込み先を選ぶ画面の初期値は **`created_at` の JST 日付**。選び直せる | PM 裁定 |
| 再送 | scanner は結果ごとに `handoffId` を持ち、結果を編集・作り直すまでは**同じ ID で再送** (23505 は成功扱い) | PdM 採用 (中-1) |
| 範囲の正本 | 距離 1〜4000・本数 1〜50・セット 1〜20 の正本は scanner の `validateScanResult` (`apps/shared/validation/scan-result.ts:15-35`) と `scan-timesheet` (`index.ts:355-360`)。DB の CHECK・本体 shared・scanner の組み立ては**同じ値**を持つ (1.2) | PdM 採用 (中-3) |
| 保護者 | timer と同じ (本体 mobile は開かずに案内、Web は既存の `GuardianAppOnlyNotice`) | 揃える |
| 個人の取り込み先 | 自分の個人練習 (`team_id IS NULL`) のみ。チーム練習への「自分のログ追加」は対象外 | PM 確定 |

## 1. 共通の契約

### 1.1 受け渡しデータ (`scanner_handoffs` の行)

| 列 | 型 | 内容 |
|---|---|---|
| `id` | uuid PK | scanner が発行 (`randomUUID`) |
| `user_id` | uuid NOT NULL DEFAULT auth.uid() → `users(id)` ON DELETE CASCADE | |
| `menu` | jsonb NOT NULL | `{ distance, repCount, setCount, circle, description }` (scanner の結果画面で直した後の値) |
| `swimmers` | jsonb NOT NULL | `[{ no, name, style, times }]` |
| `created_at` / `expires_at` | timestamptz NOT NULL | `expires_at` 既定 `now() + 24h`。クライアントは指定できない (列 GRANT から外す) |
| `consumed_at` / `consumed_practice_id` | NULL | `consumed_practice_id` → `practices(id)` ON DELETE SET NULL |

index: `(user_id, expires_at)`、`(expires_at)` (cron 用)。

`menu` / `swimmers` の形は、本体の `TimesheetScanResult` (`packages/shared/utils/timesheetScan.ts:7-21`) と scanner の `ScanTimesheetResponse` (`apps/shared/types/api.ts:20-46`) で**同じ**。差は `style` だけ (本体は `string`、scanner は `"Fr"|"Br"|"Ba"|"Fly"|"IM"`)。受け取る側は `toStyleCode()` を通し、通らなければ解析結果全体を「形式が不正」として開かない (§7.2-1)。

### 1.2 形の検証 (CHECK)

`public.scanner_handoff_payload_is_valid(menu jsonb, swimmers jsonb) RETURNS boolean` (IMMUTABLE) を作り、`CHECK` から呼ぶ。境界は **scanner の `validateScanResult` (`apps/shared/validation/scan-result.ts:15-35`) と `scan-timesheet` (`supabase/functions/scan-timesheet/index.ts:355-360`) に揃える**。

| 対象 | 条件 |
|---|---|
| `menu` | object。`distance` 整数 1〜4000、`repCount` 整数 1〜50、`setCount` 整数 1〜20、`circle` は null または 0 < x ≤ 3600、`description` は文字列 500 文字以下 (無ければ空とみなす)。`octet_length(menu::text) ≤ 4096` |
| `swimmers` | array、200 件以下。`octet_length(swimmers::text) ≤ 262144` (256KB) |
| `swimmers[]` | object。`no` 整数 1〜1000 で重複なし、`name` 文字列 100 文字以下 (空文字可)、`style` は 5 種のどれか、`times` は array |
| `times[]` | **長さ ≤ `repCount × setCount`**。各要素は null または 0 < x < 36000 (秒) |

**正本と同期**: この境界の正本は上記 2 か所 (scanner 側)。DB の CHECK、本体 `parseScannerHandoffPayload` (W6)、scanner の `buildScannerHandoffPayload` (S1) は同じ値を持ち、**3 か所に同じ境界値のテスト (4000/4001、50/51、20/21、18/19 件など) を置く**。値を変えるときは scanner の 2 か所と本体 3 か所を同時に直す。配列の大きさ (選手 200 件・サイズ 256KB・`times` の長さ) は DB の CHECK で縛る。受け取り側 (本体) は `toStyleCode`、範囲、`times` の長さを必ず検証し、通らなければ開かずに「解析結果の形式が不正です」を出す。

「長さ ≤ rep × set」を縛る理由: `buildScanMenuDrafts` は `times` の添字から `setNumber = floor(i / repCount) + 1` を計算するので (`timesheetScan.ts:207-212`)、長いと `set_number > set_count` のタイムができる。画面の格子は `repCount × setCount` までしか出さない (`TimesheetScanModal.tsx:330,406`)。scanner の `addSwimmer` は先頭の選手の `times.length` で作る (`stores/scanResultStore.ts:56`) ので、通常は一致する。

### 1.3 URL

- 本体を開く: `swimhub://scanner-result/{handoffId}` (`handoffId` は UUID。クエリは無視)
- Web: `https://swim-hub.app/{locale}/scanner-import/{handoffId}` (`locale` は ja / en / zh / ko / de。scanner Web と本体 Web で同じ: `apps/web/i18n/routing.ts:4`)
- 本体が無いとき: iOS は App Store (`https://apps.apple.com/app/id6756808731`)。Android は案内文だけ

### 1.4 状態 RPC

`public.get_scanner_handoff_status(p_id uuid) RETURNS text` (SECURITY DEFINER、`search_path` 固定、authenticated のみ EXECUTE)。`'ok' | 'not_found' | 'other_account' | 'expired' | 'consumed'` のどれかだけを返し、行の中身は返さない。優先順位は `not_found` (行が無い) → `other_account` → `consumed` → `expired` → `ok`。

RLS の SELECT は **「自分の行で、未使用・未期限切れのものだけ」** に絞る。「`ok` なら読める、`ok` 以外は読めない」が DB で保証され、画面側の分岐ミスでも期限切れ・使用済みの中身が読めない。

### 1.5 consume RPC

`public.consume_scanner_handoff(p_id uuid, p_practice_id uuid, p_practice_log_id uuid DEFAULT NULL) RETURNS text` (SECURITY DEFINER、authenticated のみ)。返り値: `'ok' | 'already' | 'not_found' | 'other_account' | 'expired' | 'consumed' | 'forbidden'`。

- 先に `UPDATE ... SET consumed_at = now(), consumed_practice_id = p_practice_id WHERE id = p_id AND user_id = auth.uid() AND consumed_at IS NULL AND expires_at > now()` で claim し、**更新行数で判定**する (読んでから書かない)
- 同じ `p_practice_id` で使用済み → `'already'` (冪等。成功扱い)。別の練習で使用済み → `'consumed'`
- 認可 (claim の前): `p_practice_id` の練習が (a) `team_id IS NULL` で `user_id = auth.uid()`、または (b) `is_team_admin(team_id, auth.uid())` (`replace_practice_logs` と同じ規則: `20261202000001_security_fixes_membership_practice_logs.sql:633-636`)。満たさなければ `'forbidden'` で claim しない
- `p_practice_log_id` を渡したとき (個人): その行が存在し、`user_id = auth.uid()` かつ `practice_id = p_practice_id` でなければ `'forbidden'`。**保存されていないログでは consume できない**
- チームでは保存の証明ができない (`replace_practice_logs` が ID を採番するため)。claim は「保存済みの申告」であり、保存の証明ではない。申告を偽ると損をするのは本人だけ

### 1.6 二重保存の防止

**前提 (実装を読んで確認した)**: `replace_practice_logs` は **練習単位の置き換え**。チーム練習では `DELETE FROM practice_logs WHERE practice_id = ...` でその練習の全員のログを消してから入れ直す。個人練習でも自分のログを全部消してから入れ直す (`20261202000001_security_fixes_membership_practice_logs.sql:805-809`)。追記ではない。個人の保存画面 (`PracticeTabFormScreen`) はこの RPC を使わず、ログごとに `createOrUpdateById` で作る (`PracticeTabFormScreen.tsx:1014-1037`)。

**個人 (mobile)**
- 取り込んだメニューの練習ログ ID = handoffId。`draftLogIdsRef` に `menu.id → handoffId` を入れておく (`PracticeTabFormScreen.tsx:250-254,1014-1022`)。再保存は `createOrUpdateById` で更新になり、1 handoff に対してログは最大 1 件
- 保存成功 → `consume_scanner_handoff(handoffId, practiceId, handoffId)`。失敗したら 1 回だけ再試行。それでも失敗なら「練習ログは保存されています」と出して閉じる
- consume 失敗後に同じリンクを開き直したとき: 状態が `ok` でも、**`practice_logs` に `id = handoffId` の自分の行があれば、フォームを開かずにその `practice_id` で consume だけ行い**「すでに保存されています」と出す。端末の状態に頼らず、端末を変えても効く

**チーム (mobile・web)**
- 同じフォームの中の再保存は、フォームが既存ログを読み込み直して `replace` するので二重にならない。新規練習を作った直後 (保存失敗など) も同じ
- 保存成功 (`replace_practice_logs` の成功直後、consume より前) に、端末に `scannerHandoffSaved:{userId}:{handoffId} = practiceId` を残す (mobile は AsyncStorage、web は localStorage)。consume が成功したら消す
- 同じリンクを開き直したとき、状態 `ok` かつマーカーがあれば、フォームを開かずに `consume(handoffId, マーカーの practiceId)` だけ行い「すでに保存されています」と出す
- 端末を変えた場合などマーカーが無いときは防げない。既存ログのある練習を選ぶと、既存の「上書き / 後ろに追加」の確認 (`TeamPracticeLogBulkFormScreen.tsx:591-603`、web `PracticeLogClient.tsx:857-` の `showOverwriteConfirm`) が出るので、そこで利用者が選ぶ。許容する残余リスク

### 1.7 ディープリンク受信モジュールの共用 (timer と同じものを両方が使う)

ファイル名・API を固定して、どちらが先にマージされても他方が乗れるようにする。**timer-handoff.md (A1) は名前を決めていないので、PM が timer 側の実装者にも同じ名前を伝えること** (7 の論点 1)。

| ファイル (`apps/mobile/` 以下) | 内容 |
|---|---|
| `lib/handoff-link.ts` | 純関数。`type HandoffLinkKind = "timer-result" \| "scanner-result"`、`parseHandoffLink(url): { kind, id } \| null`。`swimhub://{kind}/{uuid}` の完全一致だけ受ける (クエリ・フラグメントは無視、UUID は小文字化)。`swimhub://auth/callback?...` や未知の kind は null |
| `stores/handoffInboxStore.ts` | メモリだけの zustand。`pending: HandoffLink \| null`、`push(link)` (後から来たものが勝つ)、`take()` |
| `navigation/navigationRef.ts` | `createNavigationContainerRef<RootStackParamList>()`。`App.tsx:170` の `<NavigationContainer ref={navigationRef}>` |
| `hooks/useHandoffLinkReceiver.ts` | `Linking.getInitialURL` と `addEventListener("url")` を **1 回だけ** 購読し、`parseHandoffLink` の結果を store に push する。`AppNavigator` (`App.tsx` の `renderStack` より上、未ログインでも生きる位置) で呼ぶ。`AuthProvider.tsx:854-856` の `handleDeepLink` は `isEmailAuthCallback` でないURLを無視するので衝突しない |
| `navigation/handoffRoutes.ts` | `HANDOFF_ROUTES: Partial<Record<HandoffLinkKind, (id: string) => { name; params }>>`。**各 PR は自分の kind の 1 行だけ足す** |
| `components/HandoffLinkDispatcher.tsx` | `NavigationContainer` の中。`isAuthenticated && onboardingCompleted && !isGuardian && navigationRef.isReady()` になるまで `take()` しない。保護者なら案内を出して捨てる。条件が揃ったら `HANDOFF_ROUTES[kind]` で `navigate` |

衝突を避ける手順の推奨: **上の 6 ファイルだけの小さな「受信基盤」PR を先に出して、timer と scanner の両方がそれに rebase する**。それが無理なら、先にマージした側が 6 ファイルを作り、後の側は `HandoffLinkKind` と `HANDOFF_ROUTES` と `navigation/types.ts` の追加行だけを足す。

### 1.8 権限 (RLS・GRANT・保護者)

- RLS 有効。SELECT: `user_id = (SELECT auth.uid()) AND consumed_at IS NULL AND expires_at > now()`。INSERT: `WITH CHECK (user_id = (SELECT auth.uid()))`。UPDATE / DELETE ポリシーは作らない
- `REVOKE ALL ... FROM PUBLIC, anon, authenticated` のあと `GRANT SELECT ON ... TO authenticated`、`GRANT INSERT (id, menu, swimmers) ON ... TO authenticated`、`GRANT ALL ... TO service_role` (`20261128000000_add_record_feedbacks.sql:243-249` と同じ書き方)
- `guardian_read_only_guard` を `BEFORE INSERT OR UPDATE OR DELETE ... FOR EACH STATEMENT` で付ける (`20261129000000_add_guardian_role.sql:139-142` と同じ)。cron の DELETE は `auth.uid()` が NULL で `is_guardian_account()` が false なので通る
- 暴走防止: `BEFORE INSERT` トリガ (SECURITY DEFINER) で、同じユーザーの未期限切れの行が 50 件以上なら拒否する
- RPC 2 つ: `REVOKE ALL FROM PUBLIC, anon`、`GRANT EXECUTE TO authenticated, service_role`

### 1.9 定期削除

`cleanup-scanner-handoffs`、毎時 (`17 * * * *`)、`DELETE FROM public.scanner_handoffs WHERE expires_at < now()` (使用済みも含めて期限で消す)。pg_cron の有無を `pg_extension` で確かめ、無ければ `RAISE NOTICE` だけで完走する書き方 (`20260320000001_cleanup_webhook_events.sql`、`20260820000001_auto_close_past_attendance_status.sql:152-170` と同じ)。Edge Function・vault secret・`invoke_*` 関数は作らない。

### 1.10 週次レポート

`generate_weekly_usage_report` の除外リスト `v_excluded` に `'scanner_handoffs'` を足す。関数全体を書き直さず、`pg_get_functiondef` の文字列置換で足す先例 (`20261202000012_weekly_report_classify_focus_points_feedbacks.sql`) に従う。置換が 1 件も当たらなければ `RAISE EXCEPTION`。timer の `timer_handoffs` を足す migration と同時に当たっても壊れないように、**置換の目印の文字列を残したまま後ろに足す**。

## 2. 成果物と担当

### web-developer (swim-hub: DB・web・shared)

- **W1 migration `20261208000000_add_scanner_handoffs.sql`**: テーブル、`scanner_handoff_payload_is_valid` と CHECK (1.2)、index、RLS・GRANT・保護者トリガ・件数上限トリガ (1.8)
- **W2 migration `20261208000001_scanner_handoff_rpcs.sql`**: 状態 RPC (1.4)、consume RPC (1.5)
- **W3 migration `20261208000002_register_scanner_handoff_cleanup_cron.sql`** (1.9)
- **W4 migration `20261208000003_weekly_report_exclude_scanner_handoffs.sql`** (1.10)
- **W5 pgTAP `supabase/tests/38_scanner_handoffs.test.sql`** (番号は他の追加と重ならない次の空き番号にする) + 生成型 `packages/shared/types/supabase-schema.ts` の更新
- **W6 shared `packages/shared/utils/scannerHandoff.ts`**: `ScannerHandoffPayload` 型、`parseScannerHandoffPayload(row)` (1.2 と同じ境界。`toStyleCode`、`times` の長さ・値の検証。範囲外は null)、状態の型・文言キー、`pickOwnSwimmer(payload, myName)` (`findBestMemberMatch` を使い、自分の行の初期選択を返す)。**zod は `packages/shared` に入っていない** (確認済み) ので手書きのガード。mobile・web の両方が使う
- **W7 web 受信ページ** `app/[locale]/(authenticated)/scanner-import/[handoffId]/page.tsx` (Server: 状態 RPC → `ok` 以外は §3 の文言) と `_client/ScannerImportClient.tsx`: 要約 → 管理者のチームを選ぶ → その日の練習を選ぶ or 新しく作る。新しく作るときは**既存の `PracticeBasicForm` (`teamMode`) を開き**、`TeamPracticesAPI.create` (`TeamPractices.tsx:200-247` の `handlePracticeBasicSubmit` と同じ手順。共通化できる部分は切り出す) で作ってから `/teams-admin/{teamId}/practices/{practiceId}/logs?scannerHandoff={id}` へ。管理者のチームが無ければ専用の案内「管理者になっているチームがありません。Web ではチームの練習記録に取り込みます。自分の練習記録へは SwimHub アプリから取り込めます」(個人は Web では出さない)。**`other_account` のときは今ログイン中のアカウント (メール) を出し、「ログアウトして別のアカウントでログイン」を置く** (ログアウト後は `redirect_to` で同じ URL に戻る)。日付の初期値は `created_at` の JST 日付 (選び直せる)
- **W8 `OcrScanModal` (`apps/web/components/team/OcrScanModal.tsx`)**: `initialResult?: TimesheetScanResult` を追加。ある間は最初から `results` 段階、`autoAssignMembers` で割り当て済み、「もう一度読み取る」(`:586-599`) は出さない。`resetModal` / `handleClose` が `upload` に戻さないようにする。AI は呼ばない
- **W9 logs ページ** `.../logs/page.tsx` で `searchParams.scannerHandoff` を受け、`PracticeLogDataLoader` → `PracticeLogClient` に渡す。`PracticeLogClient` は `scannerHandoff` があれば `showOcrModal` を初期 true にして `initialResult` を渡し、`handleOcrApply` (`:857`) を通す (Free の上限で落とす処理もそのまま)。保存成功後に consume、失敗時は localStorage マーカー (1.6)。保存後の遷移 (`router.push(.../?tab=practices)` `:837`) は変えない
- **W10 (ログインと `redirect_to`)**: 下の `protectedRoutes` への追加に加えて、**メール・Google・Apple のどのログインでも、オンボーディング完了後も `redirect_to` を引き継いで取り込み画面へ戻す**。現状は Google/Apple が `redirectTo` に `/${locale}/onboarding` を固定していて (`contexts/AuthProvider.tsx:173-175`)、オンボーディング済みなら `/dashboard` へ送る (`onboarding/page.tsx:16-18`) ため、元の URL が失われる。`redirect_to` を `/{locale}/onboarding` にも渡し、完了時 (`OnboardingWizard.tsx:89` 付近) と完了済みの `onboarding/page.tsx` で `getSafeRedirectUrl` を通した値へ送る。**`redirect_to` は同一オリジンの相対パスだけを受ける** (既存の `utils/redirect.ts` の検証を必ず通し、`//evil.com`・`/\evil.com`・エンコードの回避・`..` は既定の `/dashboard`。取り込み画面を開くためにこの検証を緩めない)。既存のログイン経路の回帰テストを成功条件に入れる (43〜45)
- **W10 つづき `lib/supabase-auth/middleware.ts:178-190` の `protectedRoutes` (`:165-177` 付近の一覧) に `"/scanner-import"` を足す**。足さないと未ログインは 404 になる (`__tests__/auth/unknownRouteNotFound.test.ts` がこの一覧と `app/[locale]` を突き合わせる)。ログイン後は `redirect_to` (パスのみ。`:236-241`) で元の URL に戻れる
- **W11 i18n**: `packages/shared/messages/{ja,en,ko,zh,de}.json` の名前空間 `scannerHandoff` (mobile と共通。issue 本文の `apps/shared/messages/` は古い)
- **W12 運用手順** `docs/ops/scanner-handoff.md` (本番適用前の `migration list --linked` 確認。cron 登録の確認。vault・Edge Function は無い)

### app-developer A (swim-hub mobile)

- **A1 受信**: 1.7 の 6 ファイル。`navigation/types.ts` の `MainStackParamList` に `ScannerHandoff: { handoffId: string }` を追加、`MainStack.tsx` に登録、`HANDOFF_ROUTES["scanner-result"]`
- **A2 取り込み先を選ぶ画面 `screens/ScannerHandoffScreen.tsx`**:
  1. 状態 RPC → `ok` 以外は §3 の文言を出して開かない
  2. 個人のログ存在確認 / チームのマーカー確認 (1.6)。あれば consume だけして完了
  3. `ok` なら行を読み (`parseScannerHandoffPayload`)、要約 (メニュー・選手数・日付) を出す。**受け渡しデータには日付が無い**ので、日付の初期値は `created_at` の JST 日付にして選び直せるようにする。`other_account` のときは今ログイン中のアカウント (メール) を出す。保護者は開かずに案内 (timer と同じ)
  4. 「チームに取り込む」(管理者のチーム = `getMyTeams()` のうち `role==="admin"` かつ承認済み・現役。`packages/shared/api/teams/core.ts:96-116`)。無ければこの選択肢を出さず §3 の案内
  5. 「自分の練習に取り込む」
  6. その日の練習を選ぶ or 新しく作る
- **A3 チーム**: 既存練習 → `navigate("TeamPracticeLogBulkForm", { practiceId, teamId, scannerHandoffId })`。新規 → `navigate("PracticeTabForm", { teamId, date, origin: "teamAdmin", scannerHandoffId })` (管理者の練習作成の導線 `TeamPracticeList.tsx:216-224` と同じ。`PracticeForm` は `PracticeTabForm` へのシム)。`PracticeTabFormScreen` は `scannerHandoffId` があり、保存で練習ができたら `isSaved` の効果 (`:578-583`) で `goBack` ではなく `navigation.replace("TeamPracticeLogBulkForm", { practiceId: resolvedPracticeId, teamId, scannerHandoffId })` にする
- **A4 `TimesheetScanModal`**: `initialResult?: TimesheetScanResult` を追加。`visible` になったとき、あれば `step = "results"`、`scanResult` を入れ、`autoAssignMembers` で割り当てる (`:193-201` と同じ処理)。**`visible` が false になったときの `reset()` (`:101-103`) で `upload` に戻さない**。ある間は「もう一度読み取る」(`:493-505`) を出さない (本体の AI 読み取りに入れないため。やり直したいときは scanner に戻る)。AI (`functions.invoke("scan-timesheet")`) を呼ばない
- **A5 `TeamPracticeLogBulkFormScreen`**: パラメータ `scannerHandoffId` を追加。あれば `useScannerHandoffQuery(handoffId)` で行を読み、読み込み (`:333-400`) 完了後に `showScanModal` を開く。反映は既存の `handleScanApply` (`:538-604`。Free の上限で落とした分の通知・上書き / 追加の確認はそのまま)。`SHOW_TIMESHEET_SCAN_ENTRY` は **false のまま** (`:60`)。取り込みの間だけ「SwimHub Scanner から読み込みました  [解析結果を開く]」のバナーを出し、モーダルを閉じても再表示できるようにする (読み取りの入口は閉じたままなので、これが唯一の再表示手段)。`handleScanApply` が上限で落としたときの Alert の見出しは、取り込み時だけ `common.notice` にする (通常は `common.error`。引数で渡す)。保存成功 (`handleSubmit` の `replace_practice_logs` 成功直後 `:812-846`) にマーカーを書き、`isSaved` 後に consume。保存後の戻りは `goBack` のまま (A3 の replace で、戻り先は取り込み画面)。戻ってきた取り込み画面は状態を取り直し、`consumed` なら「取り込みました」を出して MainTabs へ
- **A6 個人**: `navigate("PracticeTabForm", { practiceId?, date, initialTab, scannerHandoffId, scannerSwimmerNo })`。新規は `initialTab: "practice"` (場所・タイトルを先に入れさせる)、既存は `"log"`。`PracticeTabFormScreen` は初期化 (`:387-547`) が終わったあと **1 回だけ** (`scannerAppliedRef`)、`scannerSwimmerNo` の選手 1 人分を `PracticeMenu` にして入れる: 種目 = `toStyleCode`、`swimCategory = "Swim"`、距離・本数・セット・サークル (分・秒に分解)・メモ = `menu.description`、タイム。何も触っていない既定メニューなら置き換え、既存ログがあれば末尾に追加。`draftLogIdsRef.set(menu.id, handoffId)`。`snapshotRef` は更新しない (破棄確認が出る)
- **A7 個人の Free 上限**: 上限は DB のトリガ (`enforce_free_practice_times_limit`、`20261202000001...sql:1200-`) と画面 `PracticeTimeFormScreen.tsx:78-81` にあるが、`PracticeTabFormScreen` には無い。取り込むメニューは `getPracticeTimeAllowance(0, isPremium)` (`packages/shared/utils/premium.ts:88-91`) までに切り、落としたら既存の `forms.premium.practiceTimeLimit` で、見出しは `common.notice` で知らせる (チームの `limitTimes` `TeamPracticeLogBulkFormScreen.tsx:542-549` と同じ考え方)。切る処理は純関数にして単体テストする
- **A8 個人の保存と consume**: `executeSave` の全ログ・全タイム保存後 (`:1084` の判定の後、`setIsSaved` `:1099` の前) に `consume(handoffId, savedPracticeId, handoffId)`。失敗時は 1 回再試行、それでも失敗なら §3 の文言
- **A9 i18n** (W11 と同じ名前空間。mobile 側の画面の文言)
- 触らない: `SHOW_TIMESHEET_SCAN_ENTRY`、`PracticeLogFormScreen` (`PracticeTabForm` へのシム。issue のヒントにあるが実体ではない)、`replace_practice_logs`、ネイティブ設定

### scanner 担当 (swimhub-scanner の mobile と web)

**mobile (`apps/mobile`)**
- **S1 組み立て** (`apps/shared` に純関数 `buildScannerHandoffPayload(menu, swimmers)`、web と共用): `times` を `repCount × setCount` の長さに揃え (足りなければ null で埋める。超える分は捨てずに送信を止めてエラー)、各タイムを**小数第 2 位に丸める**、`name` は trim して 100 文字まで、`style` が 5 種でなければ送らない。1.2 と同じ境界で検証し、通らなければ送らずエラー
- **S2 結果画面のボタン (推奨案: 結果表のすぐ下・書き出しの上に独立した主ボタン)**: `app/(app)/index.tsx:495-496` の `<ResultTable />` と `<ExportSheet />` の間に独立した主ボタンとして「SwimHub に送る」を置く。`ExportSheet.tsx` は書き出し専用なので混ぜない。見た目の案は付録 A。選手が 0 人のときは出さない
- **S3 未ログイン**: scanner mobile はログイン必須 (2026-12 にゲスト廃止) で、(app) の画面には未ログインで入れないため、ログインを促すシートは無い。セッション切れで `get-started` (`(auth)` グループ) に戻され、再ログイン後に `AuthGate` が `/(app)` へ `replace` すると `ScannerScreen` が作り直され `step` が `"idle"` に戻る。**再ログインから戻って結果を失わず、そのまま送信を続けられる**ように、`step` の初期値を `menu !== null ? "result" : "idle"` にして `useScanResultStore` から復元する
- **S4 送信**: `expo-crypto` の `randomUUID()` で `handoffId` を作り (`expo-crypto` は入っている: `package.json`、`lib/supabase.ts` でも使用)、`supabase.from("scanner_handoffs").insert({ id, menu, swimmers })` (`lib/supabase.ts` の `supabase` は null があり得るのでガード)。主キー重複 (23505) は成功扱い。権限エラー・ネットワークエラーは §3 の文言。送信中は二重タップを止める
- **S4b 再送と表示**: 結果ごとに `handoffId` を store に持ち (`setResult` / 名前・種目・タイム・選手の追加削除の更新で作り直す)、編集・作り直しが無い間は**同じ ID で再送**する。送信ボタンの近くに**送り元のアカウント (メール)** を出す (本体で別アカウントだと開けないため)。非 Premium かつ `repCount × setCount > 18` のときは補足「SwimHub の無料プランでは 1 メニューあたり 18 件までです。超えた分は取り込まれません」を出す (値は本体の `FREE_PLAN_LIMITS.PRACTICE_TIMES_PER_LOG` = 18、`packages/shared/constants/premium.ts:11`。scanner 側は定数として持ち、本体と同じ値であることをコメントとテストで固定する)
- **S5 本体を開く**: `Linking.openURL("swimhub://scanner-result/{id}")` を試し、失敗したら iOS は App Store (`apps.apple.com/app/id6756808731`)、Android は案内文だけ。**`LSApplicationQueriesSchemes` / `<queries>` は足さない・`canOpenURL` は使わない** (`app.json` / `app.config.js` の plugins・infoPlist は変えない)
- **S6**: `practices` / `practice_logs` / `practice_times` に書かない
- **S7 i18n**: `packages/i18n/src/locales/{ja,en,de,ko,zh}.ts` (`TranslationShape` が 5 ロケールの揃いを型で強制する)

**web (`apps/web`)**
- **SW1 ボタン (推奨案: 結果表のすぐ下・書き出しの上)**: `src/components/scanner/ScannerFlow.tsx:317-319` の `<ResultTable />` と書き出しの `<div>` の間に主ボタン「SwimHub に送る」。補足「Web ではチームの練習記録に取り込みます (自分の練習記録へは SwimHub アプリから)」と、送り元アカウント (メール)、非 Premium の 18 件の補足 (S4b と同じ) を添える。S1 の純関数を使う
- **SW2 ログイン切れ**: scanner はログイン必須 (2026-12 にゲスト廃止) で、web の sessionStorage 退避は、ログインが切れて再ログインする間のために残す。ログインが切れているときはログインを促す。ログイン画面は `/${locale}/login` で、ログイン後は `/${locale}` に戻る (`LoginForm.tsx:117,409`) ため `ScannerFlow` の `result` state は消える。**ログインへ行く前に `{ menu, swimmers, handoffId }` を `sessionStorage` に退避する** (OAuth の全画面遷移でも同じタブなら残る)。scanner web のログインに、同一オリジンの相対パスだけを受ける `redirect_to` を足して結果画面 (`/${locale}`) に戻し、`ScannerFlow` が復元して「送信を続ける」を出す。自動では送らない (ポップアップブロックのため。利用者が押す)
- **SW3 送信**: `getSupabaseBrowserClient()` で `insert`。**ポップアップブロックを避けるため、クリック直後に同期で `window.open("about:blank", "_blank")` して、insert 成功後に `win.location.href = https://swim-hub.app/{locale}/scanner-import/{id}` にする。失敗したらそのタブに案内を出すか閉じ、元の画面にエラーと「SwimHub で開く」リンク (`https://swim-hub.app/{locale}/scanner-import/{id}`) を出す** (insert が成功して開けなかったときも同じリンクで開ける)。`locale` は `useParams()` の値
- **SW4 i18n**: scanner web の翻訳 (`packages/i18n` 共通)
- **SW5**: 練習ログに書かない

## 3. 状態ごとの文言

本体 (§2 A2 / W7):

| 状態 | 文言の要旨 |
|---|---|
| `not_found` | 解析結果が見つかりません |
| `other_account` | SwimHub Scanner で別のアカウントにログインして解析された結果です |
| `expired` | 解析結果の期限 (24 時間) が切れています。Scanner からもう一度送ってください |
| `consumed` | この解析結果はすでに練習ログに保存されています |
| 管理者のチームが無い | 管理者になっているチームがないため、自分の練習にだけ取り込めます (Web は「管理者になっているチームがありません」) |
| 保存済みで consume 失敗 | 練習ログは保存されています。取り込み状態の更新に失敗しました |
| 保存済みのリンクを開き直した | この解析結果はすでに保存されています |
| 保護者アカウント | 保護者アカウントでは取り込めません (timer と同じ扱い) |
| `other_account` の補足 | 現在のアカウント: {メール}。Web は「ログアウトして別のアカウントでログイン」 |
| 形式が不正 | 解析結果の形式が不正です |
| Free の上限で落とした | 既存 `forms.premium.practiceTimeLimit` を使い、見出しは `common.notice` |

scanner:

| 場面 | 文言の要旨 |
|---|---|
| ボタン | SwimHub に送る (補足「SwimHub でチームか自分の練習を選んで保存します」。Web は「Web ではチームの練習記録に取り込みます (自分の練習記録へは SwimHub アプリから)」) |
| ログイン切れ (web) | 「SwimHub に送るにはログインが必要です」+ ログイン / 登録 (mobile は get-started に戻るのでこの文言は出ない) |
| 本体が無い (iOS) | SwimHub アプリが入っていません。App Store を開きます |
| 本体が無い (Android) | SwimHub アプリ (Android 版) は現在準備中です |
| 送信失敗 | 送信できませんでした。通信を確かめてもう一度お試しください |
| 権限エラー | このアカウントでは送れません |
| 送り元 | 送信先アカウント: {メール} |
| 非 Premium で 19 件以上 | SwimHub の無料プランでは 1 メニューあたり 18 件までです。超えた分は取り込まれません |

## 4. 成功条件と検証方法

### DB・shared (swim-hub)
1. RLS: 他人の行を SELECT できない。anon は何もできない。authenticated は UPDATE / DELETE できない。INSERT は `user_id` が自分のときだけ — pgTAP
2. INSERT できる列は `id, menu, swimmers` だけ。`expires_at` / `created_at` / `consumed_*` / `user_id` を指定した INSERT は拒否 — pgTAP
3. CHECK: 範囲外 (distance 0・4001、repCount 51、setCount 21、style "XX"、`times` が rep×set を超える、時間 0・36000、`no` 重複、選手 201 件、サイズ超過、`menu` が配列) は拒否。実物の形 (6本×3セット = 18 件に null を混ぜたもの) は通る — pgTAP
4. 期限切れ・使用済みの行は自分でも SELECT できない — pgTAP
5. 保護者アカウントは INSERT できない。1 ユーザーが未期限切れを 50 件持つと次の INSERT は拒否 — pgTAP
6. 状態 RPC が 5 つの状態を優先順位どおり返し、行の中身を返さない。anon は実行できない — pgTAP
7. consume: 成功 (`consumed_at` / `consumed_practice_id` が入る)、同じ練習で 2 回目は `already`、別の練習なら `consumed`、期限切れ `expired`、別アカウント `other_account`、他人の個人練習・管理者でないチームの練習・存在しない練習は `forbidden` で claim されない、`p_practice_log_id` が他人のログ・別の練習のログなら `forbidden` — pgTAP
8. 定期削除: 期限切れの行 (未使用・使用済みとも) が消え、有効な行は残る。pg_cron が無い環境で NOTICE だけで完走する。cron の DELETE が保護者トリガで止まらない — pgTAP
9. 週次レポート: `scanner_handoffs` が「未分類テーブル」に出ない — 既存 pgTAP 20 (K-1〜K-3) が通る
10. `parseScannerHandoffPayload` が 1.2 と同じ境界で受け入れ・拒否する。scanner の `validateScanResult` と同じ境界値 (distance 4000/4001、repCount 50/51、setCount 20/21) のケースを両側のテストに入れる。`style` の小文字 ("fr") は `"Fr"` になる — vitest
11. 型: `ScannerHandoffPayload` は `TimesheetScanResult` に代入できる。scanner の `ScanTimesheetResponse` は payload に代入できる — 型テスト (両リポジトリ)

### 本体 mobile
12. `parseHandoffLink` は `swimhub://scanner-result/{uuid}` / `swimhub://timer-result/{uuid}` だけを kind 付きで返す。クエリ・フラグメント付きも通る。`auth/callback`・別 scheme・UUID でないもの・未知の kind は null — 単体
13. ログアウト中・オンボーディング中に届いたリンクは保留され、MainStack に入ってから開く。コールドスタートでも同じ。保護者アカウントでは開かずに案内して捨てる。timer と scanner のリンクが続けて届いたら後のものが勝つ — 単体 + 手動
14. 状態が `ok` 以外は §3 の文言を出し、フォームを開かない (行を読まない) — 単体
15. `ok` で要約が出て、管理者のチームがあるときだけ「チームに取り込む」が出る。自分の練習は常に出る — 単体
16. チーム (既存練習): `TeamPracticeLogBulkForm` が開き、`TimesheetScanModal` が results 段階で出て、選手がメンバーに自動で割り当たっている。「もう一度読み取る」は出ない。`scan-timesheet` の呼び出しは 0 回 — 単体 (`TimesheetScanModal.test.tsx` の拡張)
17. チーム (新規): `PracticeTabForm` (`origin: "teamAdmin"`) で場所・タイトルなどを入れて保存すると、`TeamPracticeLogBulkForm` に `replace` で進み、`scannerHandoffId` が引き継がれる。保存後の戻り先は取り込み画面 — 単体 + 手動
18. チーム: 反映は `handleScanApply` を通る。Free で 1 人 1 メニュー 18 件超は落ちて `practiceTimeLimit` が出る。何も入力していない新規は確認なしで置き換え、既存ログがあれば上書き / 追加の確認が出る — 単体
19. `SHOW_TIMESHEET_SCAN_ENTRY` は false のままで、通常の開き方では読み取りの入口が出ない — 既存テスト + diff
20. チーム: 保存成功 → consume が呼ばれる。consume 失敗は 1 回再試行。それでも失敗なら端末マーカーが残り、同じリンクを開き直すとフォームを開かずに consume だけ行い §3 の文言 — 単体 (AsyncStorage モック) + 手動
21. 個人: 自分の名前に近い行が初期選択され、近い行が無ければ未選択 — 単体
22. 個人: 種目 (`toStyleCode`)・距離・本数・セット・サークル・メモ・タイムが入る。`swimCategory` は `Swim`。ログ ID = handoffId。新規練習では練習タブ (場所・タイトル・メモ・画像) が先に出て、保存できる — 単体 + 手動
23. 個人: Free で 19 件以上は 18 件に切られ `practiceTimeLimit` で知らせる。Premium は切られない — 単体 (純関数の境界 18 / 19)
24. 個人: 保存後に `consume(handoffId, practiceId, handoffId)`。保存済みで consume だけ失敗した後に同じリンクを開くと、`practice_logs` に `id = handoffId` の自分の行があるのでフォームを開かず consume のみ。練習ログは 1 件のまま — 単体 + 手動
25. 取り込みで AI の読み取りは呼ばれず、読み取りの回数 (`app_daily_usage`) が増えない — 単体 (invoke のモック) + 手動
26. 使用済み・期限切れ・別アカウントのデータを開くと、エラーが出て練習ログは作られない — 14 と同じテスト + 手動

### 本体 web
27. 未ログインで `/ja/scanner-import/{id}` を開くと `/ja/login?redirect_to=/ja/scanner-import/{id}` に飛び、ログイン後に戻る。保護ルートに載っている — 単体 (`middlewareAuthCheck` / `protectedRouteRedirectTo` / `unknownRouteNotFound` に追加)
28. 状態が `ok` 以外は §3 の文言。管理者のチームが無ければ案内 — 単体
29. チームと練習を選ぶ (または `PracticeBasicForm` で新規作成する) と logs ページが `?scannerHandoff=` 付きで開き、`OcrScanModal` が results 段階で出る。AI は呼ばれない。「もう一度読み取る」は出ない — 単体 + 手動
30. web: 保存成功 → consume。失敗時は localStorage マーカー。同じ URL を開き直すと consume だけ行う — 単体
31. 保護者アカウントは既存の `GuardianAppOnlyNotice` が出る — 既存テスト

### scanner
32. 組み立て: `times` を rep×set に揃える、名前 trim・100 文字、style 検証、1.2 と同じ境界で拒否。結果画面で直した名前・タイム・選手の削除が payload に反映される — jest (mobile) / vitest (web)
33. 結果画面に「SwimHub に送る」が出る (選手 0 人では出ない)。scanner はログイン必須で、ログインが切れて再ログインしても結果画面が残る (mobile は `step` 復元、web は `sessionStorage` 復元) — jest / vitest + 手動
34. ログイン済み: `insert` (`id` は UUID) → 本体を開く。主キー重複は成功扱い。権限・通信エラーは §3。送信中の二重タップは 1 回だけ — jest / vitest
35. 本体が無いとき iOS は App Store (`id6756808731`)、Android は案内文 — jest
36. Web: クリック直後に同期で新しいタブを開き、insert 成功で `https://swim-hub.app/{locale}/scanner-import/{id}` に遷移、失敗でタブを閉じる — vitest (`window.open` モック)
37. scanner のコードは `practices` / `practice_logs` / `practice_times` に書き込まない — grep (レビュー)
38. scanner の `app.json` / `app.config.js` の infoPlist・plugins とネイティブ依存が変わっていない — diff

### 共通
39. 既存の `TimesheetScanModal` / `OcrScanModal` の通常フロー、`TeamPracticeLogBulkForm`、`PracticeTabForm`、`replace_practice_logs`、`swimhub://auth/callback` に回帰が無い — 既存テストが全部通る
40. 追加した文言が本体の 5 ロケールに揃う (`packages/shared/__tests__/messages-coverage.test.ts`)。scanner は 5 ロケールが型で揃う。製品名は「SwimHub Scanner」
41. 本体 mobile のネイティブ設定 (`app.json` の plugins・infoPlist) とネイティブ依存が変わっていない — diff
42. 型チェック・lint・テストが両リポジトリで通る (他セッションのファイルが原因の失敗は退避・巻き戻しをせず報告する)

### 追加の成功条件 (PdM 評価・PM 裁定の反映)
43. 本体 Web: メール・Google・Apple のログインとオンボーディング完了後に、`redirect_to` の取り込み画面へ戻る。`redirect_to` が無いときは従来どおり `/dashboard` / `/onboarding` — 単体 (`AuthProvider` の redirectTo 組み立て、`onboarding/page` の分岐) + 手動
44. `redirect_to` の検証: `//evil.com`・`/\evil.com`・`/%2F%2Fevil.com`・`..` を含むもの・絶対 URL は使われず既定の `/dashboard` になる (同一オリジンの相対パスだけ) — 単体 (`utils/redirect.ts` のケース追加)
45. 既存のログイン・サインアウト・オンボーディングの経路に回帰が無い (`__tests__/auth/` の既存テストが全部通る) — 既存テスト
46. 本体 Web: `other_account` の画面に今のアカウント (メール) が出て、「ログアウトして別のアカウントでログイン」から同じ URL に戻れる — 単体 + 手動
47. 本体 Web: 管理者のチームが無いとき、専用の案内 (Web ではチームだけ、個人はアプリから) が出る — 単体
48. `initialResult` のモーダルに「もう一度読み取る」が出ない (`TimesheetScanModal`・`OcrScanModal` とも)。本体 mobile の一括入力画面の「SwimHub Scanner から読み込みました [解析結果を開く]」でモーダルを開き直せる — 単体
49. 取り込み時の切り捨て通知の見出しが `common.notice` (通常の開き方は `common.error` のまま) — 単体
50. 受け取り側の検証: `toStyleCode`・範囲 (距離 1〜4000、本数 1〜50、セット 1〜20)・`times` の長さが通らない解析結果は開かず「形式が不正」を出す。境界値のテストが DB・本体 shared・scanner の 3 か所に同じ値である — pgTAP + vitest
51. 日付の初期値が `created_at` の JST 日付で、日付をまたぐ時刻 (UTC 15:00 前後) でも JST で出る — 単体
52. scanner mobile: セッション切れで `get-started` に戻され、再ログインして `AuthGate` の `replace` で戻っても結果画面が残り、そのまま送信を続けられる。未ログインではゲストを選ぶボタンが無い — jest + 手動
53. scanner: 編集・作り直しが無い間の再送は同じ `handoffId` (23505 は成功扱い)、編集すると新しい ID — jest / vitest
54. scanner: 送り元アカウントが送信ボタンの近くに出る。非 Premium で `repCount × setCount > 18` のとき補足が出て、Premium では出ない。組み立てでタイムが小数第 2 位に丸まり、`times` が `repCount × setCount` に揃う — jest / vitest
55. scanner Web: ログイン前に退避 → `redirect_to` で結果画面に戻り「送信を続ける」が出る。クリック時に空タブが同期で開き、insert 後に遷移、失敗時はそのタブに案内と「SwimHub で開く」リンク — vitest + 手動
56. 手動確認 (PdM 中-8): iOS シミュレータで、scanner と本体に同じアカウントでログインして「送る → チームに取り込む → 保存」「送る → 自分の練習に取り込む → 保存」を通す。scanner と本体で別アカウントにログインしていると `other_account` の文言と今のアカウントが出る。本番の Apple / Google ログインで scanner と本体が同じユーザーになるかはリリース前にテストアカウントで確かめる (自動化できないので報告に結果を書く)

## 5. 対象外

- 本体の中の読み取り機能の入口を開くこと、読み取り後の画面の作り直し、「Scanner で読み取る」への寄せ (timer の #53 のような往復。必要なら別 issue)
- Web での個人の練習への取り込み
- チーム練習への「自分のログ追加」としての取り込み (個人の取り込み先は `team_id IS NULL` の自分の練習だけ)
- scanner からの練習ログ・タイムの書き込み、本体での scanner の読み取り回数の変更
- 古いバージョンのアプリにリンクが届いたときの表示
- 練習の種目カテゴリ (Pull / Kick) の自動判定 (既定は Swim。フォームで変える)
- 「SwimHub アカウントでワンタップログイン」、Universal Links / App Links
- 日付を scanner から送ること (受け渡しデータは日付を持たない)
- 本体 Web の AI 読み取りの入口は今回変えない (`OcrScanModal` に `initialResult` を足すだけで、通常の開き方は従来どおり)
- 本体アプリの「届いている解析結果」一覧
- scanner の既存の表記の揺れの整理 (PdM 評価の低-1〜5)
- scanner 側でのメニュー (距離・本数・セット・サークル・メモ) の編集 (本体のフォームで直す)

## 6. リリース順

1. swim-hub: migration 本番適用 (**ユーザー承認の後**。適用前に `migration list --linked` で他の migration と順序・重複を確認)、cron 登録の確認、web デプロイ。Edge Function・vault secret は無い
2. swim-hub mobile (JS だけなので OTA で配れる。ネイティブ設定の変更なし)
3. scanner mobile / web (scanner mobile も JS だけ。ネイティブ設定の変更なし)

scanner が先に出ると、本体が無い・古い利用者は「アプリを開けない / 開いても画面が無い」になる。本体 mobile → scanner の順を守る。timer 連携と同時期になる場合は、1.7 の受信基盤を先に入れる。

## 7. 決着した論点

| 論点 | 決定 |
|---|---|
| 受信モジュールの共用 (1.7) | timer 側のセッション (sealion) と合意済み (2026-12-06)。**共通の 6 ファイルのテストは本ブランチで先にコミットし (8d93d369)、実装は timer 側が先に書く**。本ブランチはその実装を写して `HANDOFF_ROUTES` の `"scanner-result"` の 1 行と自分の画面だけを足す (§7.2)。共通部分の変更が要るときは相互に連絡する |
| consume | RPC (`consume_scanner_handoff`)。timer の API Route とは揃えない (0.2) |
| 日付 | `created_at` の JST 日付を初期値にし、選び直せる |
| 個人の取り込み先 | 自分の個人練習 (`team_id IS NULL`) だけ |
| scanner Web のログインへの `redirect_to` 新設 | 行う (同一オリジンの相対パスだけ) |
| 本体 Web ログインの `redirect_to` (W10) | `redirect_to` があるときだけ引き継ぎ、無いときの挙動は変えない (43〜45) |
| チームの端末マーカー | 端末を変えた場合の二重取り込みは許容 (既存の上書き / 追加の確認で利用者が選ぶ) |
| 週次レポート | 除外リストに入れる |
| プライバシーポリシー | **ユーザー判断: 今回は追記しない** |
| migration の時刻・pgTAP の番号 | `20261208...` で作り、他の追加と衝突したら付け替える |
| UI (付録 A) | **ユーザー判断: 3 か所とも案 1** (A-1 結果表の下の独立した主ボタン、A-2 要約 + 日付 + 選択カードの 1 画面、A-3 上部の細いバナー) |


### 7.1 scanner 側 QA (Phase A) の指摘への PM 裁定

| # | 指摘 | 決定 |
|---|---|---|
| 1 | `times` が rep×set より長い・`description` が 501 文字以上だと、scanner では直せず永久に送れない | **組み立て (S1) で切り詰めて送る**。`times` は rep×set を超える分を捨てる (本体の格子にも出ない分)。捨てた中に null でない値があったときだけ、送る前に「表の本数を超えるタイムは送られません」を出す (送信は続ける)。`description` は 500 文字 (コードポイント) に切る。範囲外のメニュー (距離・本数・セット) や不正な種目は従来どおり送らない |
| 2 | 組み立てで弾いたときの文言が無い | `scannerHandoff.invalidPayload`「この解析結果は SwimHub に送れる形になっていません」を足す |
| 3 | SQLSTATE の扱い | 42501 (RLS・保護者トリガ) は「このアカウントでは送れません」、それ以外 (23514・件数上限・JWT 期限切れ・通信) は「送信できませんでした」。QA のテストどおり |
| 4 | web の失敗時のタブの扱いが SW3 / 36 / 55 で食い違う | **insert が失敗したら開いたタブを閉じ、元の画面にエラーを出す (リンクは出さない)**。insert 成功後にタブが無い (ポップアップがブロックされた) ときだけ「SwimHub で開く」リンクを出す。SW3・36・55 はこの意味に読み替える |
| 5 | sessionStorage の退避の後始末 | 復元するときに読んだらすぐ消す (1 回限り)。復元したデータは `buildScannerHandoffPayload` で検証し、通らなければ捨てる |
| 6 | ログイン切れのときの再ログインの行き先 (2026-12 にゲスト廃止。旧: ゲストのシートの「新規登録」) | mobile は `get-started` に戻り、再ログイン後に結果画面が復元される。web は `/{locale}/login?redirect_to=/{locale}` のログイン画面へ (新規登録もそこから)。web のメール新規登録で確認メールのリンクが別タブで開き、結果に戻れないのは既知の制限として対象外 |
| 7 | 100 文字の数え方・丸めと範囲検査の順 | QA の決めたとおり (コードポイントで数える、丸めた後に検査)。DB の `char_length` もコードポイントなので一致する |
| 8 | subscription が null のとき | 非 Premium として扱う |
| R1 | (scanner レビュー) 値を変えずに編集を終えただけで `handoffId` が作り直される | 値が変わらない更新では ID を作り直さない (mobile の store・web の `onDataChange` とも)。§4 53 の「編集」は値が変わったときだけを指す |
| R2 | (scanner レビュー) `menu.circle` が無い・範囲外 (0 以下・3600 超) だと永久に送れない | 組み立てで **null にして送る** (サークルは本体のフォームで直せる)。DB の CHECK は null を受け入れる |
| R3 | (scanner レビュー) `menu.description` が文字列でないと永久に送れない | 組み立てで `""` にして送る |
| — | `redirect_to` の検証を共有パッケージ (`@ryuuhei0729/swimhub-oauth/web`) から import すると build で落ちるおそれ | 共有パッケージは今回変えない。scanner web の中にクライアント用の小さな検証関数を書き、QA のテストで同じ悪意あるケースを固定する |


### 7.2 swim-hub 側 QA (Phase A) の指摘への PM 裁定

| # | 指摘 | 決定 |
|---|---|---|
| 1 | style が不正なときの扱いが §1.1 と §1.2 で食い違う | 開かずに「形式が不正」(§1.1 を直した) |
| 2 | `expires_at = now()` ちょうどの扱い | **有効 = `expires_at > now()`**。状態 RPC は `expires_at <= now()` で `expired`、cron は `expires_at <= now()` を消す。SELECT ポリシーと consume の claim は `> now()` |
| 3 | 件数上限で拒否したときのエラー | `RAISE EXCEPTION ... USING ERRCODE = 'P0001'`。scanner は「送信できませんでした」(42501 以外は全部これ。§7.1-3) |
| 4 | Web でオンボーディング未完了の人の `redirect_to` が `(authenticated)/layout.tsx:59-60` で失われる | **W10 に入れる**。scanner だけを使ってきた人は本体のオンボーディングが未完了なので、これは主経路になる。layout がオンボーディングへ送るとき、元のパス (同一オリジンの相対パスとして検証したもの) を `redirect_to` に載せる。メールの新規登録の確認メールのコールバック (`getDefaultRedirectForOtpType('signup')`) は今回変えない (既知の制限として対象外) |
| 5 | AuthProvider がどこから `redirect_to` を受け取るか | QA の決めたとおり `window.location.search` から読み、検証を通したものだけを引き継ぐ |
| 6 | Contract に無い名前 | QA の決めたとおり (QA 報告の ★ の一覧。`limitHandoffTimes`・`pickOwnSwimmer`・`scannerHandoffDefaultDate`・`ScannerImportClient` の props・`PracticeLogDataLoader` の `scannerHandoffId`・`PracticeLogClient` の `scannerHandoff`・`OnboardingWizard` の `redirectTo` など) |
| 7 | navigationRef の準備が後から整ったときに保留中のリンクを開く仕組み | Dispatcher は `NavigationContainer` の `onReady` と state の変化で判定し直す。自動テストは保留だけを見るので、整った後に開くことは手動で確認する |
| 8 | HANDOFF_ROUTES に無い kind のリンク | 開かずに捨てる |
| 9 | 状態が `consumed` でもチームのマーカーが残る | 取り込み画面で状態が `consumed` / `expired` / `not_found` のときは、その handoffId のマーカーを消す |
| 10 | Web で consume に 2 回とも失敗したときの文言の出し方 | 練習一覧へ移る前に `window.alert` で出す (テストはどちらでも通る形のまま) |
| 11 | mobile のテストは jest ではなく vitest | そのとおり (依頼文の誤り) |
| B1 | (Phase B M-1) 解析結果を反映せずに保存しても consume される (web の `PracticeLogClient`・mobile の `TeamPracticeLogBulkFormScreen` とも) | **受け渡しの解析結果を反映 (`handleOcrApply` / `handleScanApply`) した後に保存したときだけ**、マーカーを書いて consume する。反映せずに保存したときは consume もマーカーも行わない (同じリンクから取り込み直せる) |
| B2 | (Phase B L-4) `scannerHandoffDefaultDate` が `toISOString().slice(0, 10)` を使う (`.claude/rules/typescript.md` で禁止) | 規約どおりの書き方に直す (結果は変えない) |
| F1 | (最終レビュー) 取り込み完了後の `navigate("MainTabs", …)` が MainTabs をもう 1 つ積む | `popTo("MainTabs", { screen: "Records" })` で底の MainTabs に戻る (`TeamSettingsScreen` と同じ) |
| F2 | (最終レビュー) 取り込み画面 (handoff A) を開いている最中に別のリンク B が届くと、表示は A のまま B を取り込む | `ScannerHandoff` の画面を handoffId ごとに別の画面にする (`getId`)。§4-13 の「後のものが勝つ」 |
| F3 | (最終レビュー) `ScannerHandoffScreen` の `shiftDate` が `toISOString().slice(0, 10)` を使う | B2 と同じく規約どおりの書き方に直す (結果は変えない) |
| — | worktree で `packages/oauth` の `dist` が無く、oauth を import するテスト・tsc が落ちる | 環境の問題。Developer は着手前に `packages/oauth` をビルドしてから型チェック・テストを回す (`pnpm -C packages/oauth build` など、package.json の scripts で確かめる) |

共通の受信基盤のテスト 5 本はコミット `8d93d369` で先に入れ、timer 側のセッション (sealion) に渡した。**共通の 6 ファイルの実装は timer 側が先に書く** (§7 の表の「受信モジュールの共用」を、この順に読み替える)。こちらの app-developer A は、timer 側の実装のコミットを写して `"scanner-result"` の 1 行を足す。timer 側の実装が届く前に A2 以降に着手してよい。

## 付録: 調査メモ (根拠)

- 本体 mobile の読み取り: `TimesheetScanModal.tsx` は `upload → analyzing → results` (`:44`)、`reset()` が `visible=false` で `upload` に戻す (`:87-103`)、results の「もう一度読み取る」 (`:493-505`)。`TeamPracticeLogBulkFormScreen.tsx`: 入口の旗 `:60`、`maxTimesPerMember` `:174`、読み込み `:333-400`、`handleScanApply` `:538-604`、`handleSubmit` と `replace_practice_logs` `:751-846`、モーダル `:1410-1415`
- 個人の保存画面: `PracticeLogFormScreen.tsx` は `PracticeTabForm` への `navigation.replace` だけのシム (`:20-30`)。実体は `PracticeTabFormScreen.tsx` (2522 行)。新規作成は route params の `date` で、練習 ID・ログ ID はクライアントで先に決めて `createOrUpdateById` (`:250-254,850-857,1014-1037`)。保存後は `goBack` (`:578-583`) で、作った練習の ID を呼び出し元に返さない
- 画面のパラメータ: `navigation/types.ts` の `PracticeTabForm` `:109-120`、`PracticeLogForm` `:121-126`、`TeamPracticeLogBulkForm` `:190-193`。チーム管理者の練習作成は `TeamPracticeList.tsx:216-224` が `PracticeForm` (→ `PracticeTabForm`) を `origin: "teamAdmin"` で開く
- ディープリンク: 今は `AuthProvider.tsx:854-856` の `handleDeepLink` が `isEmailAuthCallback` だけを扱う。`App.tsx:170` の `NavigationContainer` に `ref` も `linking` も無い。保護者は `App.tsx:155,160` で `GuardianStack`、オンボーディング未完了は `OnboardingStack`
- 個人の Free 上限: DB は `enforce_free_practice_times_limit` (18 件/ログ、`20261202000001_security_fixes_membership_practice_logs.sql:1200-`)。画面は `PracticeTimeFormScreen.tsx:78-81` (`getPracticeTimeAllowance`)。`PracticeTabFormScreen` には上限の処理が無い
- web: 練習ログ代理入力 `PracticeLogClient.tsx` (`maxTimesPerMember` `:163`、`replace_practice_logs` `:571`、`handleOcrApply` `:857-899`、`OcrScanModal` `:1515-1521`、戻り `:837`)。logs ページは Server Component で `searchParams` を使っていない (`logs/page.tsx`)。未ログインの扱いは `lib/supabase-auth/middleware.ts:178-190,236-241` と `utils/redirect.ts`
- 型: 本体 `isTimesheetScanResult` (`timesheetScan.ts:24-43`) は範囲・`style`・`times` の要素を見ない。scanner の `validateScanResult` (`scan-result.ts:15-35`) と `scan-timesheet` (`index.ts:355-360`、`menu` だけ検証し `swimmers[].times` の長さは見ない) の上限が実際の境界
- scanner mobile: 編集は `stores/scanResultStore.ts` (zustand。`menu` は編集不可、選手の名前・種目・タイム・追加・削除)。ログイン状態は `contexts/AuthProvider.tsx` の `isAuthenticated`。Supabase クライアントは `lib/supabase.ts` (null があり得る)。i18n は `packages/i18n/src/locales/*.ts`
- scanner web: 結果は `ScannerFlow` の `useState` (`:35`)、ログインは `/${locale}/login` で戻りは `/${locale}`、Supabase は `getSupabaseBrowserClient()`
- 先例の SQL: テーブル・列単位 GRANT `20261128000000_add_record_feedbacks.sql`、保護者トリガ `20261129000000_add_guardian_role.sql:112-143`、SQL だけの cron `20260320000001_cleanup_webhook_events.sql`、週次レポートの置換 `20261202000012_weekly_report_classify_focus_points_feedbacks.sql`

## 付録 A: UI のモック (`.claude/rules/ui.md`。見た目を足す 3 か所。**ユーザーが 3 か所とも案 1 を選んだ**)

### A-1 scanner の「SwimHub に送る」ボタン

置き場所の推奨: **結果表のすぐ下・書き出しの上に独立した主ボタン** (モバイル `index.tsx:495-496` の間、Web `ScannerFlow.tsx:317-319` の間)。

案 1 (推奨): 独立した主ボタン + 補足 + 送り元アカウント
```
 +-----------------------------------+
 |  結果表 (No / 名前 / 種目 / タイム)   |
 +-----------------------------------+
 +-----------------------------------+
 | [  SwimHub に送る  ->  ]           |  主ボタン (アクセント色)
 | チームか自分の練習を選んで保存します  |  補足 (小さく)
 | 送信先: taro@example.com           |
 | ! 無料プランは 1 メニュー 18 件まで   |  条件つき
 +-----------------------------------+
   書き出し:  [画像] [CSV] [Excel]
```
案 2: 書き出しの行に 1 つ並べる (控えめ。今のトーンに近いが主導線として弱い)
```
   書き出し:  [画像] [CSV] [Excel] [SwimHub に送る]
```
案 3: 結果表の上部ヘッダーの右に小さなリンク (控えめ。目に入りにくい)
```
 解析結果                    [SwimHub に送る >]
 +-----------------------------------+
 |  結果表                             |
```
ログインが切れた web では: ボタンは同じ位置に出し、押すと下のシート (mobile はログイン必須で get-started に戻るので出ない)。
```
 +-----------------------------------+
 | SwimHub に送るにはログインが必要です   |
 | [ ログイン ]   [ 新規登録 ]  [閉じる] |
 +-----------------------------------+
```

### A-2 本体の取り込み先を選ぶ画面 (mobile / Web 共通の構成)

案 1 (推奨): 1 画面に要約 + 日付 + 2 つの選択カード
```
 SwimHub Scanner の解析結果
 +-----------------------------------+
 | 100m x 4本 x 2セット  サークル 1:30  |
 | 選手 6 人                          |
 +-----------------------------------+
 日付:  < 2026-12-06 >    (JST)
 +-----------------------------------+
 | チームに取り込む                    >|
 |  管理者になっているチームから選ぶ     |
 +-----------------------------------+
 | 自分の練習に取り込む                >|  (Web では出さない)
 |  表から自分の行を選ぶ                |
 +-----------------------------------+
 次に: その日の練習を選ぶ / 新しく作る
```
案 2: 段階式 (取り込み先 -> チーム -> 練習) を 1 ステップずつ。画面は軽いが戻りが多い
```
 [1 取り込み先]  ->  [2 チーム]  ->  [3 練習]
```
案 3: 控えめ (リスト 1 本。今のチーム画面のトーンに寄せる)
```
 取り込み先
  ・ A 高校水泳部 (管理者)         >
  ・ B クラブ (管理者)             >
  ・ 自分の練習                   >
```
`other_account` の画面: 「SwimHub Scanner で別のアカウントにログインして解析された結果です / 現在のアカウント: {メール} / [ログアウトして別のアカウントでログイン] (Web)」。

### A-3 一括入力画面のバナー

案 1 (推奨): 画面上部の細いバナー + 右にテキストボタン
```
 +-----------------------------------+
 | SwimHub Scanner から読み込みました   |
 |                    [解析結果を開く] |
 +-----------------------------------+
```
案 2: 場所の行の下に 1 行の小さなチップ
```
 場所: ○○プール
 [Scanner の解析結果を開く]
```
案 3: 既存の「AI で画像から読み取る」ボタンと同じ位置・同じ形のボタン (入口の旗は false のまま、取り込み中だけ別の文言で出す)

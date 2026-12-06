# SwimHub Timer からの受け渡し (timer_handoffs) 運用手順

仕様: `docs/specs/timer-handoff.md`。SwimHub Timer が計測結果を `timer_handoffs` に入れ、本体が記録として保存する。
期限 (作成から 24 時間) を過ぎた行は、毎時 17 分に pg_cron → Edge Function `cleanup-timer-handoffs` が消す
(使用済みの行も消す。R2 の一時動画・サムネイルを先に消し、消せた行だけ DB から消す。1 回あたり最大 200 行)。

本番への設定・デプロイは、マージ後に PM がユーザーの承認を得て行う。

## 1. secret

`TIMER_HANDOFF_CLEANUP_CRON_SECRET` は、Edge Function の secret と vault の両方に同じ値を置く。値は migration やリポジトリに書かない。

```bash
# 値は十分に長いランダム文字列にする
supabase secrets set TIMER_HANDOFF_CLEANUP_CRON_SECRET=<値> --project-ref <ref>
```

Edge Function は次の環境変数も読む。`SUPABASE_URL` / `SUPABASE_SERVICE_ROLE_KEY` は Supabase が与える。R2 の 4 つは、無い場合 Function は 500 (`Server misconfigured`) を返して何も消さない。
設定済みか確かめ、無いものを設定する:

```bash
supabase secrets list --project-ref <ref>        # R2_ACCOUNT_ID / R2_ACCESS_KEY_ID / R2_SECRET_ACCESS_KEY / R2_VIDEO_BUCKET_NAME
```

`R2_VIDEO_BUCKET_NAME` は動画を入れているバケット名 (本体の web が使うバケットと同じもの)。この Function は既定値を持たない。

vault (SQL Editor で実行)。同じ名前の secret が既にあると `create_secret` は名前の重複で失敗するので、先に有無を確かめる
(`project_url` は weekly-report と共用):

```sql
select name from vault.secrets where name in ('project_url', 'timer_handoff_cleanup_cron_secret');
```

無いものは作る:

```sql
select vault.create_secret('https://<ref>.supabase.co', 'project_url');
select vault.create_secret('<TIMER_HANDOFF_CLEANUP_CRON_SECRET と同じ値>', 'timer_handoff_cleanup_cron_secret');
```

既にあって値を変えるときは `update_secret` を使う:

```sql
select vault.update_secret((select id from vault.secrets where name = 'timer_handoff_cleanup_cron_secret'), '<新しい値>');
```

`project_url` か `timer_handoff_cleanup_cron_secret` が vault に無い環境では、`invoke_timer_handoff_cleanup()` は NOTICE を出して何もしない
(ローカルの pgTAP `37_timer_handoffs.test.sql` はこの動作を確かめている)。

## 2. デプロイ

3アプリは Supabase プロジェクトを共有しているので、swim-hub からデプロイする。順序は、migration → Edge Function → web (consume API / upload-url) → 各アプリの OTA。

`db push` は、本番に未適用の migration をすべて適用する。**適用の前に** 一覧を見て、この3本以外に未適用のものが無いかを確かめる
(別の変更の migration が一緒に出ないように)。この3本以外にも未適用があったら、`db push` せずに止めて PM に相談する。

```bash
cd swim-hub
supabase link --project-ref <ref>
supabase migration list --linked   # Remote が空の行 = 未適用。20261206000000 / 20261206000001 / 20261206000002 だけであること
supabase db push
supabase functions deploy cleanup-timer-handoffs --project-ref <ref>
```

- migration 適用時に NOTICE が出ていないか確かめる (`pg_net の有効化に失敗しました` / `pg_cron が無効なため cleanup-timer-handoffs を登録しませんでした`)。
- `20261206000002` は週次利用レポート (`generate_weekly_usage_report`) の除外リストに `timer_handoffs` を足す。適用前に関数の形が想定と違うと migration は例外で止まる。
- cron の登録の確認: `select jobname, schedule from cron.job where jobname = 'cleanup-timer-handoffs';` (`17 * * * *`)。
- RLS・権限の確認: `select relrowsecurity from pg_class where oid = 'public.timer_handoffs'::regclass;` が `true`。
- デプロイ後に、ゲートウェイで JWT の検証が無効になっているかを確かめる。認証なしで POST して、Edge Function 自身の 401 (`{"error":"Unauthorized"}`) が返れば無効になっている。
  ゲートウェイの JWT エラーが返る場合は、`config.toml` の `[functions.cleanup-timer-handoffs] verify_jwt = false` が反映されていない (cron からの呼び出しも 401 になる)。

## 3. 手動実行・確認

Edge Function は POST のみ。認証は `Authorization: Bearer <TIMER_HANDOFF_CLEANUP_CRON_SECRET>`。

```bash
curl -X POST https://<ref>.supabase.co/functions/v1/cleanup-timer-handoffs \
  -H "Authorization: Bearer <secret>" -H "Content-Type: application/json" -d '{}'
```

応答は `{ "deleted": <消した行数>, "skipped": <R2 の削除に失敗して残した行数> }`。

| 応答 | 意味 |
|---|---|
| 200 | 期限切れの行を処理した。`skipped` が 0 でなければ、R2 の削除に失敗した行があり、次回また消しにいく |
| 401 | secret が違う |
| 405 | POST 以外 |
| 500 | secret・`SUPABASE_*`・`R2_*` の未設定、または DB の失敗 (ログを見る) |

期限切れで残っている行の確認:

```sql
select count(*) from public.timer_handoffs where expires_at <= now();
```

## 4. 仕様上の注意

- パスの検証は、行の `user_id` と `id` から組み立てた `videos/{user_id}/timer-handoff/{id}.mp4` / `thumbnails/{user_id}/timer-handoff/{id}.jpg` との完全一致。一致しないパスは R2 に送らず、DB の行は消す。
- 1 回に消すのは最大 200 行。期限切れが 200 行を超えて溜まっても、毎時の実行で順に減る。R2 の削除に失敗し続ける行が 200 行を超えると、他の行の処理を妨げる (その場合は `skipped` が増え続けるので §3 で気づける)。
- アップロード後に `timer_handoffs` への insert が失敗した R2 の孤児は、この Function では消えない (仕様の対象外。退会時の `videos/{uid}/` 一括削除で消える)。

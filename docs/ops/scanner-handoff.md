# SwimHub Scanner 連携 (解析結果の受け渡し) 運用手順

仕様: `docs/specs/scanner-handoff.md`。SwimHub Scanner が解析結果を `scanner_handoffs` に書き、SwimHub 本体が読んで練習ログに保存する。
Edge Function・vault の secret・R2 のファイルは無い (DB の migration だけ)。

本番への適用は、ユーザーの承認の後に PM が行う。

## 1. 適用する migration

| ファイル | 内容 |
|---|---|
| `20261208000000_add_scanner_handoffs.sql` | テーブル、形の検証関数と CHECK、index、RLS、列単位 GRANT、保護者トリガ、件数上限トリガ |
| `20261208000001_scanner_handoff_rpcs.sql` | `get_scanner_handoff_status`、`consume_scanner_handoff` |
| `20261208000002_register_scanner_handoff_cleanup_cron.sql` | 定期削除 `cleanup-scanner-handoffs` (毎時 17 分) |
| `20261208000003_weekly_report_exclude_scanner_handoffs.sql` | 週次レポートの除外リストに `scanner_handoffs` を足す |

timer 連携の migration (`timer_handoffs`) と時刻が重なったときは、時刻を付け替える。`20261208000003` は除外リストの目印の文字列を残したまま足すので、timer 側の同じ置換とどちらが先でも壊れない。

## 2. 適用前の確認

```bash
# ローカルと本番の migration の差・順序・重複を確かめる (本番は linked プロジェクト)
supabase migration list --linked
```

- 上の 4 本より新しい日時の migration が本番に入っていないこと (順序が前後すると `supabase db push` が拒否する)
- 他のブランチの migration と同じ日時が無いこと
- 適用の前にバックアップ (または Point-in-Time Recovery が有効なこと) を確かめる

## 3. 適用後の確認

pg_cron に登録されたこと (SQL Editor):

```sql
select jobname, schedule, command from cron.job where jobname = 'cleanup-scanner-handoffs';
-- schedule = '17 * * * *'、command は DELETE FROM public.scanner_handoffs WHERE expires_at <= now()
```

pg_cron が無効な環境では migration は NOTICE を出して完走し、ジョブは登録されない (期限切れの行が残り続けるので、本番では拡張が有効なことを確かめる)。

テーブルと権限:

```sql
-- INSERT できる列は id / menu / swimmers だけ
select grantee, privilege_type, column_name from information_schema.column_privileges
where table_schema = 'public' and table_name = 'scanner_handoffs' and grantee in ('anon', 'authenticated');

-- 保護者トリガと件数上限トリガ
select tgname from pg_trigger where tgrelid = 'public.scanner_handoffs'::regclass and not tgisinternal;
-- guardian_read_only_guard / scanner_handoffs_enforce_limit
```

週次レポート (毎週土曜の送信より前に):

```sql
select pg_get_functiondef('public.generate_weekly_usage_report(date)'::regprocedure) like '%''scanner_handoffs''%';
-- true
```

## 4. 運用

- 受け渡しの有効期限は作成から 24 時間 (`expires_at`)。期限切れ・使用済みの行は読めない (RLS)。期限後は cron が消す
- 1 ユーザーの未期限切れは 50 件まで。超えると INSERT が `P0001` で拒否される (scanner は「送信できませんでした」)
- 使用済みにするのは本体の RPC `consume_scanner_handoff` だけ。テーブルの UPDATE / DELETE は authenticated に与えていない
- リリース順: 本体 (migration → web → mobile の OTA) の後に scanner。scanner が先に出ると、本体が無い・古い利用者はリンクを開けない

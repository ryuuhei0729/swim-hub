# supabase

DB のスキーマ (migrations)・pgTAP のテスト (tests)・Edge Functions (functions)・運用スクリプト (scripts)。

## migration の番号の付け方

migration はファイル名の先頭 14 桁の番号順に当たります。`supabase db push` は、**適用済みの最大の番号より前に、未適用の migration がある**と止まります (本番に当てられない)。

main には未来の日付の番号 (`20261201000000`〜`20261202000000`) が既にあります。そのため、`supabase migration new` が付ける「今の日時」の番号は、その日付を過ぎるまで既存の migration より前に並んでしまいます。

当面は次のとおりにしてください。

1. `supabase migration new <名前>` で作る (または手でファイルを作る)。
2. 番号を `supabase/migrations` にある最大の番号より後に付け直す。最大の番号 + 1 でよい。
   ```bash
   ls supabase/migrations | tail -1   # 例: 20261202000000_reconcile_prod_drift.sql
   git mv supabase/migrations/20261129120000_add_x.sql supabase/migrations/20261202000001_add_x.sql
   ```
3. 同じ時期に別の PR でも migration を足している場合は、後からマージする側が main の最大より後に付け直す。

`supabase migration new` の番号が既存の最大より後になる日 (2026-12-03 以降) からは、付け直しは要りません。ただし、そのあとも「既存の最大より後」であることは同じように必要です。

PR の CI (`migration-order` ジョブ, `scripts/check-migration-order.mjs`) が次を確かめます。手元では `node scripts/check-migration-order.mjs origin/main` で同じことができます。

- PR で足した migration の番号が、main にある migration の最大の番号より後か (前なら、付け直す番号を表示して落ちる)
- ファイル名が `14桁の番号_英小文字と数字と_.sql` か、番号が重複していないか
- main にある migration を消したり名前を変えたりしていないか (適用済みの migration は変えずに、新しい migration で直す)

## 運用スクリプト

`supabase/scripts/` の SQL は、本番の DB に手で流すことがあるものです。スキーマを変えたとき (列やテーブルの移動) は、ここのスクリプトが古い列を参照していないかも確かめてください。

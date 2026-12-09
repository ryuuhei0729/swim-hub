#!/bin/bash
# MCP のレート制限 RPC (reserve_mcp_tool_call) を、別々の接続から同時に呼んでも 1分 30回を超えないことを実測する。
# 完了条件 A13「同時に呼ばれても上限を超えない」のうち、1つのトランザクションで走る pgTAP (41 番) では確かめられない部分。
#
# 行をコミットするので、共有のローカル Supabase (54322) では動かさない。隔離 DB でだけ使う:
#   bash supabase/tests/fixtures/isolated-db/setup_db.sh
#   PGPORT=54399 bash supabase/tests/fixtures/mcp_rate_limit_concurrency.sh
#
# 60 本の接続を同時に開き、それぞれが1回だけ呼ぶ。通った回数がちょうど 30 なら成功。
# 1分の境目をまたぐと正しく 31 回以上通るので、秒が 0〜40 の間に始める。終わったらテスト用のユーザーを消す。
set -u
export PGHOST="${PGHOST:-127.0.0.1}"
export PGPORT="${PGPORT:-54399}"
export PGUSER="${PGUSER:-postgres}"
export PGPASSWORD="${PGPASSWORD:-postgres}"
export PGDATABASE="${PGDATABASE:-postgres}"
if [ "$PGPORT" = "54322" ]; then
  echo "54322 は共有のローカル Supabase です。隔離 DB (setup_db.sh) で動かしてください"
  exit 2
fi

UID_="41419999-0000-4000-a000-000000000001"
N=60
LIMIT=30

cleanup() {
  psql -X -q -c "delete from public.mcp_rate_limits where user_id = '$UID_'; delete from auth.users where id = '$UID_';" >/dev/null 2>&1
}
cleanup
psql -X -q -v ON_ERROR_STOP=1 -c "insert into auth.users (id, email) values ('$UID_', 'qa-mcp-rl-conc@example.test');
  insert into public.users (id, name) values ('$UID_', 'qa-mcp-rl-conc') on conflict (id) do nothing;" || exit 1

while [ "$(date +%S | sed 's/^0//')" -gt 40 ]; do sleep 1; done

SQL="begin;
select set_config('request.jwt.claims', '{\"sub\":\"$UID_\",\"role\":\"authenticated\"}', true);
set local role authenticated;
select allowed from public.reserve_mcp_tool_call();
commit;"
export SQL
# psql -c に複数の文を渡すと最後の文 (commit) の結果しか出ないので、標準入力から流す
results="$(seq 1 "$N" | xargs -P "$N" -I{} bash -c 'printf "%s\n" "$SQL" | psql -X -q -tA -f - 2>&1 | grep -E "^(t|f)$|ERROR"')"
allowed="$(printf '%s\n' "$results" | grep -c '^t$')"
denied="$(printf '%s\n' "$results" | grep -c '^f$')"
errors="$(printf '%s\n' "$results" | grep -c 'ERROR')"
cleanup

echo "allowed=$allowed denied=$denied errors=$errors (connections=$N limit=$LIMIT)"
if [ $((allowed + denied + errors)) -ne "$N" ]; then
  echo "FAIL: 結果が $N 件そろっていない (何も走っていない可能性がある)"
  exit 1
fi
if [ "$allowed" -eq "$LIMIT" ] && [ "$denied" -eq $((N - LIMIT)) ] && [ "$errors" -eq 0 ]; then
  echo "ok: 同時に $N 回呼んでも、通ったのは上限の $LIMIT 回だけ"
  exit 0
fi
echo "FAIL: 通った回数が上限と一致しない、またはエラーがある"
exit 1

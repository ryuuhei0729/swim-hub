#!/bin/bash
# MCP の作成の RPC (mcp_create_practice_log・mcp_create_competition_result) に、同じ依頼 (同じ id の payload) が
# 同時に2本届いたとき、後の1本が主キーの重複 (23505) で例外にならず、保存済みの内容を already_saved: true で返すことを実測する。
# Contract 13.2 の1行目 (Phase B で、2本目が internal_error になった)。1つのトランザクションで走る pgTAP (43 番) では
# 別の接続の未コミットの行を作れないので、ここで確かめる。
#
# 競合は偶然に任せず、毎回同じ形で起こす:
#   接続 1: begin → RPC (行を INSERT して、コミットせずに持つ) → pg_sleep(2) → commit
#   接続 2: 0.5 秒後に RPC。「既にあるか」の確認では接続 1 の未コミットの行が見えず、INSERT が接続 1 のコミットを待ち、
#           その後に主キーが重複する。直っていれば already_saved: true と保存済みの内容を返す
#
# 行をコミットするので、共有のローカル Supabase (54322) では動かさない。隔離 DB でだけ使う:
#   bash supabase/tests/fixtures/isolated-db/setup_db.sh
#   PGPORT=54399 bash supabase/tests/fixtures/mcp_create_concurrency.sh
# 終わったらテスト用のユーザーと行を消す。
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

UID_="43439999-0000-4000-a000-000000000001"
COMP_EXISTING="43439999-1000-4000-a000-000000000001" # 本人の個人の大会 (長水路)
PRACTICE="43439999-3000-4000-a000-000000000001"
COMP_NEW="43439999-1000-4000-a000-000000000002"

cleanup() {
  psql -X -q -c "
    delete from public.split_times where record_id in (select id from public.records where user_id = '$UID_');
    delete from public.records where user_id = '$UID_';
    delete from public.practice_times where user_id = '$UID_';
    delete from public.practice_logs where user_id = '$UID_';
    delete from public.practices where user_id = '$UID_';
    delete from public.competitions where user_id = '$UID_';
    delete from auth.users where id = '$UID_';" >/dev/null 2>&1
}
cleanup
psql -X -q -v ON_ERROR_STOP=1 -c "
  insert into auth.users (id, email) values ('$UID_', 'qa-mcp-create-conc@example.test');
  insert into public.users (id, name) values ('$UID_', 'qa-mcp-create-conc') on conflict (id) do nothing;
  insert into public.competitions (id, user_id, created_by, team_id, title, date, pool_type)
    values ('$COMP_EXISTING', '$UID_', '$UID_', null, 'QA 同時の既存の大会', '2026-11-01', 1);" || exit 1

LOGIN="select set_config('request.jwt.claims', '{\"sub\":\"$UID_\",\"role\":\"authenticated\"}', true); set local role authenticated;"

PRACTICE_PAYLOAD="{\"practice\":{\"id\":\"$PRACTICE\",\"date\":\"2026-12-09\",\"title\":\"QA 同時の練習\",\"place\":null,\"note\":null},
 \"logs\":[{\"id\":\"43439999-4000-4000-a000-000000000001\",\"style\":\"Fr\",\"swim_category\":\"Swim\",\"distance\":50,\"rep_count\":2,\"set_count\":1,
  \"circle\":null,\"note\":null,\"times\":[{\"id\":\"43439999-6000-4000-a000-000000000001\",\"set_number\":1,\"rep_number\":1,\"time\":30.5},
  {\"id\":\"43439999-6000-4000-a000-000000000002\",\"set_number\":1,\"rep_number\":2,\"time\":30.8}]}]}"
NEW_COMP_PAYLOAD="{\"competition\":{\"mode\":\"new\",\"id\":\"$COMP_NEW\",\"title\":\"QA 同時の新しい大会\",\"date\":\"2026-12-06\",\"end_date\":null,\"place\":null,\"pool_type\":0},
 \"records\":[{\"id\":\"43439999-2000-4000-a000-000000000001\",\"style_id\":10,\"time\":62.34,\"reaction_time\":null,\"note\":null,
  \"splits\":[{\"id\":\"43439999-5000-4000-a000-000000000001\",\"distance\":50,\"split_time\":29.5}]}]}"
EXISTING_COMP_PAYLOAD="{\"competition\":{\"mode\":\"existing\",\"id\":\"$COMP_EXISTING\"},
 \"records\":[{\"id\":\"43439999-2000-4000-a000-000000000002\",\"style_id\":3,\"time\":58.0,\"reaction_time\":null,\"note\":null,\"splits\":[]}]}"

# $1 = 関数名, $2 = payload。接続 1 (持つ) と接続 2 (0.5 秒後) を同時に走らせ、接続 2 の結果 (1行の JSON か ERROR) を返す
race() {
  local fn=$1 payload=$2
  local first="begin; $LOGIN select public.$fn('$payload'::jsonb) is not null; select pg_sleep(2); commit;"
  local second="begin; $LOGIN select public.$fn('$payload'::jsonb); commit;"
  printf '%s\n' "$first" | psql -X -q -tA -f - >/dev/null 2>&1 &
  local holder=$!
  sleep 0.5
  local out
  # set_config も JSON の行を出すので、RPC の結果は already_saved を含む行で拾う
  out="$(printf '%s\n' "$second" | psql -X -q -tA -f - 2>&1 | grep -E 'already_saved|ERROR' | head -n 1)"
  wait "$holder"
  printf '%s\n' "$out"
}

fail=0
check() { # $1 = 名前, $2 = 接続 2 の結果, $3 = 件数の SQL, $4 = 期待する件数
  local name=$1 out=$2 count_sql=$3 want=$4
  local saved count
  saved="$(printf '%s' "$out" | grep -o '"already_saved": *[a-z]*' | grep -o '[a-z]*$')"
  count="$(psql -X -q -tA -c "$count_sql")"
  if [ "$saved" = "true" ] && [ "$count" = "$want" ] && ! printf '%s' "$out" | grep -q ERROR; then
    echo "ok   $name: 2本目は already_saved: true で、行は $count (二重にならない)"
  else
    echo "FAIL $name: 2本目の結果=$(printf '%s' "$out" | cut -c1-160) / already_saved=${saved:-なし} / 行=$count (期待 $want)"
    fail=1
  fi
}

out="$(race mcp_create_practice_log "$PRACTICE_PAYLOAD")"
check "練習 (親の主キーが重複)" "$out" \
  "select (select count(*) from public.practices where id = '$PRACTICE') || '/' || (select count(*) from public.practice_times where user_id = '$UID_')" "1/2"
# 2本目が返す内容は保存済みの内容 (1本目と同じ練習・同じタイム)
if ! printf '%s' "$out" | grep -q "QA 同時の練習"; then echo "FAIL 練習: 2本目が保存済みの練習を返していない"; fail=1; fi

out="$(race mcp_create_competition_result "$NEW_COMP_PAYLOAD")"
check "新しい大会 (大会の主キーが重複)" "$out" \
  "select (select count(*) from public.competitions where id = '$COMP_NEW') || '/' || (select count(*) from public.records where competition_id = '$COMP_NEW')" "1/1"

out="$(race mcp_create_competition_result "$EXISTING_COMP_PAYLOAD")"
check "既存の大会 (記録の主キーが重複)" "$out" \
  "select count(*) from public.records where competition_id = '$COMP_EXISTING'" "1"
if ! printf '%s' "$out" | grep -q "$COMP_EXISTING"; then echo "FAIL 既存の大会: 2本目が記録の入っている大会を返していない"; fail=1; fi

cleanup
exit $fail

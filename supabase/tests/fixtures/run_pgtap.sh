#!/bin/bash
# supabase/tests/*.test.sql をホストの psql で 1 本ずつ流し、結果をまとめる。CI (.github/workflows/supabase.yml) と
# ローカルの両方で使う。
#
#   bash supabase/tests/fixtures/run_pgtap.sh                    # 127.0.0.1:54322 (supabase start の DB)
#   PGPORT=54399 bash supabase/tests/fixtures/run_pgtap.sh       # setup_db.sh で立てた隔離 DB
#   bash supabase/tests/fixtures/run_pgtap.sh 07 20              # ファイル名の前方一致で絞る
#
# `supabase test db` ではなく psql -f を使うのは、09 番が `\ir ../migrations/...` で migration を読み直すため
# (コンテナの中で流すと相対パスが解決できない)。
#
# 1 本ごとに次のどれかに当たれば失敗とする:
#   - `not ok` の行がある
#   - `ok` の数 (skip を含む) が plan (`1..N`) と一致しない (途中で止まった・plan の数え間違い)
#   - psql の出力に ERROR がある (throws_ok などで捕まえたエラーは出力に出ない)
set -u
HERE="$(cd "$(dirname "$0")" && pwd)"
TESTS_DIR="$(cd "$HERE/.." && pwd)"
export PGHOST="${PGHOST:-127.0.0.1}"
export PGPORT="${PGPORT:-54322}"
export PGUSER="${PGUSER:-postgres}"
export PGPASSWORD="${PGPASSWORD:-postgres}"
export PGDATABASE="${PGDATABASE:-postgres}"

cd "$TESTS_DIR" || exit 1

failed=0
total_ok=0
total_files=0
for f in *.test.sql; do
  if [ $# -gt 0 ]; then
    match=0
    for p in "$@"; do
      case "$f" in "$p"*) match=1 ;; esac
    done
    [ "$match" = 1 ] || continue
  fi
  total_files=$((total_files + 1))
  out="$(psql -X -tA -f "$f" 2>&1)"
  plan="$(printf '%s\n' "$out" | sed -n 's/^1\.\.\([0-9][0-9]*\)$/\1/p' | head -n 1)"
  ok="$(printf '%s\n' "$out" | grep -cE '^ok [0-9]+')"
  notok="$(printf '%s\n' "$out" | grep -cE '^not ok [0-9]+')"
  errors="$(printf '%s\n' "$out" | grep -E 'ERROR' || true)"
  total_ok=$((total_ok + ok))
  if [ "$notok" -ne 0 ] || [ -z "$plan" ] || [ "$ok" -ne "$plan" ] || [ -n "$errors" ]; then
    failed=1
    echo "FAIL $f (plan=${plan:-?} ok=$ok not_ok=$notok)"
    printf '%s\n' "$out" | grep -E '^not ok |^# |ERROR' | head -n 40
  else
    echo "ok   $f ($ok/$plan)"
  fi
done

echo "files=$total_files ok=$total_ok"
if [ "$total_files" -eq 0 ]; then
  echo "対象のテストがありません"
  exit 1
fi
exit $failed

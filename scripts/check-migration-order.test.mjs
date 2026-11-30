// node --test scripts/check-migration-order.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";

import { checkMigrationOrder, nextVersion } from "./check-migration-order.mjs";

const BASE = ["20261201000009_rename.sql", "20261202000000_reconcile.sql", "20251201014342_initial.sql"];

test("既存の最大より後の番号で足した migration は通る", () => {
  assert.deepEqual(checkMigrationOrder(BASE, [...BASE, "20261202000001_add_x.sql"]), []);
});

test("migration を足していなければ通る", () => {
  assert.deepEqual(checkMigrationOrder(BASE, [...BASE]), []);
});

test("今日の日付で `supabase migration new` した (既存の最大より前の) migration は落とし、付け直す番号を示す", () => {
  const errors = checkMigrationOrder(BASE, [...BASE, "20261129120000_add_x.sql", "20261130000000_add_y.sql"]);
  assert.equal(errors.length, 2);
  assert.match(errors[0], /20261129120000_add_x\.sql: 番号が既存の最大 \(20261202000000\) 以前です。20261202000001_add_x\.sql/);
  assert.match(errors[1], /20261202000002_add_y\.sql/);
});

test("既存の最大と同じ番号は重複としても落とす", () => {
  const errors = checkMigrationOrder(BASE, [...BASE, "20261202000000_other.sql"]);
  assert.ok(errors.some((e) => e.includes("重複")));
  assert.ok(errors.some((e) => e.includes("以前です")));
});

test("基準のブランチにある migration を消す・名前を変えると落とす", () => {
  const errors = checkMigrationOrder(BASE, ["20251201014342_initial.sql", "20261202000000_reconcile.sql", "20261201000009_renamed.sql"]);
  assert.ok(errors.some((e) => e.startsWith("20261201000009_rename.sql: 基準のブランチにある migration が消えた")));
});

test("ファイル名の形式が違うものは落とす (.sql 以外は無視)", () => {
  const errors = checkMigrationOrder(BASE, [...BASE, "2026120300_short.sql", "20261203000000_Bad-Name.sql", ".gitkeep"]);
  assert.equal(errors.filter((e) => e.includes("ファイル名は")).length, 2);
});

test("nextVersion は 14 桁のまま 1 を足す", () => {
  assert.equal(nextVersion("20261202000000"), "20261202000001");
  assert.equal(nextVersion("00000000000009"), "00000000000010");
});

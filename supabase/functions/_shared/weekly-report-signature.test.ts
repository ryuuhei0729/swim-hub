// 週次レポートのページの署名 (weekly-report-signature.ts) のテスト。
// Web のページも同じモジュールで検証するので、署名した週と鍵の組み合わせだけが通ることを確かめる。
//
// 実行方法:
//   cd swim-hub && DENO_NO_PACKAGE_JSON=1 deno test --cached-only --frozen \
//     supabase/functions/_shared/weekly-report-signature.test.ts

import { assert, assertEquals, assertMatch } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { signWeekStart, verifyWeekStart } from "./weekly-report-signature.ts";

const SECRET = "test-view-secret";

Deno.test("署名は URL にそのまま載る base64url (パディングなし) で、同じ入力なら同じ値になる", async () => {
  const sig = await signWeekStart(SECRET, "2026-11-14");
  assertMatch(sig, /^[A-Za-z0-9_-]{43}$/);
  assertEquals(await signWeekStart(SECRET, "2026-11-14"), sig);
});

Deno.test("署名した週と鍵なら検証に通る", async () => {
  const sig = await signWeekStart(SECRET, "2026-11-14");
  assert(await verifyWeekStart(SECRET, "2026-11-14", sig));
});

Deno.test("別の週の署名・別の鍵の署名は通らない", async () => {
  const sig = await signWeekStart(SECRET, "2026-11-14");
  assertEquals(await verifyWeekStart(SECRET, "2026-11-07", sig), false);
  assertEquals(await verifyWeekStart("other-secret", "2026-11-14", sig), false);
});

Deno.test("1文字変えた署名・空文字・base64url 以外の文字・切り詰めた署名は通らない", async () => {
  const sig = await signWeekStart(SECRET, "2026-11-14");
  const flipped = (sig[0] === "A" ? "B" : "A") + sig.slice(1);
  for (const bad of [flipped, "", "!!!", `${sig}=`, sig.slice(0, 20)]) {
    assertEquals(await verifyWeekStart(SECRET, "2026-11-14", bad), false, bad);
  }
});

Deno.test("末尾の1文字を base64url の他の63文字に替えた署名は、どれも通らない (使われないビットだけが違うものも)", async () => {
  const sig = await signWeekStart(SECRET, "2026-11-14");
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
  const passed: string[] = [];
  for (const c of alphabet) {
    if (c === sig.at(-1)) continue;
    if (await verifyWeekStart(SECRET, "2026-11-14", sig.slice(0, -1) + c)) passed.push(c);
  }
  assertEquals(passed, []);
});

Deno.test("署名の形式を固定する (変えると送信済みのメールのリンクがすべて 404 になる)", async () => {
  // 期待値は openssl で別に計算した値:
  // printf '%s' 'weekly-report-view:2026-11-14' | openssl dgst -sha256 -hmac 'local-view-secret-for-check' -binary | base64 | tr '+/' '-_' | tr -d '='
  assertEquals(
    await signWeekStart("local-view-secret-for-check", "2026-11-14"),
    "aSJ5wQxpnufbhCZ65Wh4yZ1Uu9uS8WKrgnKTwgX74xw",
  );
});

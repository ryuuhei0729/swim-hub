// 修正・削除の RPC のエラーの読み替え (PR2b の Phase B の Low 2件への裁定)
//   - 対象の id が UUID の形でないと DB は 22P02 を返す。「時間をおいて再試行」の internal_error ではなく not_found にする
//   - 無料の上限のトリガ (23514) の文は、修正の依頼にも通じるもの (「分けて登録」と言わない)
import type { PostgrestError } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { modifyErrorResult } from "../../src/tools/common";

const dbError = (code: string, hint = ""): PostgrestError =>
  ({ code, hint, message: "db error", details: "" }) as unknown as PostgrestError;

describe("modifyErrorResult — 対象の id の形が不正 (22P02)", () => {
  it.each([
    ["record_id", "その ID の記録は見つかりませんでした。list_my_records で、自分の個人の記録の ID を確かめてください。"],
    ["competition_id", "その ID の大会は見つかりませんでした。list_my_competitions で、自分の個人の大会の ID を確かめてください。"],
    ["practice_id", "その ID の練習は見つかりませんでした。list_my_practices で、自分の個人の練習の ID を確かめてください。"],
    ["practice_log_id", "その ID の練習ログは見つかりませんでした。get_my_practice で、自分の個人の練習のログの ID を確かめてください。"],
  ] as const)("%s は not_found (field も同じ項目名)", (field, message) => {
    const result = modifyErrorResult(dbError("22P02"), field);
    expect(result?.isError).toBe(true);
    expect(result?.structuredContent).toEqual({ code: "not_found", field, message });
  });
});

describe("modifyErrorResult — 無料の上限のトリガ (23514) の文", () => {
  it.each([
    ["practice_time_limit", "無料プランでは 1 つのメニュー (ログ) に保存できるタイムは 18 件までです。タイムを絞るか、メニューを分けてください。"],
    ["split_time_limit", "無料プランでは 1 つの記録に保存できるラップは 3 件まで (ゴールは数えません) です。ラップを絞ってください。"],
  ] as const)("%s は plan_limit で、修正の依頼にも通じる文 (「登録」と言わない)", (hint, message) => {
    const result = modifyErrorResult(dbError("23514", hint), "record_id");
    expect(result?.structuredContent).toMatchObject({ code: "plan_limit", message });
    expect(message).not.toMatch(/登録/);
  });
});

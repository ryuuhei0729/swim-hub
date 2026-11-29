import { afterEach, describe, expect, it } from "vitest";
import { detectPlanLimitError } from "../../utils/planLimitError";
import {
  configurePlanLimitErrorMessage,
  toUserFacingMessage,
  UserFacingError,
} from "../../utils/userFacingError";

describe("detectPlanLimitError (DB トリガの上限拒否の判別。トリガの文言は未確定なので緩めに見る)", () => {
  it.each([
    // 予定しているコード
    [{ code: "practice_times_limit_exceeded", message: "x" }, "practice_times"],
    [{ code: "SPLIT_TIMES_LIMIT_EXCEEDED", message: "x" }, "split_times"],
    // RAISE EXCEPTION (P0001) で文言に対象と上限が入っている
    [{ code: "P0001", message: "practice_times limit exceeded for log abc (max 18)" }, "practice_times"],
    [{ code: "P0001", message: "free plan: too many split times (3)" }, "split_times"],
    [{ code: "23514", message: "check failed", details: "practice_times would exceed 18 rows" }, "practice_times"],
    [{ code: "P0001", message: "Free プランの練習タイムの上限 (18件) を超えています" }, "practice_times"],
    [{ code: "P0001", message: "error", hint: "split_times: maximum 3 per record" }, "split_times"],
  ] as const)("%o は %s の上限エラー", (error, kind) => {
    expect(detectPlanLimitError(error)).toBe(kind);
  });

  it.each([
    [{ code: "42501", message: 'new row violates row-level security policy for table "practice_times"' }],
    [{ code: "429", message: "rate limit exceeded on practice_times" }],
    [{ code: "P0001", message: "guardian accounts are read-only" }],
    [{ code: "P0001", message: "limit exceeded" }], // 対象が分からない
    [new Error("Failed to fetch")],
    [null],
    [undefined],
  ])("%o は上限エラーとみなさない", (error) => {
    expect(detectPlanLimitError(error)).toBeNull();
  });
});

describe("toUserFacingMessage と上限エラー", () => {
  afterEach(() => configurePlanLimitErrorMessage(null));

  const dbError = { code: "P0001", message: "practice_times limit exceeded (max 18)" };

  it("登録した上限の文言を返す", () => {
    configurePlanLimitErrorMessage((kind) => (kind === "practice_times" ? "1メニューあたり18個まで" : "3個まで"));
    expect(toUserFacingMessage(dbError, "保存に失敗しました")).toBe("1メニューあたり18個まで");
  });

  it("未登録なら従来どおり fallback (生の DB の文言は出さない)", () => {
    expect(toUserFacingMessage(dbError, "保存に失敗しました")).toBe("保存に失敗しました");
  });

  it("UserFacingError はそのまま", () => {
    configurePlanLimitErrorMessage(() => "上限");
    expect(toUserFacingMessage(new UserFacingError("practice_times limit"), "x")).toBe("practice_times limit");
  });
});

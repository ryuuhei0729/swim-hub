import { afterEach, describe, expect, it } from "vitest";
import { detectPlanLimitError } from "../../utils/planLimitError";
import {
  configurePlanLimitErrorMessage,
  toUserFacingMessage,
  UserFacingError,
} from "../../utils/userFacingError";

describe("detectPlanLimitError (DB トリガの上限拒否の判別)", () => {
  it.each([
    // 別ブランチのトリガの形: HINT に識別子、メッセージは "PREMIUM_REQUIRED: <識別子> ..."
    [{ code: "P0001", message: "PREMIUM_REQUIRED: practice_time_limit exceeded (18)", hint: "practice_time_limit" }, "practice_times"],
    [{ code: "P0001", message: "PREMIUM_REQUIRED: split_time_limit exceeded (3)", hint: "split_time_limit" }, "split_times"],
    // hint が既知の値なら、メッセージが何でもそれで決める (大文字・前後の空白は無視)
    [{ code: "P0001", message: "something else", hint: " PRACTICE_TIME_LIMIT " }, "practice_times"],
    // hint が無くても、メッセージに識別子がそのまま入っていれば決める
    [{ code: "P0001", message: "PREMIUM_REQUIRED: split_time_limit" }, "split_times"],
    [{ code: "P0001", message: "x", details: "practice_time_limit" }, "practice_times"],
    // 独自のコード
    [{ code: "practice_times_limit_exceeded", message: "x" }, "practice_times"],
    [{ code: "SPLIT_TIMES_LIMIT_EXCEEDED", message: "x" }, "split_times"],
    // hint も code も無い (文字列・素の Error) ときだけ、文言で緩く判定する
    ["practice_times limit exceeded for log abc (max 18)", "practice_times"],
    [new Error("free plan: too many split times (3)"), "split_times"],
    [{ message: "Free プランの練習タイムの上限 (18件) を超えています" }, "practice_times"],
  ] as const)("%o は %s の上限エラー", (error, kind) => {
    expect(detectPlanLimitError(error)).toBe(kind);
  });

  it.each([
    // PostgREST の列の取り違え (PGRST204)。'limit' と 'practice_times' を含むが上限エラーではない
    [{ code: "PGRST204", message: "Could not find the 'limit' column of 'practice_times' in the schema cache" }],
    ["Could not find the 'limit' column of 'practice_times' in the schema cache"],
    // delimiter など、limit を部分に含む語は上限の語とみなさない
    [new Error("invalid delimiter in practice_times import")],
    [{ message: "practice_times: unexpected delimiter" }],
    // hint / code があって既知の値でないなら、文言が上限っぽくても上限エラーとしない
    [{ code: "P0001", message: "practice_times limit exceeded (max 18)" }],
    [{ code: "P0001", message: "practice_times limit exceeded", hint: "contact support" }],
    // 識別子の一部だけの一致は拾わない
    [{ code: "P0001", message: "my_practice_time_limit_flag is off" }],
    [{ code: "42501", message: 'new row violates row-level security policy for table "practice_times"' }],
    ["rate limit exceeded on practice_times"],
    [{ code: "P0001", message: "guardian accounts are read-only" }],
    ["limit exceeded"], // 対象が分からない
    [new Error("Failed to fetch")],
    [null],
    [undefined],
  ])("%o は上限エラーとみなさない", (error) => {
    expect(detectPlanLimitError(error)).toBeNull();
  });
});

describe("toUserFacingMessage と上限エラー", () => {
  afterEach(() => configurePlanLimitErrorMessage(null));

  const dbError = {
    code: "P0001",
    message: "PREMIUM_REQUIRED: practice_time_limit exceeded (18)",
    hint: "practice_time_limit",
  };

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

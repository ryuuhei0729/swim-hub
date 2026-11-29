import { describe, expect, it } from "vitest";
import {
  checkIsPremium,
  canAddSplitTimes,
  canAddPracticeTimes,
  findLogsOverPracticeTimeLimit,
  getPracticeTimeAllowance,
  isOverPracticeTimeLimit,
  countEnteredPracticeTimes,
  canUploadImage,
} from "../utils/premium";
import { FREE_PLAN_LIMITS } from "../constants/premium";
import type { SubscriptionInfo } from "../types/auth";

// ---------------------------------------------------------------------------
// Helper: SubscriptionInfo ファクトリ
// ---------------------------------------------------------------------------
function makeSubscription(
  overrides: Partial<SubscriptionInfo> = {},
): SubscriptionInfo {
  return {
    plan: "premium",
    status: "active",
    cancelAtPeriodEnd: false,
    premiumExpiresAt: null,
    trialEnd: null,
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// checkIsPremium
// ---------------------------------------------------------------------------
describe("checkIsPremium", () => {
  it("should return false for null subscription", () => {
    expect(checkIsPremium(null)).toBe(false);
  });

  it("should return false when plan is 'free'", () => {
    expect(checkIsPremium(makeSubscription({ plan: "free" }))).toBe(false);
  });

  it("should return false when status is 'canceled'", () => {
    expect(
      checkIsPremium(makeSubscription({ status: "canceled" })),
    ).toBe(false);
  });

  it("should return false when status is 'expired'", () => {
    expect(
      checkIsPremium(makeSubscription({ status: "expired" })),
    ).toBe(false);
  });

  it("should return false when status is 'past_due'", () => {
    expect(
      checkIsPremium(makeSubscription({ status: "past_due" })),
    ).toBe(false);
  });

  it("should return true when plan is 'premium', status is 'active', premiumExpiresAt is null", () => {
    expect(
      checkIsPremium(makeSubscription({ status: "active", premiumExpiresAt: null })),
    ).toBe(true);
  });

  it("should return true when status is 'trialing'", () => {
    expect(
      checkIsPremium(makeSubscription({ status: "trialing" })),
    ).toBe(true);
  });

  it("should return false when premiumExpiresAt is in the past", () => {
    const pastDate = new Date(Date.now() - 86_400_000).toISOString(); // 1 day ago
    expect(
      checkIsPremium(makeSubscription({ premiumExpiresAt: pastDate })),
    ).toBe(false);
  });

  it("should return true when premiumExpiresAt is in the future", () => {
    const futureDate = new Date(Date.now() + 86_400_000).toISOString(); // 1 day ahead
    expect(
      checkIsPremium(makeSubscription({ premiumExpiresAt: futureDate })),
    ).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// canAddSplitTimes
// ---------------------------------------------------------------------------
describe("canAddSplitTimes", () => {
  const limit = FREE_PLAN_LIMITS.SPLIT_TIMES_PER_RECORD; // 3

  it("should allow free user with count=0", () => {
    expect(canAddSplitTimes(0, false)).toBe(true);
  });

  it("should allow free user with count=2 (below limit)", () => {
    expect(canAddSplitTimes(2, false)).toBe(true);
  });

  it("should reject free user with count equal to limit (off-by-one fix)", () => {
    expect(canAddSplitTimes(limit, false)).toBe(false);
  });

  it("should reject free user with count exceeding limit", () => {
    expect(canAddSplitTimes(limit + 1, false)).toBe(false);
  });

  it("should allow premium user regardless of count", () => {
    expect(canAddSplitTimes(100, true)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// canAddPracticeTimes
// ---------------------------------------------------------------------------
describe("canAddPracticeTimes", () => {
  const limit = FREE_PLAN_LIMITS.PRACTICE_TIMES_PER_LOG; // 18

  it("should allow free user with count below limit", () => {
    expect(canAddPracticeTimes(17, false)).toBe(true);
  });

  it("should reject free user with count equal to limit", () => {
    expect(canAddPracticeTimes(limit, false)).toBe(false);
  });

  it("should reject free user with count exceeding limit", () => {
    expect(canAddPracticeTimes(limit + 1, false)).toBe(false);
  });

  it("should allow premium user regardless of count", () => {
    expect(canAddPracticeTimes(100, true)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// findLogsOverPracticeTimeLimit
// ---------------------------------------------------------------------------
describe("findLogsOverPracticeTimeLimit", () => {
  const limit = FREE_PLAN_LIMITS.PRACTICE_TIMES_PER_LOG; // 18

  it("練習全体の合計が上限を超えても、各ログが上限以内なら空 (10件+10件は保存できる)", () => {
    expect(findLogsOverPracticeTimeLimit([10, 10], false)).toEqual([]);
  });

  it("ちょうど上限のログは超えていない扱い", () => {
    expect(findLogsOverPracticeTimeLimit([limit], false)).toEqual([]);
  });

  it("上限を超えたログの位置だけを返す", () => {
    expect(findLogsOverPracticeTimeLimit([3, limit + 1, 0, limit + 5], false)).toEqual([1, 3]);
  });

  it("Premium は件数に関係なく空", () => {
    expect(findLogsOverPracticeTimeLimit([100, 200], true)).toEqual([]);
  });

  it("Premium 期間に上限を超えて保存したログは、Free に戻っても保存済みの件数までは超過にしない", () => {
    // 保存済み 25 件のログ: 25 件のまま・減らすのは可、26 件に増やすのは不可
    expect(findLogsOverPracticeTimeLimit([25], false, [25])).toEqual([]);
    expect(findLogsOverPracticeTimeLimit([20], false, [25])).toEqual([]);
    expect(findLogsOverPracticeTimeLimit([26], false, [25])).toEqual([0]);
  });

  it("保存済みの件数が上限以内のログは、上限までしか増やせない", () => {
    expect(findLogsOverPracticeTimeLimit([limit, limit + 1], false, [10, 10])).toEqual([1]);
  });
});

describe("getPracticeTimeAllowance / isOverPracticeTimeLimit", () => {
  const limit = FREE_PLAN_LIMITS.PRACTICE_TIMES_PER_LOG;

  it("Free の新しいログは上限 (18) 件まで", () => {
    expect(getPracticeTimeAllowance(0, false)).toBe(limit);
    expect(isOverPracticeTimeLimit(limit, 0, false)).toBe(false);
    expect(isOverPracticeTimeLimit(limit + 1, 0, false)).toBe(true);
  });

  it("保存済みが上限を超えていれば、その件数まで", () => {
    expect(getPracticeTimeAllowance(30, false)).toBe(30);
    expect(isOverPracticeTimeLimit(30, 30, false)).toBe(false);
    expect(isOverPracticeTimeLimit(31, 30, false)).toBe(true);
  });

  it("Premium は無制限", () => {
    expect(getPracticeTimeAllowance(0, true)).toBe(Infinity);
    expect(isOverPracticeTimeLimit(1000, 0, true)).toBe(false);
  });
});

describe("countEnteredPracticeTimes", () => {
  it("time > 0 のものだけを数える (0 や負の値・空は未入力)", () => {
    expect(countEnteredPracticeTimes([{ time: 30.1 }, { time: 0 }, { time: -1 }, { time: 31 }])).toBe(2);
    expect(countEnteredPracticeTimes(undefined)).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// canUploadImage
// ---------------------------------------------------------------------------
describe("canUploadImage", () => {
  it("should return true for free user (画像は Free でも許可)", () => {
    expect(canUploadImage(false)).toBe(true);
  });

  it("should return true for premium user", () => {
    expect(canUploadImage(true)).toBe(true);
  });
});

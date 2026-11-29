import { describe, expect, it } from "vitest";
import { getTrialDaysRemaining } from "../../utils/trialDays";

const NOW = new Date("2026-11-29T12:00:00Z");

describe("getTrialDaysRemaining", () => {
  it("最終日 (残り24時間未満) は 0 日ではなく 1 日", () => {
    expect(getTrialDaysRemaining("2026-11-30T03:00:00Z", NOW)).toBe(1);
  });

  it("ちょうど7日後は 7 日、7日と1時間後は 8 日 (端数は切り上げ)", () => {
    expect(getTrialDaysRemaining("2026-12-06T12:00:00Z", NOW)).toBe(7);
    expect(getTrialDaysRemaining("2026-12-06T13:00:00Z", NOW)).toBe(8);
  });

  it("期限を過ぎたら 0", () => {
    expect(getTrialDaysRemaining("2026-11-29T12:00:00Z", NOW)).toBe(0);
    expect(getTrialDaysRemaining("2026-11-20T00:00:00Z", NOW)).toBe(0);
  });

  it("trialEnd が無い・読めないときは null", () => {
    expect(getTrialDaysRemaining(null, NOW)).toBeNull();
    expect(getTrialDaysRemaining(undefined, NOW)).toBeNull();
    expect(getTrialDaysRemaining("not-a-date", NOW)).toBeNull();
  });
});

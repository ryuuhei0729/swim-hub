/**
 * apps/mcp/src/date.ts — todayInTokyo(now: Date): string (yyyy-MM-dd)  (完了条件 A16)
 *
 * 仕様: docs/specs/mcp-server.md 3章「日付: Worker は UTC で動く。「今日」の既定値は
 *       format(toZonedTime(new Date(), "Asia/Tokyo"), "yyyy-MM-dd")」
 * .claude/rules/typescript.md: 日付を扱うテストは process.env.TZ を固定し、JST 0〜9 時の境目で確かめる。
 * 実行環境の TZ (UTC・米国・日本) を変えても同じ答えになることを見る (開発機の JST だけで通る実装を拾う)。
 */
import { afterEach, describe, expect, it } from "vitest";

import { todayInTokyo } from "../src/date";

const CASES: Array<[string, string, string]> = [
  ["JST 12/8 23:59:59.999 (UTC 12/8 14:59:59.999)", "2026-12-08T14:59:59.999Z", "2026-12-08"],
  ["JST 12/9 00:00:00 (UTC 12/8 15:00)", "2026-12-08T15:00:00.000Z", "2026-12-09"],
  ["JST 12/9 08:59:59 (UTC 12/8 23:59:59)", "2026-12-08T23:59:59.000Z", "2026-12-09"],
  ["JST 12/9 09:00 (UTC 12/9 00:00)", "2026-12-09T00:00:00.000Z", "2026-12-09"],
  ["JST 12/9 23:59:59 (UTC 12/9 14:59:59)", "2026-12-09T14:59:59.000Z", "2026-12-09"],
  ["年越し JST 2027/1/1 00:00 (UTC 12/31 15:00)", "2026-12-31T15:00:00.000Z", "2027-01-01"],
  ["うるう日 JST 2028/2/29 00:00 (UTC 2/28 15:00)", "2028-02-28T15:00:00.000Z", "2028-02-29"],
];

describe("todayInTokyo", () => {
  const originalTz = process.env.TZ;
  afterEach(() => {
    process.env.TZ = originalTz;
  });

  it("前提: テストの既定の TZ は UTC (Worker と同じ)", () => {
    expect(process.env.TZ).toBe("UTC");
    expect(new Date("2026-12-09T00:00:00Z").getTimezoneOffset()).toBe(0);
  });

  for (const tz of ["UTC", "America/Los_Angeles", "Asia/Tokyo"]) {
    it.each(CASES)(`TZ=${tz}: %s → %s`, (_label, iso, expected) => {
      process.env.TZ = tz;
      expect(todayInTokyo(new Date(iso))).toBe(expected);
    });
  }

  it("渡した Date を書き換えない", () => {
    const now = new Date("2026-12-08T15:00:00.000Z");
    todayInTokyo(now);
    expect(now.toISOString()).toBe("2026-12-08T15:00:00.000Z");
  });
});

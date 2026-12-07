/**
 * packages/shared/utils/scannerHandoff.ts (W6) — SwimHub Scanner からの受け渡しデータを受け取る側の検証
 *
 * 仕様: docs/specs/scanner-handoff.md §1.1 / §1.2 / §2 W6、成功条件 10 / 21 / 50 / 51
 *
 * 境界の正本は scanner の validateScanResult (apps/shared/validation/scan-result.ts:15-35) と
 * scan-timesheet (index.ts:355-360)。DB の CHECK (supabase/tests/38_scanner_handoffs.test.sql の B 節) と
 * scanner の buildScannerHandoffPayload のテストに同じ境界値 (4000/4001・50/51・20/21・times の長さ) を置く。
 * 値を変えるときは 3 か所のテストを同時に直す。
 *
 * このテストが前提にする API (Contract に名前が無く QA が決めたものに ★):
 *   parseScannerHandoffPayload(row: unknown): ScannerHandoffPayload | null
 *     row は scanner_handoffs の行 ({ id, menu, swimmers, created_at, ... }) をそのまま渡してよい。
 *     返り値は { menu, swimmers } (style は toStyleCode で正規化、description が無ければ "")。
 *   pickOwnSwimmer(payload, myName): number | null   ★ 返り値は選手の no (近い行が無ければ null)
 *   scannerHandoffDefaultDate(createdAt: string): string   ★ created_at の JST 日付 (yyyy-MM-dd)
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import {
  parseScannerHandoffPayload,
  pickOwnSwimmer,
  scannerHandoffDefaultDate,
  type ScannerHandoffPayload,
} from "../../utils/scannerHandoff";
import { buildScanMenuDrafts } from "../../utils/timesheetScan";

type Menu = { distance: unknown; repCount: unknown; setCount: unknown; circle?: unknown; description?: unknown };
type Swimmer = { no: unknown; name: unknown; style: unknown; times: unknown };

/** 実物の形: 6 本 × 3 セット = 18 件に null を混ぜたもの */
const times18 = (): (number | null)[] =>
  Array.from({ length: 18 }, (_, i) => (i % 3 === 2 ? null : 60 + i + 0.12));

function makeRow(menu: Partial<Menu> = {}, swimmers?: Swimmer[]): Record<string, unknown> {
  return {
    id: "8f5b8c2e-1a2b-4c3d-9e8f-0123456789ab",
    user_id: "user-1",
    created_at: "2026-12-05T23:10:00.123456+00:00",
    expires_at: "2026-12-06T23:10:00.123456+00:00",
    consumed_at: null,
    consumed_practice_id: null,
    menu: { distance: 100, repCount: 6, setCount: 3, circle: 90, description: "6x3x100 Hard", ...menu },
    swimmers: swimmers ?? [
      { no: 1, name: "山田太郎", style: "Fr", times: times18() },
      { no: 2, name: "", style: "IM", times: times18() },
    ],
  };
}

const swimmer = (over: Partial<Swimmer> = {}): Swimmer => ({
  no: 1,
  name: "山田太郎",
  style: "Fr",
  times: times18(),
  ...over,
});

describe("parseScannerHandoffPayload — 受け入れ", () => {
  it("実物の形 (18 件に null を混ぜた 2 人) を受け入れ、menu と swimmers を返す", () => {
    const parsed = parseScannerHandoffPayload(makeRow());
    expect(parsed).not.toBeNull();
    expect(parsed!.menu).toEqual({ distance: 100, repCount: 6, setCount: 3, circle: 90, description: "6x3x100 Hard" });
    expect(parsed!.swimmers).toHaveLength(2);
    expect(parsed!.swimmers[0]).toEqual({ no: 1, name: "山田太郎", style: "Fr", times: times18() });
    expect(parsed!.swimmers[1]!.style).toBe("IM");
  });

  it("menu / swimmers だけのオブジェクトも受け入れる (行の他の列は不要)", () => {
    const row = makeRow();
    expect(parseScannerHandoffPayload({ menu: row.menu, swimmers: row.swimmers })).not.toBeNull();
  });

  it("style の小文字 (\"fr\") は toStyleCode で \"Fr\" になる", () => {
    const parsed = parseScannerHandoffPayload(makeRow({}, [swimmer({ style: "fr" }), swimmer({ no: 2, style: "fly" })]));
    expect(parsed!.swimmers.map((s) => s.style)).toEqual(["Fr", "Fly"]);
  });

  it("description が無ければ空文字にする", () => {
    const row = makeRow();
    delete (row.menu as Record<string, unknown>).description;
    expect(parseScannerHandoffPayload(row)!.menu.description).toBe("");
  });

  it("circle は null を受け入れる", () => {
    expect(parseScannerHandoffPayload(makeRow({ circle: null }))!.menu.circle).toBeNull();
  });

  it("times が rep×set より短い・空でも受け入れる", () => {
    expect(parseScannerHandoffPayload(makeRow({}, [swimmer({ times: [30.1] })]))).not.toBeNull();
    expect(parseScannerHandoffPayload(makeRow({}, [swimmer({ times: [] })]))).not.toBeNull();
  });

  it("入力のオブジェクトを書き換えない", () => {
    const row = makeRow({}, [swimmer({ style: "fr" })]);
    const before = JSON.stringify(row);
    parseScannerHandoffPayload(row);
    expect(JSON.stringify(row)).toBe(before);
  });

  it("buildScanMenuDrafts に渡すと、set_number が setCount を超えるタイムを作らない", () => {
    const parsed = parseScannerHandoffPayload(makeRow())!;
    const drafts = buildScanMenuDrafts(parsed, { 1: "u-1", 2: "u-2" }, {});
    const setNumbers = drafts.flatMap((d) => d.members.flatMap((m) => m.times.map((t) => t.setNumber)));
    expect(setNumbers.length).toBeGreaterThan(0);
    expect(Math.max(...setNumbers)).toBeLessThanOrEqual(3);
  });
});

describe("parseScannerHandoffPayload — 境界値 (scanner の validateScanResult・DB の CHECK と同じ値)", () => {
  it.each([
    ["distance 1", { distance: 1 }, true],
    ["distance 4000", { distance: 4000 }, true],
    ["distance 0", { distance: 0 }, false],
    ["distance 4001", { distance: 4001 }, false],
    ["distance 負数", { distance: -100 }, false],
    ["distance 小数", { distance: 100.5 }, false],
    ["distance 文字列", { distance: "100" }, false],
    ["distance NaN", { distance: Number.NaN }, false],
    ["repCount 50 (setCount 1)", { repCount: 50, setCount: 1 }, true],
    ["repCount 51", { repCount: 51 }, false],
    ["repCount 0", { repCount: 0 }, false],
    ["setCount 20 (repCount 1)", { repCount: 1, setCount: 20 }, true],
    ["setCount 21", { setCount: 21 }, false],
    ["setCount 0", { setCount: 0 }, false],
    ["circle 3600", { circle: 3600 }, true],
    ["circle 3601", { circle: 3601 }, false],
    ["circle 0", { circle: 0 }, false],
    ["description 500 文字", { description: "あ".repeat(500) }, true],
    ["description 501 文字", { description: "a".repeat(501) }, false],
  ] as const)("menu: %s → %s", (_label, menu, ok) => {
    // 選手は times 空にして、menu の境界だけを見る
    const result = parseScannerHandoffPayload(makeRow(menu, [swimmer({ times: [] })]));
    if (ok) expect(result).not.toBeNull();
    else expect(result).toBeNull();
  });

  it.each([
    ["times 18 件 (= 6×3)", { times: Array(18).fill(30.5) }, true],
    ["times 19 件 (> 6×3)", { times: Array(19).fill(30.5) }, false],
    ["タイム 35999.99", { times: [35999.99] }, true],
    ["タイム 36000", { times: [36000] }, false],
    ["タイム 0", { times: [0] }, false],
    ["タイム 負数", { times: [-1] }, false],
    ["タイム 文字列", { times: ["30.5"] }, false],
    ["タイム null", { times: [null, 0.01] }, true],
    ["times が配列でない", { times: "30.5" }, false],
    ["style \"XX\"", { style: "XX" }, false],
    ["style \"FR\" (toStyleCode が受けない)", { style: "FR" }, false],
    ["style 空文字", { style: "" }, false],
    ["style null", { style: null }, false],
    ["name 100 文字", { name: "名".repeat(100) }, true],
    ["name 101 文字", { name: "名".repeat(101) }, false],
    ["name 数値", { name: 12 }, false],
    ["no 1000", { no: 1000 }, true],
    ["no 0", { no: 0 }, false],
    ["no 1001", { no: 1001 }, false],
    ["no 小数", { no: 1.5 }, false],
  ] as const)("swimmers[]: %s → %s", (_label, over, ok) => {
    const result = parseScannerHandoffPayload(makeRow({}, [swimmer(over as Partial<Swimmer>)]));
    if (ok) expect(result).not.toBeNull();
    else expect(result).toBeNull();
  });

  it("times の長さは menu の rep×set で判定する (50×20 = 1000 件は通る、1001 件は拒否)", () => {
    expect(
      parseScannerHandoffPayload(makeRow({ repCount: 50, setCount: 20 }, [swimmer({ times: Array(1000).fill(30) })])),
    ).not.toBeNull();
    expect(
      parseScannerHandoffPayload(makeRow({ repCount: 50, setCount: 20 }, [swimmer({ times: Array(1001).fill(30) })])),
    ).toBeNull();
  });

  it("no の重複は拒否 (割り当てが選手番号で引かれるため)", () => {
    expect(parseScannerHandoffPayload(makeRow({}, [swimmer({ no: 3 }), swimmer({ no: 3, name: "別人" })]))).toBeNull();
  });

  it("1 人でも不正なら全体を拒否する (不正な行だけ捨てて開かない)", () => {
    expect(parseScannerHandoffPayload(makeRow({}, [swimmer(), swimmer({ no: 2, style: "XX" })]))).toBeNull();
  });
});

describe("parseScannerHandoffPayload — 形が違う入力", () => {
  it.each([
    ["null", null],
    ["undefined", undefined],
    ["文字列", "menu"],
    ["配列", []],
    ["menu が無い", { swimmers: [] }],
    ["swimmers が無い", { menu: { distance: 100, repCount: 1, setCount: 1, circle: null, description: "" } }],
    ["menu が配列", { menu: [], swimmers: [] }],
    ["swimmers がオブジェクト", { menu: { distance: 100, repCount: 1, setCount: 1, circle: null, description: "" }, swimmers: {} }],
    ["選手が文字列", { menu: { distance: 100, repCount: 1, setCount: 1, circle: null, description: "" }, swimmers: ["x"] }],
  ])("%s → null (例外を投げない)", (_label, input) => {
    expect(() => parseScannerHandoffPayload(input)).not.toThrow();
    expect(parseScannerHandoffPayload(input)).toBeNull();
  });
});

describe("pickOwnSwimmer — 自分の行の初期選択 (成功条件 21)", () => {
  const payload = (names: string[]): ScannerHandoffPayload =>
    parseScannerHandoffPayload(
      makeRow({}, names.map((name, i) => swimmer({ no: i + 1, name }))),
    )!;

  it("名前が完全に一致する行を選ぶ", () => {
    expect(pickOwnSwimmer(payload(["佐藤花子", "山田太郎", "鈴木一郎"]), "山田太郎")).toBe(2);
  });

  it("記録表の名前が姓だけでも、近い行を選ぶ (findBestMemberMatch と同じ規則)", () => {
    expect(pickOwnSwimmer(payload(["佐藤", "山田"]), "山田太郎")).toBe(2);
  });

  it("カタカナとひらがなの違いは同じとみなす", () => {
    expect(pickOwnSwimmer(payload(["ヤマダ", "サトウ"]), "さとう")).toBe(2);
  });

  it("近い行が無ければ null (未選択)", () => {
    expect(pickOwnSwimmer(payload(["佐藤花子", "鈴木一郎"]), "山田太郎")).toBeNull();
  });

  it("自分の名前が空なら null", () => {
    expect(pickOwnSwimmer(payload(["山田太郎"]), "")).toBeNull();
  });

  it("名前が空の行は選ばない", () => {
    expect(pickOwnSwimmer(payload(["", ""]), "山田太郎")).toBeNull();
  });
});

describe("scannerHandoffDefaultDate — 日付の初期値は created_at の JST 日付 (成功条件 51)", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it.each([
    ["2026-12-05T14:59:59Z", "2026-12-05"],
    ["2026-12-05T15:00:00Z", "2026-12-06"],
    ["2026-12-05T15:00:00.123456+00:00", "2026-12-06"],
    ["2026-12-31T15:30:00+00:00", "2027-01-01"],
    ["2026-12-06T08:00:00+09:00", "2026-12-06"],
  ])("%s → %s", (createdAt, expected) => {
    expect(scannerHandoffDefaultDate(createdAt)).toBe(expected);
  });

  it.each(["UTC", "America/Los_Angeles", "Asia/Tokyo"])("端末のタイムゾーン (%s) に左右されない", (tz) => {
    vi.stubEnv("TZ", tz);
    expect(scannerHandoffDefaultDate("2026-12-05T15:00:00Z")).toBe("2026-12-06");
    expect(scannerHandoffDefaultDate("2026-12-05T14:59:59Z")).toBe("2026-12-05");
  });
});

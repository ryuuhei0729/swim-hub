/**
 * ScannerHandoffPayload の型の互換 (成功条件 11)
 *
 * 型だけを検証するファイル (.claude/rules/testing.md の例外)。`type _X = Expect<...>` が
 * `pnpm -C swim-hub/packages/shared exec tsc --noEmit` を通ること自体が検証になる。
 *
 *   1. ScannerHandoffPayload は TimesheetScanResult に代入できる
 *      (TimesheetScanModal / OcrScanModal の initialResult にそのまま渡せる)
 *   2. scanner の ScanTimesheetResponse は ScannerHandoffPayload に代入できる
 *      (scanner の組み立て結果をそのまま送れる)。scanner の型は別リポジトリにあるので、
 *      apps/shared/types/api.ts:20-46 (swimhub-scanner) の形をここに写す。
 *      scanner 側にも逆向きの型テストを置く (成功条件 11 は「両リポジトリ」)
 */

import { describe, expect, it } from "vitest";
import type { ScannerHandoffPayload } from "../../utils/scannerHandoff";
import type { TimesheetScanResult } from "../../utils/timesheetScan";

type Assignable<From, To> = [From] extends [To] ? true : false;
type Expect<T extends true> = T;

/** swimhub-scanner apps/shared/types/api.ts の ScanTimesheetResponse の写し */
interface ScannerScanTimesheetResponse {
  menu: { distance: number; repCount: number; setCount: number; circle: number | null; description: string };
  swimmers: Array<{ no: number; name: string; style: "Fr" | "Br" | "Ba" | "Fly" | "IM"; times: (number | null)[] }>;
}

type _PayloadToScanResult = Expect<Assignable<ScannerHandoffPayload, TimesheetScanResult>>;
type _ScannerResponseToPayload = Expect<Assignable<ScannerScanTimesheetResponse, ScannerHandoffPayload>>;

describe("ScannerHandoffPayload の型", () => {
  it("型の互換は tsc --noEmit で検証する (このファイルがコンパイルできること)", () => {
    const checks: [_PayloadToScanResult, _ScannerResponseToPayload] = [true, true];
    expect(checks).toEqual([true, true]);
  });
});

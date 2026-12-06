/**
 * navigation/handoffRoutes.ts — scanner の行 (scanner 連携だけのテスト)
 *
 * 仕様: docs/specs/scanner-handoff.md §1.7 / §2 A1
 *   "scanner-result" → MainStack の ScannerHandoff { handoffId }
 * 共通の形は handoffRoutes.test.ts (timer 連携と共用) が見る。
 */

import { describe, expect, it } from "vitest";
import { HANDOFF_ROUTES } from "../handoffRoutes";

describe("HANDOFF_ROUTES — scanner-result", () => {
  it('"scanner-result" は ScannerHandoff 画面に handoffId を渡す', () => {
    const route = HANDOFF_ROUTES["scanner-result"];
    expect(route).toBeTypeOf("function");
    expect(route!("8f5b8c2e-1a2b-4c3d-9e8f-0123456789ab")).toEqual({
      name: "ScannerHandoff",
      params: { handoffId: "8f5b8c2e-1a2b-4c3d-9e8f-0123456789ab" },
    });
  });
});

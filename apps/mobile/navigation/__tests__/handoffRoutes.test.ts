/**
 * navigation/handoffRoutes.ts — ディープリンクの kind → 画面
 *
 * 【共通の受信基盤】timer 連携と scanner 連携 (docs/specs/scanner-handoff.md §1.7) の両方が使う。
 * このファイルは両ブランチで同じ内容にする。各 kind の行き先 (画面名) は各ブランチの専用テストで見る
 * (scanner: handoffRoutes.scanner.test.ts)。
 *
 *   HANDOFF_ROUTES: Partial<Record<HandoffLinkKind, (id: string) => { name; params }>>
 */

import { describe, expect, it } from "vitest";
import { HANDOFF_ROUTES } from "../handoffRoutes";

const UUID = "8f5b8c2e-1a2b-4c3d-9e8f-0123456789ab";
const KNOWN_KINDS = ["timer-result", "scanner-result"];

describe("HANDOFF_ROUTES (共通の形)", () => {
  const entries = Object.entries(HANDOFF_ROUTES);

  it("1 つ以上の kind が登録されていて、どれも既知の kind", () => {
    expect(entries.length).toBeGreaterThan(0);
    for (const [kind] of entries) expect(KNOWN_KINDS).toContain(kind);
  });

  it("各 kind は id から { name, params } を作り、params に id を入れる", () => {
    for (const [kind, route] of entries) {
      expect(route, kind).toBeTypeOf("function");
      const target = (route as (id: string) => { name: unknown; params: unknown })(UUID);
      expect(typeof target.name, kind).toBe("string");
      expect(Object.values(target.params as Record<string, unknown>), kind).toContain(UUID);
    }
  });
});

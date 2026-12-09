/**
 * apps/mcp/src/tools/definitions.ts — ツール定義の走査 (完了条件 A1)
 *
 * 仕様: docs/specs/mcp-server.md 4章「共通」・A1
 *   全ツールに title・readOnlyHint・destructiveHint・openWorldHint を明示し、名前は 64 字以内。修正・削除は destructiveHint: true。
 *   読み取り (readOnlyHint: true) / 作成 (readOnlyHint: false・destructiveHint: false) / 修正・削除 (readOnlyHint: false・destructiveHint: true)
 *
 * PR1 の範囲は読み取り 7本。PR2 で作成 2本 (create_practice_log・create_competition_result) を足す。
 * 修正・削除 (PR2b) の規則は、ツールが足された時点で同じテストが効く。
 *
 * 前提にする形 (PM 指定 + ★ QA が決めた細部):
 *   export const TOOL_DEFINITIONS: Array<{ name; title; description?; annotations; inputSchema }>
 *   ★ inputSchema は zod (z.object か、McpServer.registerTool に渡す raw shape)
 *   ★ openWorldHint は SwimHub の中のデータしか触らないので false
 */
import { describe, expect, it } from "vitest";
import { TOOL_DEFINITIONS } from "../../src/tools/definitions";
import { toZodObject } from "../fixtures/toolHarness";

const READ_TOOLS = [
  "list_my_records",
  "get_my_best_times",
  "get_event_progress",
  "list_my_practices",
  "get_my_practice",
  "list_my_goals",
  "list_my_competitions",
] as const;
const CREATE_TOOLS = ["create_practice_log", "create_competition_result"];
const UPDATE_DELETE_TOOLS = [
  "update_my_record",
  "update_my_competition",
  "update_my_practice_log",
  "update_my_practice",
  "delete_my_record",
  "delete_my_practice",
];
const KNOWN = new Set<string>([...READ_TOOLS, ...CREATE_TOOLS, ...UPDATE_DELETE_TOOLS]);

const defs = TOOL_DEFINITIONS as unknown as Array<Record<string, unknown>>;

function annotationsOf(def: Record<string, unknown>): Record<string, unknown> {
  const a = def.annotations;
  return a && typeof a === "object" ? (a as Record<string, unknown>) : {};
}

describe("TOOL_DEFINITIONS — PR1 の読み取りツール", () => {
  it("読み取りツール 7本がそろっている", () => {
    const names = defs.map((d) => d.name);
    for (const name of READ_TOOLS) expect(names).toContain(name);
  });

  it("仕様 4章に無い名前のツールが無い (デバッグ用の spike_session_info などを残さない)", () => {
    const unknown = defs.map((d) => String(d.name)).filter((n) => !KNOWN.has(n));
    expect(unknown).toEqual([]);
  });

  it("名前に重複が無い", () => {
    const names = defs.map((d) => d.name);
    expect(new Set(names).size).toBe(names.length);
  });
});

describe.each(defs.map((d) => [String(d.name), d] as const))("ツール %s", (name, def) => {
  it("名前は 64 字以内で、英数字・_・- だけ", () => {
    expect(name.length).toBeLessThanOrEqual(64);
    expect(name).toMatch(/^[a-zA-Z0-9_-]{1,64}$/);
  });

  it("title が空でない文字列", () => {
    expect(typeof def.title).toBe("string");
    expect(String(def.title).trim().length).toBeGreaterThan(0);
  });

  it("readOnlyHint・destructiveHint・openWorldHint を boolean で明示している", () => {
    const a = annotationsOf(def);
    expect(typeof a.readOnlyHint).toBe("boolean");
    expect(typeof a.destructiveHint).toBe("boolean");
    expect(typeof a.openWorldHint).toBe("boolean");
  });

  it("openWorldHint は false (SwimHub の中のデータしか触らない)", () => {
    expect(annotationsOf(def).openWorldHint).toBe(false);
  });

  it("種類ごとのヒントが仕様どおり", () => {
    const a = annotationsOf(def);
    if ((READ_TOOLS as readonly string[]).includes(name)) {
      expect({ readOnlyHint: a.readOnlyHint, destructiveHint: a.destructiveHint }).toEqual({
        readOnlyHint: true,
        destructiveHint: false,
      });
    } else if (CREATE_TOOLS.includes(name)) {
      expect({ readOnlyHint: a.readOnlyHint, destructiveHint: a.destructiveHint }).toEqual({
        readOnlyHint: false,
        destructiveHint: false,
      });
    } else {
      expect({ readOnlyHint: a.readOnlyHint, destructiveHint: a.destructiveHint }).toEqual({
        readOnlyHint: false,
        destructiveHint: true,
      });
    }
  });

  it("入力スキーマが zod で、オブジェクトとして解釈できる", () => {
    expect(def.inputSchema).toBeTruthy();
    expect(() => toZodObject(def.inputSchema)).not.toThrow();
  });

  it("入力にデバッグ用の項目 (as_user_id・unfiltered・one_by_one・user_id) が無い", () => {
    const shape = toZodObject(def.inputSchema) as unknown as { shape?: Record<string, unknown> };
    const keys = Object.keys(shape.shape ?? {});
    for (const forbidden of ["as_user_id", "unfiltered", "one_by_one", "user_id"]) {
      expect(keys).not.toContain(forbidden);
    }
  });
});

describe("TOOL_DEFINITIONS — PR2 の作成ツール (A1)", () => {
  const find = (name: string): Record<string, unknown> | undefined => defs.find((d) => d.name === name);

  it.each(CREATE_TOOLS)("%s がある", (name) => {
    expect(find(name)).toBeTruthy();
  });

  it.each(CREATE_TOOLS)("%s は readOnlyHint: false・destructiveHint: false・openWorldHint: false", (name) => {
    const def = find(name);
    expect(def ? annotationsOf(def) : null).toMatchObject({ readOnlyHint: false, destructiveHint: false, openWorldHint: false });
  });

  it.each(CREATE_TOOLS)("%s は request_id (UUID) が必須", (name) => {
    const def = find(name);
    if (!def) throw new Error(`${name} が無い`);
    const shape = (toZodObject(def.inputSchema) as unknown as { shape?: Record<string, { safeParse: (v: unknown) => { success: boolean } }> }).shape ?? {};
    const requestId = shape.request_id;
    expect(requestId).toBeTruthy();
    expect(requestId?.safeParse(undefined).success).toBe(false);
    expect(requestId?.safeParse("abc").success).toBe(false);
    expect(requestId?.safeParse("aaaaaaaa-0000-4000-8000-000000000001").success).toBe(true);
  });

  it("create_competition_result の説明文に is_best の意味 (今回の登録でベストを更新したか・同タイムは更新にしない) を書く (13.3)", () => {
    // 読み取りツールの is_best は同タイムも true なので、作成ツールの違いを AI に伝える
    const description = String(find("create_competition_result")?.description ?? "");
    for (const phrase of ["is_best", "同タイムは更新にしない"]) {
      expect({ phrase, found: description.includes(phrase) }).toEqual({ phrase, found: true });
    }
  });

  it("修正・削除のツールは PR2 ではまだ無い", () => {
    const names = defs.map((d) => String(d.name));
    expect(names.filter((n) => UPDATE_DELETE_TOOLS.includes(n))).toEqual([]);
  });
});

describe("読み取りツールの入力の上限 (仕様 4章の表。既定値 20 は read.test.ts で件数として見る)", () => {
  const find = (name: string): Record<string, unknown> => {
    const def = defs.find((d) => d.name === name);
    if (!def) throw new Error(`${name} が無い`);
    return def;
  };

  it("list_my_records は limit 50 を受け付ける", () => {
    const schema = toZodObject(find("list_my_records").inputSchema);
    expect(schema.safeParse({ limit: 50 }).success).toBe(true);
  });
});

/**
 * packages/shared/utils/mcpBridgeCode.ts — web から MCP の Worker へ渡す受け渡しコード (HMAC-SHA256)
 *
 * 仕様: docs/specs/mcp-server.md 3章「本人確認」/ 完了条件 A21
 *   web は token_hash を HMAC 署名した短命のコード (state に束縛・300秒・1回限り) にして、Worker の固定の /callback に戻す。
 *   A21: 使い回し・別の state・期限切れ・署名の改ざんをすべて拒否する。
 *   「使い回し」(1回限り) は Worker 側の状態で決まるので、apps/mcp/__tests__/worker.oauth.test.ts で確かめる。
 *
 * このテストが前提にする API (PM が指定。★ は QA が決めた細部):
 *   signMcpBridgeCode({ tokenHash, state, expiresAt }, secret): Promise<string>
 *     ★ expiresAt は Date。★ tokenHash・state・secret のどれかが空文字なら reject する (空の鍵で署名したコードは誰でも作れる)
 *     ★ 返すコードは URL にそのまま載せられる文字 (英数字と - _ .) だけ
 *   verifyMcpBridgeCode(code, { state, now }, secret)
 *     : Promise<{ ok: true; tokenHash } | { ok: false; reason: "malformed" | "bad_signature" | "state_mismatch" | "expired" }>
 *     ★ now は Date。★ 期限は expiresAt ちょうどで切れる (now < expiresAt の間だけ有効。scanner_handoffs と同じ境界)
 *     ★ どんな入力でも throw せず、ok: false を返す
 *
 * Web Crypto (crypto.subtle) は Node 20 にもあるので、モックせず実物で署名・検証する。
 * R1 (Contract 12章、2026-12-09): 中身は AES-GCM で暗号化する。関数名と返り値の形は変えない
 * (改ざん・鍵違いは復号の失敗 = bad_signature、形の崩れは malformed、state 違い・期限切れは従来どおり)。
 */
import { describe, expect, it } from "vitest";

import { signMcpBridgeCode, verifyMcpBridgeCode } from "../../utils/mcpBridgeCode";

const SECRET = "qa-bridge-secret-0123456789abcdef0123456789abcdef";
const OTHER_SECRET = "qa-bridge-secret-ffffffffffffffffffffffffffffffff";
const TOKEN_HASH = "pkce_0b5c7c1e9a3f4d2e8b6a1c3d5e7f9a1b2c3d4e5f6a7b8c9d0e1f2a3b";
const STATE = "st_9f8e7d6c5b4a39281706f5e4d3c2b1a0";
const ISSUED_AT = new Date("2026-12-09T03:00:00.000Z");
const EXPIRES_AT = new Date(ISSUED_AT.getTime() + 300_000);

async function issue(overrides: Partial<{ tokenHash: string; state: string; expiresAt: Date }> = {}, secret = SECRET) {
  return signMcpBridgeCode(
    { tokenHash: TOKEN_HASH, state: STATE, expiresAt: EXPIRES_AT, ...overrides },
    secret,
  );
}

describe("signMcpBridgeCode / verifyMcpBridgeCode — 正常系", () => {
  it("署名したコードは、同じ state・期限内・同じ鍵で検証すると tokenHash を返す", async () => {
    const code = await issue();
    await expect(verifyMcpBridgeCode(code, { state: STATE, now: ISSUED_AT }, SECRET)).resolves.toEqual({
      ok: true,
      tokenHash: TOKEN_HASH,
    });
  });

  it("コードは URL にそのまま載せられる文字だけでできている", async () => {
    const code = await issue();
    expect(code).toMatch(/^[A-Za-z0-9_.-]+$/);
    expect(encodeURIComponent(code)).toBe(code);
  });

  it("tokenHash が違えば別のコードになる (コードが tokenHash を運んでいる)", async () => {
    const a = await issue();
    const b = await issue({ tokenHash: `${TOKEN_HASH}x` });
    expect(a).not.toBe(b);
    await expect(verifyMcpBridgeCode(b, { state: STATE, now: ISSUED_AT }, SECRET)).resolves.toEqual({
      ok: true,
      tokenHash: `${TOKEN_HASH}x`,
    });
  });
});

// =============================================================================
// R1 (Contract 12章): 中身 (token_hash) は暗号化され、URL・履歴・ログに平文で出ない
//   payload は AES-GCM で暗号化し、鍵は BRIDGE_SECRET から導く。復号できるのは鍵を持つ Worker だけ
// =============================================================================
/** コードの文字列・区切りごとの部分・全体を base64url で開いた結果 (latin1 と utf8 の両方) */
function openedViews(code: string): string[] {
  const parts = [code, ...code.split(".")];
  const views: string[] = [code];
  for (const part of parts) {
    const bytes = Buffer.from(part, "base64url");
    views.push(bytes.toString("latin1"), bytes.toString("utf8"));
  }
  return views;
}

describe("R1 — 中身の暗号化", () => {
  it("コードを base64url で開いても token_hash が出てこない (区切りごとに開いても同じ)", async () => {
    const code = await issue();
    for (const view of openedViews(code)) {
      expect(view.includes(TOKEN_HASH)).toBe(false);
      // 一部 (先頭 16 字) だけでも出さない
      expect(view.includes(TOKEN_HASH.slice(0, 16))).toBe(false);
    }
  });

  it("中身を開いても JSON の形 (キー名・state・期限) が読めない", async () => {
    const code = await issue();
    for (const view of openedViews(code)) {
      expect(view.includes(STATE)).toBe(false);
      expect(/"[a-zA-Z_]+"\s*:/.test(view)).toBe(false);
      expect(view.includes(String(EXPIRES_AT.getTime()))).toBe(false);
      expect(view.includes(String(Math.floor(EXPIRES_AT.getTime() / 1000)))).toBe(false);
    }
  });

  it("同じ入力でも毎回違うコードになる (AES-GCM の IV を使い回さない)", async () => {
    const codes = await Promise.all(Array.from({ length: 5 }, () => issue()));
    expect(new Set(codes).size).toBe(5);
    for (const code of codes) {
      await expect(verifyMcpBridgeCode(code, { state: STATE, now: ISSUED_AT }, SECRET)).resolves.toEqual({
        ok: true,
        tokenHash: TOKEN_HASH,
      });
    }
  });
});

describe("期限 (300秒の短命コード)", () => {
  it("期限の 1ms 前までは有効", async () => {
    const code = await issue();
    const now = new Date(EXPIRES_AT.getTime() - 1);
    await expect(verifyMcpBridgeCode(code, { state: STATE, now }, SECRET)).resolves.toEqual({
      ok: true,
      tokenHash: TOKEN_HASH,
    });
  });

  it("期限ちょうどで expired になる", async () => {
    const code = await issue();
    await expect(verifyMcpBridgeCode(code, { state: STATE, now: EXPIRES_AT }, SECRET)).resolves.toEqual({
      ok: false,
      reason: "expired",
    });
  });

  it("期限の1秒後・1日後も expired", async () => {
    const code = await issue();
    for (const late of [1_000, 86_400_000]) {
      const now = new Date(EXPIRES_AT.getTime() + late);
      await expect(verifyMcpBridgeCode(code, { state: STATE, now }, SECRET)).resolves.toEqual({
        ok: false,
        reason: "expired",
      });
    }
  });

  it("最初から期限切れのコード (expiresAt が過去) は発行直後でも expired", async () => {
    const code = await issue({ expiresAt: new Date(ISSUED_AT.getTime() - 1_000) });
    await expect(verifyMcpBridgeCode(code, { state: STATE, now: ISSUED_AT }, SECRET)).resolves.toEqual({
      ok: false,
      reason: "expired",
    });
  });
});

describe("state への束縛", () => {
  it("別の state で検証すると state_mismatch", async () => {
    const code = await issue();
    await expect(
      verifyMcpBridgeCode(code, { state: "st_another_authorization_request", now: ISSUED_AT }, SECRET),
    ).resolves.toEqual({ ok: false, reason: "state_mismatch" });
  });

  it("state の前方一致・末尾の追加・大文字小文字の違いも state_mismatch", async () => {
    const code = await issue();
    for (const state of [STATE.slice(0, -1), `${STATE}0`, STATE.toUpperCase(), ` ${STATE}`]) {
      await expect(verifyMcpBridgeCode(code, { state, now: ISSUED_AT }, SECRET)).resolves.toEqual({
        ok: false,
        reason: "state_mismatch",
      });
    }
  });

  it("空の state で検証しても通らない", async () => {
    const code = await issue();
    const result = await verifyMcpBridgeCode(code, { state: "", now: ISSUED_AT }, SECRET);
    expect(result.ok).toBe(false);
  });
});

describe("署名の改ざん", () => {
  it("別の鍵で署名したコードは bad_signature", async () => {
    const forged = await issue({}, OTHER_SECRET);
    await expect(verifyMcpBridgeCode(forged, { state: STATE, now: ISSUED_AT }, SECRET)).resolves.toEqual({
      ok: false,
      reason: "bad_signature",
    });
  });

  it("空の鍵で検証しても通らない (BRIDGE_SECRET の設定漏れで素通りしない)", async () => {
    const code = await issue();
    const result = await verifyMcpBridgeCode(code, { state: STATE, now: ISSUED_AT }, "");
    expect(result.ok).toBe(false);
  });

  it("コードのどの1文字を書き換えても通らない (malformed か bad_signature)", async () => {
    const code = await issue();
    const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    for (let i = 0; i < code.length; i++) {
      const original = code.charAt(i);
      if (original === ".") continue; // 区切りを消すと malformed になるのは別のテストで見る
      // base64url の順の表で 32 進めると6ビットの最上位が反転する。末尾の文字でも最上位は必ずデータのビットなので、
      // 埋め草のビットだけが変わって同じバイト列にデコードされる (偽の赤になる) ことが無い
      const replacement = alphabet.charAt((alphabet.indexOf(original) + 32) % alphabet.length);
      const tampered = code.slice(0, i) + replacement + code.slice(i + 1);
      const result = await verifyMcpBridgeCode(tampered, { state: STATE, now: ISSUED_AT }, SECRET);
      expect({ position: i, result }).toEqual({
        position: i,
        result: { ok: false, reason: expect.stringMatching(/^(malformed|bad_signature)$/) },
      });
    }
  });

  it("2つの正しいコードの前半と後半をつなぎ替えても通らない", async () => {
    const a = await issue();
    const b = await issue({ tokenHash: "pkce_attacker_controlled_token_hash" });
    const cut = Math.floor(a.length / 2);
    for (const spliced of [a.slice(0, cut) + b.slice(cut), b.slice(0, cut) + a.slice(cut)]) {
      if (spliced === a || spliced === b) continue;
      const result = await verifyMcpBridgeCode(spliced, { state: STATE, now: ISSUED_AT }, SECRET);
      expect(result.ok).toBe(false);
    }
  });
});

describe("形の崩れたコード (throw せず malformed か bad_signature を返す)", () => {
  const cases: Array<[string, string]> = [
    ["空文字", ""],
    ["区切りなし", "abcdef"],
    ["区切りだけ", "."],
    ["区切りが多い", "a.b.c.d"],
    ["base64url でない文字", "あいう.えお"],
    ["JSON でない中身", "bm90LWpzb24.c2ln"],
    ["空白", "   "],
    ["とても長い文字列", "A".repeat(20_000)],
  ];
  it.each(cases)("%s は ok: false", async (_label, code) => {
    const result = await verifyMcpBridgeCode(code, { state: STATE, now: ISSUED_AT }, SECRET);
    expect(result).toEqual({ ok: false, reason: expect.stringMatching(/^(malformed|bad_signature)$/) });
  });

  it("空文字は malformed", async () => {
    await expect(verifyMcpBridgeCode("", { state: STATE, now: ISSUED_AT }, SECRET)).resolves.toEqual({
      ok: false,
      reason: "malformed",
    });
  });
});

describe("発行側のガード", () => {
  it("鍵が空文字なら署名しない (reject)", async () => {
    await expect(issue({}, "")).rejects.toThrow();
  });

  it("tokenHash が空文字なら署名しない", async () => {
    await expect(issue({ tokenHash: "" })).rejects.toThrow();
  });

  it("state が空文字なら署名しない", async () => {
    await expect(issue({ state: "" })).rejects.toThrow();
  });

  it("expiresAt が不正な日付なら署名しない", async () => {
    await expect(issue({ expiresAt: new Date("invalid") })).rejects.toThrow();
  });
});

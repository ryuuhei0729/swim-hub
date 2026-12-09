/**
 * apps/web/lib/mcp/issueBridgeCode.ts — /{locale}/mcp/authorize の発行処理の本体
 *
 * 仕様: docs/specs/mcp-server.md 3章「本人確認」/ 完了条件 A21
 *   web は service_role の auth.admin.generateLink({ type: 'magiclink' }) で token_hash を作り、
 *   HMAC 署名した短命のコード (state に束縛・300秒・1回限り) にして、Worker の固定の /callback に戻す
 *   (open redirect を防ぐため戻り先は固定)。クライアント名を query で受け取らない。
 *
 * ルート (page / route handler) は、ログイン済みの本人と query の state をこの関数に渡して、返った URL へ
 * redirect するだけにする (PM 指定)。未ログイン時にログインへ送る動き・画面のエラー表示は Phase B でブラウザ操作で見る。
 *
 * このテストが前提にする API (QA が決めた。Developer と合わせる):
 *   issueBridgeCode(
 *     input: { user: { id: string; email: string | null | undefined }; state: string | null | undefined; now: Date },
 *     deps:  { admin: SupabaseClient (service_role); secret: string; callbackUrl: string },
 *   ): Promise<{ ok: true; redirectTo: string } | { ok: false; reason: "invalid_state" | "no_email" | "link_failed" }>
 *   - user はサーバー側のセッションから取った本人。email は generateLink に渡す
 *   - redirectTo は callbackUrl に code と state だけを付けた URL
 *   - コードは packages/shared/utils/mcpBridgeCode.ts の signMcpBridgeCode で作り、期限は now + 300秒
 *   - 失敗の結果に Supabase のエラー文・token_hash を含めない
 *
 * コードの検証には本物の verifyMcpBridgeCode を使う (テストの中で署名を書き直さない)。
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { verifyMcpBridgeCode } from "@apps/shared/utils/mcpBridgeCode";
import { issueBridgeCode } from "@/lib/mcp/issueBridgeCode";

const SECRET = "qa-web-bridge-secret-0123456789abcdef0123456789";
const CALLBACK_URL = "https://mcp.swim-hub.app/callback";
const USER = { id: "8b0f1e2a-3c4d-4e5f-8a9b-0c1d2e3f4a5b", email: "swimmer@example.test" };
const STATE = "st_4c3b2a1908f7e6d5c4b3a29180f7e6d5";
const NOW = new Date("2026-12-09T03:00:00.000Z");
const HASHED_TOKEN = "f3a9c1d2e4b5a6978877665544332211aabbccddeeff00112233445566778899";

type GenerateLinkResult = { data: unknown; error: unknown };

function makeAdmin(result: GenerateLinkResult | (() => Promise<GenerateLinkResult>)) {
  const generateLink = vi.fn(typeof result === "function" ? result : async () => result);
  const admin = { auth: { admin: { generateLink } } } as unknown as SupabaseClient;
  return { admin, generateLink };
}

function linkOk(overrides: { hashed_token?: unknown; userId?: string } = {}): GenerateLinkResult {
  return {
    data: {
      properties: {
        action_link: `https://project.supabase.co/auth/v1/verify?token=${HASHED_TOKEN}&type=magiclink`,
        email_otp: "123456",
        hashed_token: "hashed_token" in overrides ? overrides.hashed_token : HASHED_TOKEN,
        redirect_to: "https://swim-hub.app",
        verification_type: "magiclink",
      },
      user: { id: overrides.userId ?? USER.id, email: USER.email },
    },
    error: null,
  };
}

async function run(
  input: Partial<{ user: { id: string; email: string | null | undefined }; state: string | null | undefined; now: Date }> = {},
  deps: Partial<{ admin: SupabaseClient; secret: string; callbackUrl: string }> = {},
) {
  const { admin, generateLink } = makeAdmin(linkOk());
  const result = await issueBridgeCode(
    { user: USER, state: STATE, now: NOW, ...input },
    { admin, secret: SECRET, callbackUrl: CALLBACK_URL, ...deps },
  );
  return { result, generateLink };
}

function expectOk(result: Awaited<ReturnType<typeof issueBridgeCode>>): string {
  if (!result.ok) throw new Error(`ok: true を期待したが ${JSON.stringify(result)}`);
  return result.redirectTo;
}

describe("issueBridgeCode — 発行と戻り先", () => {
  it("generateLink を本人のメールで magiclink として1回だけ呼ぶ", async () => {
    const { generateLink } = await run();
    expect(generateLink).toHaveBeenCalledTimes(1);
    expect(generateLink).toHaveBeenCalledWith(expect.objectContaining({ type: "magiclink", email: USER.email }));
  });

  it("戻り先は固定の callbackUrl で、query は code と state だけ", async () => {
    const { result } = await run();
    const url = new URL(expectOk(result));
    expect(`${url.origin}${url.pathname}`).toBe(CALLBACK_URL);
    expect([...url.searchParams.keys()].sort()).toEqual(["code", "state"]);
    expect(url.searchParams.get("state")).toBe(STATE);
    expect(url.hash).toBe("");
  });

  it("code は state に束縛され、検証すると generateLink の hashed_token を返す", async () => {
    const { result } = await run();
    const url = new URL(expectOk(result));
    const code = url.searchParams.get("code") ?? "";
    await expect(verifyMcpBridgeCode(code, { state: STATE, now: NOW }, SECRET)).resolves.toEqual({
      ok: true,
      tokenHash: HASHED_TOKEN,
    });
    await expect(
      verifyMcpBridgeCode(code, { state: "st_other", now: NOW }, SECRET),
    ).resolves.toEqual({ ok: false, reason: "state_mismatch" });
  });

  it("code の期限は発行から 300秒 (299.999秒後は有効、300秒後は期限切れ)", async () => {
    const { result } = await run();
    const code = new URL(expectOk(result)).searchParams.get("code") ?? "";
    await expect(
      verifyMcpBridgeCode(code, { state: STATE, now: new Date(NOW.getTime() + 299_999) }, SECRET),
    ).resolves.toEqual({ ok: true, tokenHash: HASHED_TOKEN });
    await expect(
      verifyMcpBridgeCode(code, { state: STATE, now: new Date(NOW.getTime() + 300_000) }, SECRET),
    ).resolves.toEqual({ ok: false, reason: "expired" });
  });

  it("R1: 戻り先の URL (コードを base64url で開いたものを含む) に token_hash が平文で出ない", async () => {
    const { result } = await run();
    const redirectTo = expectOk(result);
    const code = new URL(redirectTo).searchParams.get("code") ?? "";
    const views = [redirectTo, decodeURIComponent(redirectTo), ...[code, ...code.split(".")].flatMap((p) => {
      const bytes = Buffer.from(p, "base64url");
      return [bytes.toString("latin1"), bytes.toString("utf8")];
    })];
    for (const view of views) expect(view.includes(HASHED_TOKEN.slice(0, 16))).toBe(false);
  });

  it("state に & や URL を混ぜても、戻り先のホスト・パス・query の個数は変わらない (open redirect にならない)", async () => {
    const nasty = "x&code=forged&redirect_uri=https://evil.example/steal#frag";
    const { result } = await run({ state: nasty });
    const url = new URL(expectOk(result));
    expect(url.origin).toBe("https://mcp.swim-hub.app");
    expect(url.pathname).toBe("/callback");
    expect(url.searchParams.getAll("code")).toHaveLength(1);
    expect(url.searchParams.get("code")).not.toBe("forged");
    expect(url.searchParams.get("state")).toBe(nasty);
    expect(url.searchParams.has("redirect_uri")).toBe(false);
    expect(url.hash).toBe("");
  });
});

describe("issueBridgeCode — state の検証 (generateLink を呼ぶ前に止める)", () => {
  it.each([
    ["null", null],
    ["undefined", undefined],
    ["空文字", ""],
    ["空白だけ", "   "],
  ])("state が %s なら invalid_state で、generateLink を呼ばない", async (_label, state) => {
    const { result, generateLink } = await run({ state });
    expect(result).toEqual({ ok: false, reason: "invalid_state" });
    expect(generateLink).not.toHaveBeenCalled();
  });
});

describe("issueBridgeCode — 本人のメールが無い", () => {
  it.each([
    ["null", null],
    ["undefined", undefined],
    ["空文字", ""],
  ])("email が %s なら no_email で、generateLink を呼ばない", async (_label, email) => {
    const { result, generateLink } = await run({ user: { id: USER.id, email } });
    expect(result).toEqual({ ok: false, reason: "no_email" });
    expect(generateLink).not.toHaveBeenCalled();
  });
});

describe("issueBridgeCode — generateLink の失敗 (エラー文を外に出さない)", () => {
  const RAW_ERROR = "Database error finding user: relation auth.users does not exist";

  it("error が返れば link_failed で、結果に Supabase のエラー文を含めない", async () => {
    const { admin } = makeAdmin({ data: { properties: null, user: null }, error: { message: RAW_ERROR, status: 500 } });
    const result = await issueBridgeCode(
      { user: USER, state: STATE, now: NOW },
      { admin, secret: SECRET, callbackUrl: CALLBACK_URL },
    );
    expect(result).toEqual({ ok: false, reason: "link_failed" });
    expect(JSON.stringify(result).includes("Database error")).toBe(false);
  });

  it("generateLink が throw しても link_failed を返す (throw しない)", async () => {
    const { admin } = makeAdmin(async () => {
      throw new TypeError("fetch failed");
    });
    await expect(
      issueBridgeCode({ user: USER, state: STATE, now: NOW }, { admin, secret: SECRET, callbackUrl: CALLBACK_URL }),
    ).resolves.toEqual({ ok: false, reason: "link_failed" });
  });

  it.each([
    ["無い", undefined],
    ["空文字", ""],
    ["文字列でない", 12345],
  ])("hashed_token が %s なら link_failed", async (_label, hashed) => {
    const { admin } = makeAdmin(linkOk({ hashed_token: hashed }));
    await expect(
      issueBridgeCode({ user: USER, state: STATE, now: NOW }, { admin, secret: SECRET, callbackUrl: CALLBACK_URL }),
    ).resolves.toEqual({ ok: false, reason: "link_failed" });
  });

  it("generateLink が返したユーザーがログイン中の本人と違えば link_failed (他人のセッションを作らない)", async () => {
    const { admin } = makeAdmin(linkOk({ userId: "00000000-0000-4000-a000-00000000dead" }));
    await expect(
      issueBridgeCode({ user: USER, state: STATE, now: NOW }, { admin, secret: SECRET, callbackUrl: CALLBACK_URL }),
    ).resolves.toEqual({ ok: false, reason: "link_failed" });
  });
});

describe("issueBridgeCode — 署名の鍵が無い", () => {
  it("secret が空なら発行せず、generateLink も呼ばない (reject か ok: false)", async () => {
    const { admin, generateLink } = makeAdmin(linkOk());
    let outcome: unknown;
    try {
      outcome = await issueBridgeCode(
        { user: USER, state: STATE, now: NOW },
        { admin, secret: "", callbackUrl: CALLBACK_URL },
      );
    } catch {
      outcome = "rejected";
    }
    expect(outcome === "rejected" || (outcome as { ok?: unknown }).ok === false).toBe(true);
    expect(generateLink).not.toHaveBeenCalled();
  });
});

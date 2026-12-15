/**
 * joinTeam (サーバーアクション) — 参加のエラーを表示言語の文言で返す
 * (Sprint Contract v2 D9、2026-12-14)
 *
 * 参加 RPC は code を返し、shared の join() はそれを UserFacingError の code にする。
 * サーバーアクションは表示言語 (getLocale) の messages の errors.userFacing.<code> で文言を返す。
 * 以前は RPC の日本語の error がそのまま英語などの画面に出ていた。
 *
 * next-intl/server の getLocale / getTranslations は、本物の messages で作った翻訳関数を返すモックにする
 * (手書きの訳文は持たない)。期待値も messages の JSON から取る。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createTranslator } from "next-intl";
import enMessages from "@apps/shared/messages/en.json";
import jaMessages from "@apps/shared/messages/ja.json";
import { UserFacingError } from "@apps/shared/utils/userFacingError";

const mocks = vi.hoisted(() => ({
  locale: "en" as "en" | "ja",
  join: vi.fn(),
}));

const MESSAGES = { en: enMessages, ja: jaMessages } as const;

vi.mock("next-intl/server", () => ({
  getLocale: async () => mocks.locale,
  getTranslations: async (opts: { locale?: string; namespace?: string } | string) => {
    const namespace = typeof opts === "string" ? opts : opts.namespace;
    const locale = (typeof opts === "string" ? mocks.locale : (opts.locale ?? mocks.locale)) as "en" | "ja";
    return createTranslator({ locale, messages: MESSAGES[locale], namespace: namespace as never });
  },
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  after: vi.fn(),
}));
vi.mock("@/lib/supabase-server-auth", () => ({
  createAuthenticatedServerClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: "user-1" } } }) },
  }),
}));
vi.mock("@apps/shared/api/teams/members", () => ({
  TeamMembersAPI: class {
    join = mocks.join;
  },
}));

import { joinTeam } from "@/app/[locale]/(authenticated)/teams/_actions/actions";

function userFacing(locale: "en" | "ja", code: string): string {
  const errors = (MESSAGES[locale] as unknown as { errors?: { userFacing?: Record<string, string> } }).errors;
  const value = errors?.userFacing?.[code];
  expect(typeof value, `errors.userFacing.${code} が ${locale}.json に無い`).toBe("string");
  return value as string;
}

beforeEach(() => {
  mocks.locale = "en";
  mocks.join.mockReset();
});

describe("joinTeam のエラーの言語 (v2 D9)", () => {
  it.each(["invalidInviteCode", "alreadyMember", "alreadyPending"])(
    "英語の画面では、%s を英語の文言で返す (日本語の error を出さない)",
    async (code) => {
      mocks.join.mockRejectedValue(new UserFacingError("日本語の既定文言", code as never));
      const result = await joinTeam("CODE");
      expect(result.success).toBe(false);
      expect(result.error).toBe(userFacing("en", code));
      expect(result.error).not.toContain("日本語");
    },
  );

  it("日本語の画面では日本語の文言で返す", async () => {
    mocks.locale = "ja";
    mocks.join.mockRejectedValue(new UserFacingError("既に参加申請中です。承認をお待ちください", "alreadyPending"));
    const result = await joinTeam("CODE");
    expect(result.error).toBe(userFacing("ja", "alreadyPending"));
  });

  it("対照: 生のエラー (DB の詳細など) は今までどおり teams.actions.joinFailed に畳む", async () => {
    mocks.join.mockRejectedValue(new Error('relation "team_memberships" secret'));
    const result = await joinTeam("CODE");
    expect(result.error).toBe((enMessages as unknown as { teams: { actions: { joinFailed: string } } }).teams.actions.joinFailed);
  });

  // PM 裁定 (2026-12-14): モーダルは result.error をそのまま出すので、ここで生の DB メッセージを返さないことを固定する
  it.each([
    [
      "RPC の呼び出し自体の失敗 (PostgrestError の形。Error のインスタンスではない)",
      { code: "42501", message: 'permission denied for function request_join_team', details: "secret detail", hint: "secret hint" },
    ],
    ["文字列の例外", 'relation "team_memberships" does not exist'],
    ["未知のコードの UserFacingError ではない、素のオブジェクト", { message: "column users.secret does not exist" }],
  ])("%s は、生のメッセージを返さず teams.actions.joinFailed に畳む", async (_label, thrown) => {
    mocks.join.mockRejectedValue(thrown);
    const result = await joinTeam("CODE");
    const joinFailed = (enMessages as unknown as { teams: { actions: { joinFailed: string } } }).teams.actions.joinFailed;
    expect(result.success).toBe(false);
    expect(result.error).toBe(joinFailed);
    expect(result.error).not.toMatch(/permission denied|relation|column|secret/);
  });

  it("コードの無い UserFacingError (表示してよい既定文言) は、その文言を返す", async () => {
    mocks.join.mockRejectedValue(new UserFacingError("表示してよい既定文言"));
    const result = await joinTeam("CODE");
    expect(result.error).toBe("表示してよい既定文言");
  });
});


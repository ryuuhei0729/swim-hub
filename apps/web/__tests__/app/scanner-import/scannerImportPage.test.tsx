/**
 * app/[locale]/(authenticated)/scanner-import/[handoffId]/page.tsx — 取り込みの受信ページ (Server)
 *
 * 仕様: docs/specs/scanner-handoff.md §2 W7 / §3、付録 A-2
 * 成功条件: 28 / 46 / 47 / 50
 *
 * 前提 (★ は QA が決めた名前・形):
 *   page の props: { params: Promise<{ locale: string; handoffId: string }> }
 *   状態: createAuthenticatedServerClient() の rpc("get_scanner_handoff_status", { p_id })。ok 以外は §3 の文言を出し、行を読まない
 *   other_account: 今ログイン中のアカウント (getServerUser().email) と「ログアウトして別のアカウントでログイン」
 *   ok: scanner_handoffs の行を読み parseScannerHandoffPayload。不正なら「形式が不正」
 *   ★ ok で形が正しければ _client/ScannerImportClient (default export) に
 *     { handoffId, payload, createdAt, adminTeams: Array<{ id: string; name: string }> } を渡す
 *     (adminTeams は自分が承認済み・現役の管理者のチーム)
 * 文言は §3 の要旨の一部で照合する。ScannerImportClient はモックする (中身は ScannerImportClient.test.tsx)。
 */

import React from "react";
import { createTranslator } from "next-intl";
import { renderWithI18n as render, screen, waitFor, fireEvent } from "@/__tests__/helpers/teamQueryTestUtils";
import { beforeEach, describe, expect, it, vi } from "vitest";
import jaMessages from "@apps/shared/messages/ja.json";
import { buildAuthContext } from "@/__tests__/utils/authContext";
import { createTableFake } from "./supabaseTableFake";

const mocks = vi.hoisted(() => ({
  createAuthenticatedServerClient: vi.fn(),
  getServerUser: vi.fn(),
  clientProps: [] as Array<Record<string, unknown>>,
}));

vi.mock("@/lib/supabase-server-auth", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  createAuthenticatedServerClient: mocks.createAuthenticatedServerClient,
  getServerUser: mocks.getServerUser,
}));
vi.mock("@/lib/supabase-server", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  getServerUser: mocks.getServerUser,
}));
vi.mock("next-intl/server", () => ({
  getLocale: vi.fn(async () => "ja"),
  getTranslations: vi.fn(async (arg?: string | { namespace?: string }) => {
    const namespace = typeof arg === "string" ? arg : arg?.namespace;
    return createTranslator({ locale: "ja", messages: jaMessages, namespace: namespace as never });
  }),
}));
vi.mock("@/contexts/AuthProvider");
vi.mock("@/contexts");
vi.mock("@/i18n/navigation");
vi.mock("../../../app/[locale]/(authenticated)/scanner-import/[handoffId]/_client/ScannerImportClient", () => ({
  default: (props: Record<string, unknown>) => {
    mocks.clientProps.push(props);
    return React.createElement("div", { "data-testid": "scanner-import-client" });
  },
}));

import { useAuth } from "@/contexts/AuthProvider";
import { useAuth as useAuthBarrel } from "@/contexts";
import { useRouter } from "@/i18n/navigation";

const H = "8f5b8c2e-1a2b-4c3d-9e8f-0123456789ab";

const row = (menu: Record<string, unknown> = {}) => ({
  id: H,
  user_id: "user-1",
  created_at: "2026-12-05T15:30:00+00:00",
  expires_at: "2026-12-06T15:30:00+00:00",
  consumed_at: null,
  consumed_practice_id: null,
  menu: { distance: 100, repCount: 6, setCount: 3, circle: 90, description: "6x3x100", ...menu },
  swimmers: [{ no: 1, name: "山田", style: "fr", times: [60.1, null] }],
});

function setup(status: string, opts: { row?: unknown; teams?: unknown[] } = {}) {
  const fake = createTableFake({
    tables: {
      scanner_handoffs: opts.row === undefined ? [row()] : opts.row === null ? [] : [opts.row],
      team_memberships: opts.teams ?? [
        { team_id: "team-1", user_id: "user-1", role: "admin", status: "approved", is_active: true, teams: { id: "team-1", name: "QA高校水泳部" } },
      ],
    },
    rpc: { get_scanner_handoff_status: { data: status, error: null } },
  });
  mocks.createAuthenticatedServerClient.mockResolvedValue(fake.supabase);
  return fake;
}

async function renderPage() {
  const mod = await import("../../../app/[locale]/(authenticated)/scanner-import/[handoffId]/page");
  const Page = mod.default as unknown as (p: { params: Promise<{ locale: string; handoffId: string }> }) => Promise<React.ReactElement>;
  const tree = await Page({ params: Promise.resolve({ locale: "ja", handoffId: H }) });
  return render(tree);
}

const pageText = () => document.body.textContent ?? "";

beforeEach(() => {
  mocks.clientProps.length = 0;
  mocks.getServerUser.mockResolvedValue({ id: "user-1", email: "taro@example.com" });
  const auth = buildAuthContext({ user: { id: "user-1", email: "taro@example.com" } });
  vi.mocked(useAuth).mockReturnValue(auth);
  vi.mocked(useAuthBarrel).mockReturnValue(auth);
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("状態が ok 以外は §3 の文言を出し、行を読まない (成功条件 28)", () => {
  it.each([
    ["not_found", /見つかりません/],
    ["expired", /期限/],
    ["consumed", /すでに練習ログに保存されています/],
    ["other_account", /別のアカウント/],
  ])("%s", async (status, message) => {
    const fake = setup(status);
    await renderPage();
    expect(fake.rpcCalls("get_scanner_handoff_status")).toEqual([{ p_id: H }]);
    expect(pageText()).toMatch(message);
    expect(fake.readTables).not.toContain("scanner_handoffs");
    expect(screen.queryByTestId("scanner-import-client")).toBeNull();
  });
});

describe("other_account (成功条件 46)", () => {
  it("今ログイン中のアカウント (メール) と「ログアウトして別のアカウントでログイン」を出す", async () => {
    setup("other_account");
    await renderPage();
    expect(pageText()).toContain("taro@example.com");
    expect(screen.getByRole("button", { name: /ログアウト/ })).toBeInTheDocument();
  });

  it("ログアウトすると、ログイン後に同じ取り込み画面へ戻れる redirect_to 付きでログインへ送る", async () => {
    setup("other_account");
    const signOut = vi.fn(async () => ({ error: null }));
    const auth = buildAuthContext({ user: { id: "user-1", email: "taro@example.com" }, signOut });
    vi.mocked(useAuth).mockReturnValue(auth);
    vi.mocked(useAuthBarrel).mockReturnValue(auth);
    await renderPage();

    fireEvent.click(screen.getByRole("button", { name: /ログアウト/ }));
    await waitFor(() => expect(signOut).toHaveBeenCalled());
    const router = useRouter();
    await waitFor(() => {
      const targets = JSON.stringify([
        ...vi.mocked(router.push).mock.calls,
        ...vi.mocked(router.replace).mock.calls,
        window.location.href,
      ]);
      expect(decodeURIComponent(targets)).toMatch(new RegExp(`login\\?redirect_to=/ja/scanner-import/${H}`));
    });
  });
});

describe("ok", () => {
  it("形が正しければ ScannerImportClient に handoffId・payload・createdAt・管理者のチームを渡す", async () => {
    setup("ok");
    await renderPage();
    expect(screen.getByTestId("scanner-import-client")).toBeInTheDocument();
    const props = mocks.clientProps[mocks.clientProps.length - 1]!;
    expect(props.handoffId).toBe(H);
    expect(props.createdAt).toBe("2026-12-05T15:30:00+00:00");
    const payload = props.payload as { menu: unknown; swimmers: Array<{ style: string }> };
    expect(payload.menu).toEqual({ distance: 100, repCount: 6, setCount: 3, circle: 90, description: "6x3x100" });
    expect(payload.swimmers[0]!.style).toBe("Fr");
    expect(props.adminTeams).toEqual([{ id: "team-1", name: "QA高校水泳部" }]);
  });

  it("管理者のチームが無ければ adminTeams は空 (案内はクライアントが出す)", async () => {
    setup("ok", { teams: [] });
    await renderPage();
    expect(mocks.clientProps[mocks.clientProps.length - 1]!.adminTeams).toEqual([]);
  });

  it("形が不正 (distance 4001) なら「形式が不正」を出し、クライアントを出さない (成功条件 50)", async () => {
    setup("ok", { row: row({ distance: 4001 }) });
    await renderPage();
    expect(pageText()).toMatch(/形式が不正/);
    expect(screen.queryByTestId("scanner-import-client")).toBeNull();
  });
});

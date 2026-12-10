/**
 * アカウント設定の「AI と連携」タブ — 完了条件 A30 (web、PR3b)
 *
 * 仕様: docs/specs/mcp-server.md 15.3 (案 A: アプリごとのカードと「解除」ボタン、頭文字のアイコン、解除の確認に「登録済みの記録は消えない」)・15.8 の「web の画面」
 *   - 一覧・空・読み込み中・エラー (再試行)・解除の確認 (アプリ名と「登録済みの記録は消えない」)
 *   - 解除の後は一覧から外す。説明ページ /ai へのリンク
 *   - Worker は Server Action からサーバー側で呼ぶ (ここでは Server Action を差し替える。サーバー側は mcpGrantsActions.test.ts)
 *
 * 文言は本物の messages (ja・en) から取る。
 * ★ 置き場所と名前は Developer の実装に合わせた: components/settings/AiConnectionsSettings.tsx (default export・props なし)、
 *   文言は settings.aiConnections、タブは account.web.rows.ai / sections.ai
 */
import React from "react";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { createTranslator } from "next-intl";
import { describe, expect, it, vi, beforeEach } from "vitest";
import jaMessages from "@apps/shared/messages/ja.json";
import enMessages from "@apps/shared/messages/en.json";
import { formatDate } from "@apps/shared/utils/date";
import { renderWithI18n } from "@/__tests__/utils/render";

const actions = vi.hoisted(() => ({
  listMcpGrantsAction: vi.fn(),
  revokeMcpGrantAction: vi.fn(),
}));

vi.mock("@/app/[locale]/(authenticated)/account/_actions/mcpGrants", () => actions);
vi.mock("@/i18n/navigation");

import AiConnectionsSettings from "@/components/settings/AiConnectionsSettings";
import AccountMenu from "@/app/[locale]/(authenticated)/account/_components/AccountMenu";

const t = createTranslator({ locale: "ja", messages: jaMessages, namespace: "settings.aiConnections" });
const tEn = createTranslator({ locale: "en", messages: enMessages, namespace: "settings.aiConnections" });

// 日付は UTC の昼にする (開発機の JST と CI の UTC で同じ日になる)
const CLAUDE = { id: "VmXYnA_viusvZ7QT", client_name: "Claude", created_at: "2026-12-05T03:00:00.000Z" };
const CHATGPT = { id: "Kn5nq4c-RGQsnUNY", client_name: "ChatGPT", created_at: "2026-12-01T03:00:00.000Z" };
const UNNAMED = { id: "AbCdEfGhIjKlMnOp", client_name: null, created_at: "2026-11-20T03:00:00.000Z" };

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

beforeEach(() => {
  actions.listMcpGrantsAction.mockResolvedValue({ ok: true, grants: [CLAUDE, CHATGPT] });
  actions.revokeMcpGrantAction.mockResolvedValue({ ok: true });
});

async function renderList(locale: "ja" | "en" = "ja") {
  renderWithI18n(<AiConnectionsSettings />, { locale });
  await screen.findByText("Claude");
}

function disconnectButtonOf(name: string) {
  return screen.getByRole("button", { name: t("disconnectAria", { name }) });
}

describe("A30 — 状態の描画", () => {
  it("読み込み中は読み込み中の表示 (role=status) を出し、一覧も空の文も出さない", async () => {
    const pending = deferred<unknown>();
    actions.listMcpGrantsAction.mockReturnValue(pending.promise);
    renderWithI18n(<AiConnectionsSettings />);
    expect(screen.getByRole("status")).toBeInTheDocument();
    expect(screen.queryByText(t("empty.title"))).toBeNull();
    expect(screen.queryByText(t("loadError"))).toBeNull();
    await act(async () => pending.resolve({ ok: true, grants: [] }));
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("一覧: アプリの名前・頭文字・連携した日・解除のボタンを、受け取った順に出す", async () => {
    await renderList();
    const items = screen.getAllByRole("listitem");
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent("Claude");
    expect(items[1]).toHaveTextContent("ChatGPT");
    expect(within(items[0]!).getByText("C")).toBeInTheDocument();
    expect(items[0]).toHaveTextContent(t("connectedOn", { date: formatDate(CLAUDE.created_at, "numeric", "ja") }));
    expect(items[1]).toHaveTextContent(t("connectedOn", { date: formatDate(CHATGPT.created_at, "numeric", "ja") }));
    expect(disconnectButtonOf("Claude")).toBeEnabled();
    expect(disconnectButtonOf("ChatGPT")).toBeEnabled();
  });

  it("名前が無い (client_name が null) 連携は「AI アプリ」と出し、解除できる", async () => {
    actions.listMcpGrantsAction.mockResolvedValue({ ok: true, grants: [UNNAMED] });
    renderWithI18n(<AiConnectionsSettings />);
    const item = await screen.findByRole("listitem");
    expect(item).toHaveTextContent(t("unknownApp"));
    expect(screen.getByRole("button", { name: t("disconnectAria", { name: t("unknownApp") }) })).toBeEnabled();
  });

  it("一覧があるときも、説明ページ /ai へのリンクがある", async () => {
    await renderList();
    expect(screen.getAllByRole("link").some((a) => a.getAttribute("href") === "/ai")).toBe(true);
  });

  it("空: 連携が無ければ空の文と、つなぎ方 (/ai) へのリンクを出す", async () => {
    actions.listMcpGrantsAction.mockResolvedValue({ ok: true, grants: [] });
    renderWithI18n(<AiConnectionsSettings />);
    expect(await screen.findByText(t("empty.title"))).toBeInTheDocument();
    expect(screen.queryAllByRole("listitem")).toHaveLength(0);
    expect(screen.getByRole("link", { name: t("empty.link") })).toHaveAttribute("href", "/ai");
  });

  it.each([
    ["失敗 (failed)", { ok: false, reason: "failed" }],
    ["ログインし直しが要る (unauthorized)", { ok: false, reason: "unauthorized" }],
    ["未設定 (not_configured)", { ok: false, reason: "not_configured" }],
  ])("エラー: 一覧が %s なら、エラーの文と再試行を出す", async (_label, result) => {
    actions.listMcpGrantsAction.mockResolvedValue(result);
    renderWithI18n(<AiConnectionsSettings />);
    expect(await screen.findByText(t("loadError"))).toBeInTheDocument();
    expect(screen.getByRole("button", { name: t("retry") })).toBeInTheDocument();
    expect(screen.queryAllByRole("listitem")).toHaveLength(0);
  });

  it("エラー: Server Action が例外でも、エラーの文を出す (読み込み中のまま止まらない)", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    actions.listMcpGrantsAction.mockRejectedValue(new Error("network"));
    renderWithI18n(<AiConnectionsSettings />);
    expect(await screen.findByText(t("loadError"))).toBeInTheDocument();
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("再試行を押すと、もう一度読み込み、成功すれば一覧を出す", async () => {
    actions.listMcpGrantsAction.mockResolvedValueOnce({ ok: false, reason: "failed" });
    renderWithI18n(<AiConnectionsSettings />);
    fireEvent.click(await screen.findByRole("button", { name: t("retry") }));
    expect(await screen.findByText("Claude")).toBeInTheDocument();
    expect(actions.listMcpGrantsAction).toHaveBeenCalledTimes(2);
    expect(screen.queryByText(t("loadError"))).toBeNull();
  });

  // 15.8.2: カードの中は「使い方」のリンクだけ (見出しと説明はタブが出す)
  it("英語 (en) でも描画できる (使い方のリンクと解除のボタンが英語)", async () => {
    await renderList("en");
    expect(screen.getByRole("link", { name: tEn("usage") })).toHaveAttribute("href", "/ai");
    expect(screen.getByRole("button", { name: tEn("disconnectAria", { name: "Claude" }) })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: tEn("disconnectAria", { name: "ChatGPT" }) })).toHaveTextContent(tEn("disconnect"));
  });

  // 15.8.2 (QA の Low): Claude と ChatGPT が同じ「C」で、色だけで見分けることにならない
  it("頭文字のアイコン: Claude は「C」、ChatGPT は「G」、名前の無い連携は「?」", async () => {
    actions.listMcpGrantsAction.mockResolvedValue({ ok: true, grants: [CLAUDE, CHATGPT, UNNAMED] });
    await renderList();
    const icons = screen.getAllByRole("listitem").map((item) => item.querySelector('[aria-hidden="true"]')?.textContent);
    expect(icons).toEqual(["C", "G", "?"]);
  });
});

describe("A30 — 解除", () => {
  it("解除のボタンでは、まだ解除せず、アプリ名と「登録済みの記録は消えない」を書いた確認を出す", async () => {
    await renderList();
    fireEvent.click(disconnectButtonOf("Claude"));
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent(t("confirm.message", { name: "Claude" }));
    expect(dialog).toHaveTextContent("登録済みの記録は消えません");
    expect(actions.revokeMcpGrantAction).not.toHaveBeenCalled();
  });

  it("確認でキャンセルすると解除せず、一覧に残る", async () => {
    await renderList();
    fireEvent.click(disconnectButtonOf("Claude"));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: jaMessages.common.cancel }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(actions.revokeMcpGrantAction).not.toHaveBeenCalled();
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
  });

  it("確認で解除すると、その連携の id だけを Server Action に渡し、一覧から外す (他のアプリは残る)", async () => {
    await renderList();
    fireEvent.click(disconnectButtonOf("Claude"));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: t("confirm.confirm") }));
    await waitFor(() => expect(screen.queryByText("Claude")).toBeNull());
    expect(actions.revokeMcpGrantAction).toHaveBeenCalledTimes(1);
    expect(actions.revokeMcpGrantAction).toHaveBeenCalledWith(CLAUDE.id);
    const items = screen.getAllByRole("listitem");
    expect(items).toHaveLength(1);
    expect(items[0]).toHaveTextContent("ChatGPT");
  });

  // 15.8.1 の 6: 本人の一覧に無い (= 別の端末などで解除済み) なら、解除できたものとして一覧から外す
  it("解除が not_found (すでに解除済み) なら、エラーを出さずに一覧から外す", async () => {
    actions.revokeMcpGrantAction.mockResolvedValue({ ok: false, reason: "not_found" });
    await renderList();
    fireEvent.click(disconnectButtonOf("Claude"));
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: t("confirm.confirm") }));
    await waitFor(() => expect(screen.queryByText("Claude")).toBeNull());
    expect(actions.revokeMcpGrantAction).toHaveBeenCalledWith(CLAUDE.id);
    expect(screen.queryByText(t("revokeError"))).toBeNull();
    const items = screen.getAllByRole("listitem");
    expect(items).toHaveLength(1);
    expect(items[0]).toHaveTextContent("ChatGPT");
  });

  it("最後の1つを解除すると、空の文になる", async () => {
    actions.listMcpGrantsAction.mockResolvedValue({ ok: true, grants: [CLAUDE] });
    await renderList();
    fireEvent.click(disconnectButtonOf("Claude"));
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: t("confirm.confirm") }));
    expect(await screen.findByText(t("empty.title"))).toBeInTheDocument();
  });

  it.each([
    ["失敗 (failed)", () => Promise.resolve({ ok: false, reason: "failed" })],
    ["ログインし直しが要る (unauthorized)", () => Promise.resolve({ ok: false, reason: "unauthorized" })],
    ["例外", () => Promise.reject(new Error("network"))],
  ] as Array<[string, () => Promise<unknown>]>)("解除が %s なら一覧に残し、解除できなかったことを出す", async (_label, make) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    actions.revokeMcpGrantAction.mockImplementation(make);
    await renderList();
    fireEvent.click(disconnectButtonOf("Claude"));
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: t("confirm.confirm") }));
    expect(await screen.findByText(t("revokeError"))).toBeInTheDocument();
    expect(screen.getByText("Claude")).toBeInTheDocument();
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
  });

  it("解除の途中は、もう一度押せない (二重に送らない)", async () => {
    const pending = deferred<unknown>();
    actions.revokeMcpGrantAction.mockReturnValue(pending.promise);
    await renderList();
    fireEvent.click(disconnectButtonOf("Claude"));
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: t("confirm.confirm") }));
    await waitFor(() => expect(disconnectButtonOf("Claude")).toBeDisabled());
    fireEvent.click(disconnectButtonOf("Claude"));
    expect(screen.queryByRole("dialog")).toBeNull();
    await act(async () => pending.resolve({ ok: true }));
    expect(actions.revokeMcpGrantAction).toHaveBeenCalledTimes(1);
  });
});

describe("アカウント画面の「AI と連携」の行", () => {
  it("設定一覧に「AI と連携」の行があり、/account?tab=ai を開く", () => {
    renderWithI18n(
      <AccountMenu activeTab="plan" currentTab={null} planValue="Free" calendarValue="-" onLogout={() => {}} />,
    );
    const row = screen.getByTestId("account-row-ai");
    expect(row).toHaveAttribute("href", "/account?tab=ai");
    expect(row).toHaveTextContent(jaMessages.account.web.rows.ai);
  });
});

/**
 * app/[locale]/(authenticated)/mcp/authorize — MCP の同意の後の本人確認ページ (Contract 12章 R4・R5)
 *
 * 仕様: docs/specs/mcp-server.md 3章「本人確認」・12章 R4/R5
 *   - GET (開くだけ) では generateLink を呼ばない。「{メールアドレス} で AI 連携しますか？」と [連携する] の確認画面を出す
 *     (共用端末で別の人のアカウントのまま連携されないよう、どのアカウントで連携するかを見せる)
 *   - [連携する] (POST・Server Action) のときだけ受け渡しコードを作り、Worker の固定の /callback へ戻す
 *   - state が無い・配列・空、メールが無い、env (MCP_CALLBACK_URL・MCP_BRIDGE_SECRET) が無いときの分岐
 *
 * ページを描画し、DOM の [連携する] を押して確かめる (Server Action の置き場所・名前に依存しない)。
 * 受け渡しコードの発行 (issueBridgeCode) と署名は本物を通し、generateLink だけを service_role のフェイクで数える。
 * 文言は本物の messages (ja) から取る。
 */
import { createTranslator, NextIntlClientProvider } from "next-intl";
import { renderToString } from "react-dom/server";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import jaMessages from "@apps/shared/messages/ja.json";
import enMessages from "@apps/shared/messages/en.json";
import deMessages from "@apps/shared/messages/de.json";
import koMessages from "@apps/shared/messages/ko.json";
import zhMessages from "@apps/shared/messages/zh.json";
import { renderWithI18n } from "@/__tests__/utils/render";

const mocks = vi.hoisted(() => ({
  getServerUser: vi.fn(),
  generateLink: vi.fn(),
  createAdminClient: vi.fn(),
  redirect: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase-server-auth", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  getServerUser: mocks.getServerUser,
}));
vi.mock("@/lib/supabase-server", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  getServerUser: mocks.getServerUser,
  createAdminClient: mocks.createAdminClient,
}));
vi.mock("next/navigation", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  redirect: mocks.redirect,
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

import { verifyMcpBridgeCode } from "@apps/shared/utils/mcpBridgeCode";
import McpAuthorizePage from "@/app/[locale]/(authenticated)/mcp/authorize/page";

const t = createTranslator({ locale: "ja", messages: jaMessages, namespace: "mcpAuthorize" });
const USER = { id: "8b0f1e2a-3c4d-4e5f-8a9b-0c1d2e3f4a5b", email: "swimmer@example.test" };
const STATE = "st_4c3b2a1908f7e6d5c4b3a29180f7e6d5";
const CALLBACK_URL = "https://mcp.swim-hub.app/callback";
const SECRET = "qa-web-bridge-secret-0123456789abcdef0123456789";
const HASHED_TOKEN = "f3a9c1d2e4b5a6978877665544332211aabbccddeeff00112233445566778899";
const ORIGINAL_ENV = { ...process.env };

beforeEach(() => {
  process.env.MCP_CALLBACK_URL = CALLBACK_URL;
  process.env.MCP_BRIDGE_SECRET = SECRET;
  mocks.getServerUser.mockResolvedValue(USER);
  mocks.generateLink.mockResolvedValue({
    data: { properties: { hashed_token: HASHED_TOKEN }, user: { id: USER.id, email: USER.email } },
    error: null,
  });
  mocks.createAdminClient.mockReturnValue({ auth: { admin: { generateLink: mocks.generateLink } } } as unknown as SupabaseClient);
});

afterEach(() => {
  process.env = { ...ORIGINAL_ENV };
});

async function renderPage(state: string | string[] | undefined) {
  const element = await McpAuthorizePage({
    params: Promise.resolve({ locale: "ja" }),
    searchParams: Promise.resolve(state === undefined ? {} : { state }),
  });
  return renderWithI18n(element);
}

function confirmButton(): HTMLElement | null {
  return screen.queryByRole("button", { name: t("confirmAction") });
}

describe("GET — 開くだけでは発行しない確認画面 (R4・R5)", () => {
  it("ログイン中のメールアドレスと [連携する] を出す", async () => {
    await renderPage(STATE);
    expect(screen.getByRole("heading", { name: t("confirmMessage") })).toBeInTheDocument();
    expect(screen.getByText(t("accountLabel"))).toBeInTheDocument();
    expect(screen.getByText(USER.email)).toBeInTheDocument();
    expect(confirmButton()).toBeInTheDocument();
  });

  it("開いただけでは generateLink を呼ばず、service_role のクライアントも作らず、どこへも送らない", async () => {
    await renderPage(STATE);
    expect(mocks.generateLink).not.toHaveBeenCalled();
    expect(mocks.createAdminClient).not.toHaveBeenCalled();
    expect(mocks.redirect).not.toHaveBeenCalled();
  });

  it.each([
    ["無い", undefined],
    ["空文字", ""],
    ["空白だけ", "   "],
    ["配列 (?state=a&state=b)", ["a", "b"]],
  ])("state が %s なら invalidState の案内だけを出し、[連携する] を出さない", async (_label, state) => {
    await renderPage(state);
    expect(screen.getByText(t("invalidState"))).toBeInTheDocument();
    expect(confirmButton()).toBeNull();
    expect(mocks.generateLink).not.toHaveBeenCalled();
  });

  it("メールアドレスの無いアカウントは noEmail の案内だけを出す", async () => {
    mocks.getServerUser.mockResolvedValue({ id: USER.id, email: undefined });
    await renderPage(STATE);
    expect(screen.getByText(t("noEmail"))).toBeInTheDocument();
    expect(confirmButton()).toBeNull();
    expect(mocks.generateLink).not.toHaveBeenCalled();
  });
});

describe("POST — [連携する] を押したときだけ発行して Worker の /callback へ戻す (R4)", () => {
  async function pressConfirm() {
    const button = confirmButton();
    if (!button) throw new Error("[連携する] が無い");
    // 操作可能になる (hydration が終わる) のを待ってから押す (下の「hydration の前は押せない」を参照)
    await waitFor(() => expect(button).toBeEnabled());
    await act(async () => {
      fireEvent.click(button);
    });
  }

  it("押すと、ログイン中の本人のメールで generateLink を1回だけ呼び、固定の /callback へ code と state を付けて送る", async () => {
    await renderPage(STATE);
    await pressConfirm();
    await waitFor(() => expect(mocks.redirect).toHaveBeenCalledTimes(1));
    expect(mocks.generateLink).toHaveBeenCalledTimes(1);
    expect(mocks.generateLink).toHaveBeenCalledWith(expect.objectContaining({ type: "magiclink", email: USER.email }));
    const to = new URL(String(mocks.redirect.mock.calls[0]?.[0]));
    expect(`${to.origin}${to.pathname}`).toBe(CALLBACK_URL);
    expect([...to.searchParams.keys()].sort()).toEqual(["code", "state"]);
    expect(to.searchParams.get("state")).toBe(STATE);
    await expect(
      verifyMcpBridgeCode(to.searchParams.get("code") ?? "", { state: STATE, now: new Date() }, SECRET),
    ).resolves.toEqual({ ok: true, tokenHash: HASHED_TOKEN });
  });

  it.each([
    ["MCP_CALLBACK_URL", "MCP_CALLBACK_URL"],
    ["MCP_BRIDGE_SECRET", "MCP_BRIDGE_SECRET"],
  ])("%s が無ければ、押しても発行せず linkFailed を出す", async (_label, key) => {
    delete process.env[key];
    vi.spyOn(console, "error").mockImplementation(() => {});
    await renderPage(STATE);
    // 確認画面は env を見ずに出る (env は押したときの Server Action で確かめる)
    expect(confirmButton()).toBeInTheDocument();
    await pressConfirm();
    await waitFor(() => expect(screen.getByText(t("linkFailed"))).toBeInTheDocument());
    expect(mocks.generateLink).not.toHaveBeenCalled();
    expect(mocks.redirect).not.toHaveBeenCalled();
  });

  it("generateLink が失敗したら、どこへも送らず linkFailed を出す", async () => {
    mocks.generateLink.mockResolvedValue({ data: { properties: null, user: null }, error: { message: "db down", status: 500 } });
    vi.spyOn(console, "error").mockImplementation(() => {});
    await renderPage(STATE);
    await pressConfirm();
    await waitFor(() => expect(screen.getByText(t("linkFailed"))).toBeInTheDocument());
    expect(mocks.redirect).not.toHaveBeenCalled();
  });

  it("押した時点でログインが切れていたら、発行せず linkFailed を出す", async () => {
    await renderPage(STATE);
    mocks.getServerUser.mockResolvedValue(null);
    await pressConfirm();
    await waitFor(() => expect(screen.getByText(t("linkFailed"))).toBeInTheDocument());
    expect(mocks.generateLink).not.toHaveBeenCalled();
    expect(mocks.redirect).not.toHaveBeenCalled();
  });
});

// =============================================================================
// hydration の前は [連携する] を押せない (Reviewer の Low 4。PM 裁定で直す)
//   読み込み直後 (JS が動く前) に押すと素の form POST になり、CSP の form-action 'self' が
//   Server Action の 303 による外部の Worker (mcp.swim-hub.app) への移動を止めうる。
//   サーバーで描いた HTML (renderToString = effect が走らない) では disabled、ブラウザで描き終えた後は押せる、を見る
// =============================================================================
describe("[連携する] は画面が操作可能になるまで押せない", () => {
  async function serverHtmlButton(): Promise<HTMLButtonElement | undefined> {
    const element = await McpAuthorizePage({
      params: Promise.resolve({ locale: "ja" }),
      searchParams: Promise.resolve({ state: STATE }),
    });
    const html = renderToString(
      <NextIntlClientProvider locale="ja" messages={jaMessages}>
        {element}
      </NextIntlClientProvider>,
    );
    const doc = new DOMParser().parseFromString(html, "text/html");
    return [...doc.querySelectorAll("button")].find((b) => b.textContent?.includes(t("confirmAction")));
  }

  it("サーバーで描いた HTML (hydration の前) では [連携する] が disabled", async () => {
    const button = await serverHtmlButton();
    expect(button, "サーバーの HTML に [連携する] が無い").toBeTruthy();
    expect(button?.hasAttribute("disabled")).toBe(true);
  });

  it("サーバーの HTML のメールアドレスの表示は出ている (押せないだけで、確認の文言は先に見える)", async () => {
    const element = await McpAuthorizePage({
      params: Promise.resolve({ locale: "ja" }),
      searchParams: Promise.resolve({ state: STATE }),
    });
    const html = renderToString(
      <NextIntlClientProvider locale="ja" messages={jaMessages}>
        {element}
      </NextIntlClientProvider>,
    );
    const text = new DOMParser().parseFromString(html, "text/html").body.textContent ?? "";
    expect(text).toContain(t("confirmMessage"));
    expect(text).toContain(USER.email);
  });

  it("ブラウザで描き終えた (hydration の後の) 画面では [連携する] を押せる", async () => {
    await renderPage(STATE);
    await waitFor(() => expect(confirmButton()).toBeEnabled());
  });
});

// =============================================================================
// 13.2: 確認画面の説明 (confirmLead) は、読み取りと登録の両方を書く (Worker の同意画面の「読み取り」「作成」と合わせる)
// PR2 で作成ツールが増えたのに「記録を読めるようになります」のままだった (Phase B)。
// 文言そのものは messages を正とし、ここでは「読む」と「登録する」に当たる語が両方あるかだけを言語ごとに見る。
// 語の一覧は、修正前の文 (読み取りだけ) では「登録」側が当たらないように選んでいる (en の records・zh の 记录 は使わない)
// =============================================================================
describe("確認画面の説明 (confirmLead) — 読み取りと登録の両方 (13.2)", () => {
  it("確認画面に messages の confirmLead を出す", async () => {
    await renderPage(STATE);
    expect(screen.getByText(t("confirmLead"))).toBeInTheDocument();
  });

  const WORDS: Array<[string, { mcpAuthorize?: { confirmLead?: string } }, RegExp, RegExp]> = [
    ["ja", jaMessages, /読/, /登録/],
    ["en", enMessages, /\bread\b/i, /\b(add|adding|register|registering|create|creating|log|logging|save|saving|enter|entering|upload|uploading)\b/i],
    ["de", deMessages, /lesen/i, /(eintragen|anlegen|hinzufügen|hinzuzufügen|erstellen|speichern|registrieren|erfassen)/i],
    ["ko", koMessages, /읽/, /(등록|추가|저장|입력|작성)/],
    ["zh", zhMessages, /(读取|查看|阅读)/, /(登记|添加|录入|创建|保存|上传|新增)/],
  ];
  it.each(WORDS)("%s の confirmLead は、読み取りと登録の両方を書いている", (_locale, messages, read, write) => {
    const lead = messages.mcpAuthorize?.confirmLead ?? "";
    expect({ lead, read: read.test(lead), write: write.test(lead) }).toEqual({ lead, read: true, write: true });
  });
});

// =============================================================================
// 14章 (PR2b): 確認画面の説明 (confirmLead) に修正と削除も書く (Worker の同意画面の「修正」「削除」と合わせる)
// 語の一覧は、PR2 の文 (読み取りと登録だけ) では当たらないように選んでいる。
// 「変更」「更新」系は「登録」の言い換えにも使われうるので、修正 (直す) と削除 (消す) に当たる語だけを見る。
// 読み取りと登録が残っていることは、上の 13.2 のテストが見る
// =============================================================================
describe("確認画面の説明 (confirmLead) — 修正と削除も書く (14章)", () => {
  const WORDS: Array<[string, { mcpAuthorize?: { confirmLead?: string } }, RegExp, RegExp]> = [
    ["ja", jaMessages, /(修正|直し|直す|編集)/, /(削除|消し|消す)/],
    ["en", enMessages, /\b(edit|editing|correct|correcting|fix|fixing|modify|modifying)\b/i, /\b(delete|deleting|remove|removing)\b/i],
    ["de", deMessages, /(bearbeiten|korrigieren|ändern)/i, /(löschen|entfernen)/i],
    ["ko", koMessages, /(수정|편집|고치)/, /(삭제|지우)/],
    ["zh", zhMessages, /(修改|编辑|更正)/, /(删除|移除)/],
  ];
  it.each(WORDS)("%s の confirmLead は、修正と削除の両方を書いている", (_locale, messages, edit, del) => {
    const lead = messages.mcpAuthorize?.confirmLead ?? "";
    expect({ lead, edit: edit.test(lead), delete: del.test(lead) }).toEqual({ lead, edit: true, delete: true });
  });
});

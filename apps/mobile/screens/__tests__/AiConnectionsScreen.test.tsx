// =============================================================================
// AiConnectionsScreen.test.tsx — アカウント > AI と連携 (完了条件 A30・A32、PR3c)
// =============================================================================
//
// 仕様: docs/specs/mcp-server.md
//   15.3 (案 A: アプリごとのカードと「解除」ボタン、頭文字に色を付けたアイコン、解除の確認に「登録済みの記録は消えない」)
//   15.8 の「PR3c (mobile)」: Worker を EXPO_PUBLIC_MCP_SERVER_URL (既定 https://mcp.swim-hub.app) に直接、本人の access_token で呼ぶ。
//        見た目と状態は web と同じ (一覧・空・読み込み中・エラー (再試行)・解除の確認・解除の後は一覧から外す・説明ページ /ai へのリンク)
//   15.8 の「アイコン」: Claude と ChatGPT は決まった色、それ以外は名前から決まる色。15.8.2: ChatGPT の頭文字は「G」
//   15.8.1 の 6: 解除が 404 なら一覧から外す。7: 一覧の unauthorized は通常のエラーと再試行
//
// 本物の lib (lib/mcpGrants)・hook (hooks/useMcpGrants)・コンポーネントを通し、Worker への fetch と useAuth だけを差し替える
// (Worker に何が届くかを、実装の内部の関数名に依らずに見る)。
// 手本: apps/web/__tests__/components/settings/AiConnectionsSettings.test.tsx
//
// RN のモック (__mocks__/react-native.ts) で testID が DOM の data-testid になるのは TextInput だけなので、
// 要素はテキストと accessibilityLabel (DOM の属性 accessibilitylabel) で引く。
// 解除の確認は mobile の慣習 (GoogleCalendarSyncSettings の解除) どおり Alert.alert のボタンで操作する。
// =============================================================================

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import React from "react";
import { Alert } from "react-native";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { formatDate } from "@apps/shared/utils/date";
import ja from "@apps/shared/messages/ja.json";
import { buildAuthContext } from "@/__tests__/helpers/authContext";

const state = vi.hoisted(() => {
  // 開発機のシェルに EXPO_PUBLIC_MCP_SERVER_URL があっても、既定の URL で動かす
  delete process.env.EXPO_PUBLIC_MCP_SERVER_URL;
  return {
    openURL: vi.fn(async (_url: string) => true),
    openBrowserAsync: vi.fn(async (_url: string) => ({ type: "opened" })),
    toastError: vi.fn(),
    /** usePullToRefresh に渡された最新の refresh 関数 */
    refresh: null as null | (() => Promise<unknown>),
  };
});

// __mocks__/react-native には Linking が無いので足す (AccountPlanScreen.pastDue.test.tsx と同じ)。
// View の accessibilityElementsHidden (iOS で読み上げから外す) は真偽値なので、モックの div では React が属性を落とす。
// 読み上げの対象かを DOM で確かめられるよう、data-accessibility-elements-hidden に写す
// (importantForAccessibility (Android) は文字列なので、モックのまま属性 importantforaccessibility に出る)
vi.mock("react-native", async (importOriginal) => {
  const original = await importOriginal<typeof import("react-native")>();
  const OriginalView = original.View as unknown as React.FC<Record<string, unknown>>;
  const View = ({ accessibilityElementsHidden, ...props }: Record<string, unknown>) =>
    React.createElement(OriginalView, {
      ...props,
      "data-accessibility-elements-hidden": accessibilityElementsHidden === true ? "true" : undefined,
    });
  return { ...original, View, Linking: { openURL: state.openURL, canOpenURL: vi.fn(async () => true) } };
});
vi.mock("expo-web-browser", () => ({ openBrowserAsync: state.openBrowserAsync }));
vi.mock("@/providers/ToastProvider", () => ({
  useToast: () => ({ success: vi.fn(), error: state.toastError, info: vi.fn(), show: vi.fn() }),
}));
vi.mock("@react-navigation/native", () => ({
  useNavigation: () => ({ navigate: vi.fn(), goBack: vi.fn(), setOptions: vi.fn() }),
  useIsFocused: () => true,
  useFocusEffect: (callback: () => void) => {
    React.useEffect(() => {
      callback();
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
  },
}));
vi.mock("@/hooks/usePullToRefresh", () => ({
  usePullToRefresh: (refresh: () => Promise<unknown>) => {
    state.refresh = refresh;
    return { refreshing: false, handleRefresh: refresh };
  },
}));
vi.mock("@/contexts/AuthProvider");

import { useAuth } from "@/contexts/AuthProvider";
import { AiConnectionsScreen } from "../AiConnectionsScreen";

const AI = ja.settings.aiConnections;
const fill = (template: string, vars: Record<string, string>) =>
  template.replace(/\{(\w+)\}/g, (_m, key: string) => vars[key] ?? `{${key}}`);

const ACCESS_TOKEN = "eyJhbGciOiJIUzI1NiJ9.QA_MOBILE_SCREEN_TOKEN.sig_SECRET_789";
const ORIGIN = "https://mcp.swim-hub.app";

// 日付は UTC の昼にする (開発機の JST と CI の UTC で同じ日になる)
const CLAUDE = { id: "VmXYnA_viusvZ7QT", client_name: "Claude", created_at: "2026-12-05T03:00:00.000Z" };
const CHATGPT = { id: "Kn5nq4c-RGQsnUNY", client_name: "ChatGPT", created_at: "2026-12-01T03:00:00.000Z" };
const UNNAMED = { id: "AbCdEfGhIjKlMnOp", client_name: null, created_at: "2026-11-20T03:00:00.000Z" };
const CURSOR = { id: "-_-_-_-_-_-_-_-_", client_name: "Cursor", created_at: "2026-11-10T03:00:00.000Z" };

// =============================================================================
// fetch (Worker) のフェイク
// =============================================================================

type Handler = (call: { url: URL; method: string }) => Promise<Response> | Response;
const fetchMock = vi.fn();
let listHandler: Handler;
let deleteHandler: Handler;

function respond(status: number, body?: unknown) {
  return new Response(body === undefined ? null : typeof body === "string" ? body : JSON.stringify(body), {
    status,
    headers: body === undefined ? {} : { "content-type": "application/json" },
  });
}

function readCall(input: unknown, init: unknown): { url: URL; method: string; authorization: string | null } {
  const req = input instanceof Request ? input : new Request(String(input), init as RequestInit | undefined);
  return { url: new URL(req.url), method: req.method, authorization: req.headers.get("authorization") };
}

function calls() {
  return fetchMock.mock.calls.map(([input, init]) => readCall(input, init));
}
const listCalls = () => calls().filter((c) => c.method === "GET");
const deleteCalls = () => calls().filter((c) => c.method === "DELETE");

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

// =============================================================================
// 画面の操作
// =============================================================================

let consoleOutput: string[];

function setAuth(overrides: Parameters<typeof buildAuthContext>[0] = {}) {
  vi.mocked(useAuth).mockReturnValue(
    buildAuthContext({
      session: { access_token: ACCESS_TOKEN } as never,
      getAccessToken: vi.fn(async () => ACCESS_TOKEN),
      ...overrides,
    }),
  );
}

function renderScreen() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <AiConnectionsScreen />
    </QueryClientProvider>,
  );
}

async function renderList() {
  renderScreen();
  await screen.findByText("Claude");
}

/** 解除のボタン (accessibilityLabel = 「{name} の連携を解除」) */
function disconnectButtonOf(name: string): HTMLButtonElement {
  const label = fill(AI.disconnectAria, { name });
  const el = document.querySelector(`[accessibilitylabel="${label}"]`);
  if (!el) throw new Error(`解除のボタン「${label}」が見つからない`);
  const button = el.closest("button");
  if (!button) throw new Error(`「${label}」が押せる要素 (Pressable) でない`);
  return button;
}

/** アプリ名を含み、解除のボタンを1つだけ持つカード */
function cardOf(name: string): HTMLElement {
  let el: HTMLElement | null = screen.getByText(name);
  while (el && el.querySelectorAll("button").length === 0) el = el.parentElement;
  if (!el) throw new Error(`「${name}」のカードが見つからない`);
  expect(el.querySelectorAll("button"), `「${name}」のカードに解除のボタンが1つだけある`).toHaveLength(1);
  return el;
}

type AlertButton = { text?: string; style?: string; onPress?: () => unknown };

function lastAlert() {
  const call = vi.mocked(Alert.alert).mock.calls.at(-1);
  if (!call) throw new Error("確認 (Alert.alert) が出ていない");
  const [title, message, buttons] = call;
  return { title, message, buttons: (buttons ?? []) as AlertButton[] };
}

/**
 * 解除のボタン → 確認で「解除する」。
 * waitForRevoke: false なら onPress が返す Promise (解除の完了) を待たない (解除の途中を見るとき)
 */
async function disconnect(name: string, { waitForRevoke = true } = {}) {
  fireEvent.click(disconnectButtonOf(name));
  const confirm = lastAlert().buttons.find((b) => b.text === AI.confirm.confirm);
  if (!confirm) throw new Error(`確認に「${AI.confirm.confirm}」のボタンが無い`);
  await act(async () => {
    const done = confirm.onPress?.();
    if (waitForRevoke) await done;
  });
}

function isLoadingShown(): boolean {
  return (
    [AI.loading, ja.settings.mobile.loading, "Loading..."].some((text) => screen.queryAllByText(text).length > 0) ||
    document.querySelector(`[accessibilitylabel="${AI.loading}"]`) !== null
  );
}

/** 解除できなかったことを、画面の文・Alert・トーストのどれかで伝えている */
function isRevokeErrorShown(): boolean {
  const inline = screen.queryAllByText(AI.revokeError).length > 0;
  const alerted = vi.mocked(Alert.alert).mock.calls.some(([title, message]) => title === AI.revokeError || message === AI.revokeError);
  const toasted = state.toastError.mock.calls.some(([message]) => message === AI.revokeError);
  return inline || alerted || toasted;
}

function retryButton(): HTMLButtonElement {
  const button = screen.getByText(AI.retry).closest("button");
  if (!button) throw new Error("再試行が押せる要素でない");
  return button;
}

/** 開いた URL (Linking.openURL か WebBrowser.openBrowserAsync) */
function openedUrls(): string[] {
  return [...state.openURL.mock.calls, ...state.openBrowserAsync.mock.calls].map(([url]) => String(url));
}

function expectAiPage(url: string | undefined) {
  expect(url, "説明ページを開いていない").toBeDefined();
  const u = new URL(url!);
  expect({ host: u.host, path: /^\/([a-z]{2}\/)?ai\/?$/.test(u.pathname) }).toEqual({ host: "swim-hub.app", path: true });
}

beforeEach(() => {
  state.refresh = null;
  setAuth();
  listHandler = () => respond(200, { grants: [CLAUDE, CHATGPT] });
  deleteHandler = () => respond(204);
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (input: unknown, init: unknown) => {
    const { url, method } = readCall(input, init);
    return method === "DELETE" ? deleteHandler({ url, method }) : listHandler({ url, method });
  });
  vi.stubGlobal("fetch", fetchMock);
  consoleOutput = [];
  for (const level of ["log", "info", "warn", "error", "debug"] as const) {
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
      consoleOutput.push(
        args.map((a) => (a instanceof Error ? `${a.message} ${a.stack ?? ""}` : typeof a === "string" ? a : JSON.stringify(a))).join(" "),
      );
    });
  }
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

// =============================================================================
// Worker の呼び方
// =============================================================================
describe("Worker の呼び方 (15.2 の 2・15.8 の PR3c)", () => {
  it("開くと、既定の Worker の /grants を本人の access_token の Bearer で 1 回 GET する (userId などの query は付けない)", async () => {
    await renderList();
    expect(calls()).toEqual([{ url: new URL(`${ORIGIN}/grants`), method: "GET", authorization: `Bearer ${ACCESS_TOKEN}` }]);
  });

  it("解除は DELETE {Worker}/grants/:id を本人の Bearer で送る", async () => {
    await renderList();
    await disconnect("Claude");
    expect(deleteCalls()).toEqual([
      { url: new URL(`${ORIGIN}/grants/${CLAUDE.id}`), method: "DELETE", authorization: `Bearer ${ACCESS_TOKEN}` },
    ]);
  });

  // 既存の mobile の慣習 (VideoUploader・useGalleryImages) どおり、期限切れ間近なら更新した token を使う。
  // session.access_token をそのまま使うと、期限の切れた token で 401 になり、一覧がエラーのままになる
  it("access_token は getAccessToken() で取る (session に古い token が残っていても、更新した token を送る)", async () => {
    setAuth({ session: { access_token: "STALE_TOKEN_SHOULD_NOT_BE_SENT" } as never });
    await renderList();
    expect(listCalls().map((c) => c.authorization)).toEqual([`Bearer ${ACCESS_TOKEN}`]);
  });

  it("access_token が取れない (ログインし直しが要る) なら、Worker を呼ばずにエラーと再試行を出す (読み込み中のまま止まらない)", async () => {
    setAuth({ session: null, getAccessToken: vi.fn(async () => null) });
    renderScreen();
    expect(await screen.findByText(AI.loadError)).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(isLoadingShown()).toBe(false);
  });
});

// =============================================================================
// 状態の描画
// =============================================================================
describe("A30 — 状態の描画", () => {
  it("読み込み中は読み込み中の表示を出し、一覧も空の文もエラーも出さない", async () => {
    const pending = deferred<Response>();
    listHandler = () => pending.promise;
    renderScreen();
    await waitFor(() => expect(isLoadingShown()).toBe(true));
    expect(screen.queryByText(AI.empty.title)).toBeNull();
    expect(screen.queryByText(AI.loadError)).toBeNull();
    expect(screen.queryByText("Claude")).toBeNull();
    await act(async () => pending.resolve(respond(200, { grants: [] })));
    expect(await screen.findByText(AI.empty.title)).toBeTruthy();
    expect(isLoadingShown()).toBe(false);
  });

  it("一覧: アプリの名前・連携した日・解除のボタンを、受け取った順 (新しい順) に出す", async () => {
    await renderList();
    const claude = cardOf("Claude");
    const chatgpt = cardOf("ChatGPT");
    // 受け取った順 = DOM の順
    expect(claude.compareDocumentPosition(chatgpt) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(claude.textContent).toContain(fill(AI.connectedOn, { date: formatDate(CLAUDE.created_at, "numeric", "ja") }));
    expect(chatgpt.textContent).toContain(fill(AI.connectedOn, { date: formatDate(CHATGPT.created_at, "numeric", "ja") }));
    expect(disconnectButtonOf("Claude").disabled).toBe(false);
    expect(disconnectButtonOf("ChatGPT").disabled).toBe(false);
    expect(within(claude).getByText(AI.disconnect)).toBeTruthy();
    expect(screen.queryByText(AI.empty.title)).toBeNull();
  });

  it("名前が無い (client_name が null) 連携は「AI アプリ」と出し、解除できる", async () => {
    listHandler = () => respond(200, { grants: [UNNAMED] });
    renderScreen();
    expect(await screen.findByText(AI.unknownApp)).toBeTruthy();
    expect(disconnectButtonOf(AI.unknownApp).disabled).toBe(false);
  });

  it("空: 連携が無ければ空の文を出し、「つなぎ方を見る」で説明ページ (/ai) を開く", async () => {
    listHandler = () => respond(200, { grants: [] });
    renderScreen();
    expect(await screen.findByText(AI.empty.title)).toBeTruthy();
    expect(screen.queryByText(AI.disconnect)).toBeNull();
    fireEvent.click(screen.getByText(AI.empty.link));
    expectAiPage(openedUrls().at(-1));
  });

  it("一覧があるときも、「使い方」で説明ページ (/ai) を開ける", async () => {
    await renderList();
    fireEvent.click(screen.getByText(AI.usage));
    expectAiPage(openedUrls().at(-1));
  });

  it.each([
    ["401 (ログインし直しが要る。15.8.1 の 7)", () => respond(401, { error: "invalid_token" })],
    ["503", () => respond(503, { error: "temporarily_unavailable" })],
    ["500", () => respond(500, "boom")],
    ["形の違う JSON", () => respond(200, { items: [] })],
    ["通信の例外", () => Promise.reject(new TypeError("Network request failed"))],
  ] as Array<[string, () => Promise<Response> | Response]>)("エラー: 一覧が %s なら、エラーの文と再試行を出す", async (_label, make) => {
    listHandler = make;
    renderScreen();
    expect(await screen.findByText(AI.loadError)).toBeTruthy();
    expect(retryButton()).toBeTruthy();
    expect(screen.queryByText(AI.disconnect)).toBeNull();
    expect(screen.queryByText(AI.empty.title)).toBeNull();
    expect(isLoadingShown()).toBe(false);
  });

  it("再試行を押すと、もう一度読み込み、成功すれば一覧を出す", async () => {
    let n = 0;
    listHandler = () => (++n === 1 ? respond(503) : respond(200, { grants: [CLAUDE, CHATGPT] }));
    renderScreen();
    expect(await screen.findByText(AI.loadError)).toBeTruthy();
    fireEvent.click(retryButton());
    expect(await screen.findByText("Claude")).toBeTruthy();
    expect(listCalls()).toHaveLength(2);
    expect(screen.queryByText(AI.loadError)).toBeNull();
  });
});

// =============================================================================
// 頭文字と色 (15.3・15.8 の「アイコン」・15.8.2)
// =============================================================================
describe("頭文字のアイコン", () => {
  /** 頭文字の文字と、それに色を付けている要素の背景色 */
  function iconOf(name: string, initial: string) {
    const text = within(cardOf(name)).getByText(initial);
    let el: HTMLElement | null = text;
    while (el && !el.style.backgroundColor) el = el.parentElement;
    return { initial: text.textContent, color: el?.style.backgroundColor ?? "" };
  }

  it("Claude は「C」、ChatGPT は「G」、名前の無い連携は「?」", async () => {
    listHandler = () => respond(200, { grants: [CLAUDE, CHATGPT, UNNAMED] });
    await renderList();
    expect(iconOf("Claude", "C").initial).toBe("C");
    expect(iconOf("ChatGPT", "G").initial).toBe("G");
    expect(iconOf(AI.unknownApp, "?").initial).toBe("?");
  });

  it("Claude と ChatGPT は web と同じ決まった色 (Claude #c96442・ChatGPT #10a37f)", async () => {
    await renderList();
    expect(iconOf("Claude", "C").color).toBe("rgb(201, 100, 66)");
    expect(iconOf("ChatGPT", "G").color).toBe("rgb(16, 163, 127)");
  });

  // 頭文字は飾り (隣にアプリ名がある)。読み上げると「C、Claude」「G、ChatGPT」と二重になる
  it("頭文字は読み上げの対象から外し (iOS・Android の両方)、アプリ名と解除のボタンは外さない", async () => {
    listHandler = () => respond(200, { grants: [CLAUDE, CHATGPT, UNNAMED] });
    await renderList();
    const hiddenAncestor = (el: Element) => ({
      ios: el.closest('[data-accessibility-elements-hidden="true"]') !== null,
      android: el.closest('[importantforaccessibility="no-hide-descendants"]') !== null,
    });
    for (const [name, initial] of [
      ["Claude", "C"],
      ["ChatGPT", "G"],
      [AI.unknownApp, "?"],
    ] as const) {
      const card = cardOf(name);
      expect(hiddenAncestor(within(card).getByText(initial)), `${name} の頭文字「${initial}」`).toEqual({ ios: true, android: true });
      expect(hiddenAncestor(within(card).getByText(name)), `${name} のアプリ名`).toEqual({ ios: false, android: false });
      expect(hiddenAncestor(disconnectButtonOf(name)), `${name} の解除のボタン`).toEqual({ ios: false, android: false });
    }
  });

  it("それ以外のアプリは名前から決まる色で、Claude・ChatGPT の色にならず、同じ名前なら同じ色", async () => {
    listHandler = () => respond(200, { grants: [CURSOR, { ...CURSOR, id: "ZzZzZzZzZzZzZzZz", created_at: "2026-11-01T03:00:00.000Z" }] });
    renderScreen();
    const cards = await screen.findAllByText("Cursor");
    expect(cards).toHaveLength(2);
    const colors = cards.map((label) => {
      let card: HTMLElement | null = label;
      while (card && card.querySelectorAll("button").length === 0) card = card.parentElement;
      let icon: HTMLElement | null = within(card!).getByText("C");
      while (icon && !icon.style.backgroundColor) icon = icon.parentElement;
      return icon?.style.backgroundColor ?? "";
    });
    expect(colors[0]).not.toBe("");
    expect(colors[0]).toBe(colors[1]);
    expect(["rgb(201, 100, 66)", "rgb(16, 163, 127)"]).not.toContain(colors[0]);
  });
});

// =============================================================================
// 解除
// =============================================================================
describe("A30 — 解除", () => {
  it("解除のボタンでは、まだ解除せず、アプリ名と「登録済みの記録は消えない」を書いた確認を出す", async () => {
    await renderList();
    fireEvent.click(disconnectButtonOf("Claude"));
    const alert = lastAlert();
    expect(alert.title).toBe(fill(AI.confirm.title, { name: "Claude" }));
    expect(alert.message).toBe(fill(AI.confirm.message, { name: "Claude" }));
    expect(alert.message).toContain("登録済みの記録は消えません");
    expect(alert.buttons.map((b) => b.text).sort()).toEqual([AI.confirm.confirm, ja.common.cancel].sort());
    expect(alert.buttons.find((b) => b.text === AI.confirm.confirm)?.style).toBe("destructive");
    expect(deleteCalls()).toHaveLength(0);
  });

  it("確認でキャンセルすると解除せず、一覧に残る", async () => {
    await renderList();
    fireEvent.click(disconnectButtonOf("Claude"));
    const cancel = lastAlert().buttons.find((b) => b.text === ja.common.cancel);
    expect(cancel?.style).toBe("cancel");
    await act(async () => {
      await cancel?.onPress?.();
    });
    expect(deleteCalls()).toHaveLength(0);
    expect(screen.getByText("Claude")).toBeTruthy();
    expect(screen.getByText("ChatGPT")).toBeTruthy();
  });

  it("確認で解除すると、その連携の id だけを送り、一覧から外す (他のアプリは残る)", async () => {
    await renderList();
    await disconnect("Claude");
    await waitFor(() => expect(screen.queryByText("Claude")).toBeNull());
    expect(deleteCalls().map((c) => c.url.pathname)).toEqual([`/grants/${CLAUDE.id}`]);
    expect(screen.getByText("ChatGPT")).toBeTruthy();
    expect(isRevokeErrorShown()).toBe(false);
  });

  // 15.8.1 の Critical: - と _ を含む id も解除できる
  it("- と _ だけの 16 文字の id の連携も解除でき、一覧から外れる", async () => {
    listHandler = () => respond(200, { grants: [CURSOR] });
    renderScreen();
    await screen.findByText("Cursor");
    await disconnect("Cursor");
    await waitFor(() => expect(screen.queryByText("Cursor")).toBeNull());
    expect(deleteCalls().map((c) => c.url.pathname)).toEqual([`/grants/${CURSOR.id}`]);
  });

  // 15.8.1 の 6: 本人の一覧に無い (= 別の端末などで解除済み) なら、解除できたものとして一覧から外す
  it("解除が 404 (すでに解除済み) なら、エラーを出さずに一覧から外す", async () => {
    deleteHandler = () => respond(404, { error: "not_found" });
    await renderList();
    await disconnect("Claude");
    await waitFor(() => expect(screen.queryByText("Claude")).toBeNull());
    expect(isRevokeErrorShown()).toBe(false);
    expect(screen.getByText("ChatGPT")).toBeTruthy();
  });

  it("最後の1つを解除すると、空の文になる", async () => {
    listHandler = () => respond(200, { grants: [CLAUDE] });
    await renderList();
    await disconnect("Claude");
    expect(await screen.findByText(AI.empty.title)).toBeTruthy();
  });

  it.each([
    ["500", () => respond(500, "boom")],
    ["503", () => respond(503)],
    ["401 (ログインし直しが要る)", () => respond(401, { error: "invalid_token" })],
    ["通信の例外", () => Promise.reject(new TypeError("Network request failed"))],
  ] as Array<[string, () => Promise<Response> | Response]>)("解除が %s なら一覧に残し、解除できなかったことを出す", async (_label, make) => {
    deleteHandler = make;
    await renderList();
    await disconnect("Claude");
    await waitFor(() => expect(isRevokeErrorShown()).toBe(true));
    expect(screen.getByText("Claude")).toBeTruthy();
    expect(screen.getByText("ChatGPT")).toBeTruthy();
    // 解除中のまま止まらない (もう一度押せる)
    expect(disconnectButtonOf("Claude").disabled).toBe(false);
  });

  it("解除の途中は、どの解除のボタンも押せない (二重に送らない)。終われば一覧から外れる", async () => {
    const pending = deferred<Response>();
    deleteHandler = () => pending.promise;
    await renderList();
    await disconnect("Claude", { waitForRevoke: false });
    await waitFor(() => expect(disconnectButtonOf("Claude").disabled).toBe(true));
    expect(disconnectButtonOf("ChatGPT").disabled).toBe(true);
    expect(within(cardOf("Claude")).getByText(AI.disconnecting)).toBeTruthy();
    const alertsBefore = vi.mocked(Alert.alert).mock.calls.length;
    fireEvent.click(disconnectButtonOf("Claude"));
    fireEvent.click(disconnectButtonOf("ChatGPT"));
    expect(vi.mocked(Alert.alert).mock.calls.length).toBe(alertsBefore);
    await act(async () => pending.resolve(respond(204)));
    await waitFor(() => expect(screen.queryByText("Claude")).toBeNull());
    expect(deleteCalls()).toHaveLength(1);
    expect(disconnectButtonOf("ChatGPT").disabled).toBe(false);
  });

  // ライブラリの grant の id は 16 文字の A-Z a-z 0-9 - _。Worker が想定外の id を返しても、別のパスに DELETE を送らない
  it.each(["../token", "a/b", "AbCdEfGh IjKlMnO", "AbCdEfGhIjKlMnOpQ", "short"])(
    "形の不正な id (%j) の連携は、Worker に DELETE を送らない",
    async (badId) => {
      listHandler = () => respond(200, { grants: [{ id: badId, client_name: "Evil", created_at: "2026-12-05T03:00:00.000Z" }, CHATGPT] });
      renderScreen();
      // 一覧に出すか、一覧ごとエラーにするかは問わない。出したなら解除を押して確かめる
      await waitFor(() => expect(screen.queryByText("ChatGPT") ?? screen.queryByText(AI.loadError)).not.toBeNull());
      if (screen.queryByText("Evil")) {
        await disconnect("Evil");
        await waitFor(() => expect(isRevokeErrorShown()).toBe(true));
        expect(screen.getByText("Evil")).toBeTruthy();
      }
      expect(deleteCalls()).toEqual([]);
    },
  );
});

// =============================================================================
// 引っ張って更新
// =============================================================================
describe("引っ張って更新", () => {
  it("引っ張ると Worker の一覧を読み直し、増えた連携を出す", async () => {
    await renderList();
    expect(state.refresh, "usePullToRefresh に refresh が渡っていない").not.toBeNull();
    listHandler = () => respond(200, { grants: [CLAUDE, CHATGPT, CURSOR] });
    await act(async () => {
      await state.refresh!();
    });
    expect(await screen.findByText("Cursor")).toBeTruthy();
    expect(listCalls()).toHaveLength(2);
    expect(listCalls().every((c) => c.authorization === `Bearer ${ACCESS_TOKEN}`)).toBe(true);
  });

  it("別の端末で解除された連携は、引っ張ると一覧から消える", async () => {
    await renderList();
    listHandler = () => respond(200, { grants: [CHATGPT] });
    await act(async () => {
      await state.refresh!();
    });
    await waitFor(() => expect(screen.queryByText("Claude")).toBeNull());
    expect(screen.getByText("ChatGPT")).toBeTruthy();
  });

  it("エラーの後に引っ張っても読み直し、成功すれば一覧を出す", async () => {
    let n = 0;
    listHandler = () => (++n === 1 ? respond(500) : respond(200, { grants: [CLAUDE] }));
    renderScreen();
    expect(await screen.findByText(AI.loadError)).toBeTruthy();
    await act(async () => {
      await state.refresh!();
    });
    expect(await screen.findByText("Claude")).toBeTruthy();
    expect(screen.queryByText(AI.loadError)).toBeNull();
  });
});

// =============================================================================
// access_token をログ・画面に出さない (A32)
// =============================================================================
describe("access_token をログ・画面に出さない (A32)", () => {
  function expectNoLeak() {
    expect(consoleOutput.join("\n")).not.toContain(ACCESS_TOKEN);
    expect(document.body.innerHTML).not.toContain(ACCESS_TOKEN);
    expect(JSON.stringify(vi.mocked(Alert.alert).mock.calls)).not.toContain(ACCESS_TOKEN);
    expect(JSON.stringify(state.toastError.mock.calls)).not.toContain(ACCESS_TOKEN);
  }

  it("一覧の通信の例外のメッセージに token が入っていても、ログにも画面にも出さない", async () => {
    listHandler = () => Promise.reject(new TypeError(`Network request failed: Authorization: Bearer ${ACCESS_TOKEN}`));
    renderScreen();
    expect(await screen.findByText(AI.loadError)).toBeTruthy();
    expectNoLeak();
  });

  it("解除の通信の例外・失敗でも、ログにも画面にも出さない", async () => {
    deleteHandler = () => Promise.reject(new TypeError(`Network request failed: Bearer ${ACCESS_TOKEN}`));
    await renderList();
    await disconnect("Claude");
    await waitFor(() => expect(isRevokeErrorShown()).toBe(true));
    deleteHandler = () => respond(500, `upstream echoed ${ACCESS_TOKEN}`);
    await disconnect("ChatGPT");
    expectNoLeak();
  });

  it("成功したときも、ログに token を出さない", async () => {
    await renderList();
    await disconnect("Claude");
    await waitFor(() => expect(screen.queryByText("Claude")).toBeNull());
    expectNoLeak();
  });
});

// =============================================================================
// 読み込みの重なり・古い応答 (useMcpGrants の requestSeq)
// =============================================================================

/** fetch の応答 (Response.json まで) を流し切る */
async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
}

/** 引っ張って更新を始め、終わるのを待たずに返す */
function startRefresh(): Promise<unknown> {
  expect(state.refresh, "usePullToRefresh に refresh が渡っていない").not.toBeNull();
  let running!: Promise<unknown>;
  act(() => {
    running = state.refresh!();
  });
  return running;
}

describe("古い応答で一覧を戻さない", () => {
  // Reviewer が probe で再現した順序: 更新の GET が Worker に届いた後 (解除の前の一覧) → 解除が 204 → GET の応答が届く
  it("引っ張って更新の応答が解除の後に解除前の一覧で届いても、解除した連携は戻らない", async () => {
    await renderList();
    const pending = deferred<Response>();
    listHandler = () => pending.promise;
    const refreshing = startRefresh();
    await waitFor(() => expect(listCalls()).toHaveLength(2));
    await disconnect("Claude");
    await waitFor(() => expect(screen.queryByText("Claude")).toBeNull());
    expect(deleteCalls().map((c) => c.url.pathname)).toEqual([`/grants/${CLAUDE.id}`]);
    await act(async () => {
      pending.resolve(respond(200, { grants: [CLAUDE, CHATGPT] }));
      await refreshing;
    });
    await settle();
    expect(screen.queryByText("Claude")).toBeNull();
    expect(screen.getByText("ChatGPT")).toBeTruthy();
    expect(screen.queryByText(AI.loadError)).toBeNull();
  });

  it.each([
    ["古い一覧", () => respond(200, { grants: [CLAUDE] })],
    ["失敗 (503)", () => respond(503)],
  ] as Array<[string, () => Response]>)(
    "更新が2つ重なり、先に送った方の応答 (%s) が後から届いても、後の更新の一覧を出したまま",
    async (_label, staleResponse) => {
      await renderList();
      const first = deferred<Response>();
      listHandler = () => first.promise;
      const firstRefresh = startRefresh();
      await waitFor(() => expect(listCalls()).toHaveLength(2));
      listHandler = () => respond(200, { grants: [CHATGPT, CURSOR] });
      await act(async () => {
        await state.refresh!();
      });
      expect(await screen.findByText("Cursor")).toBeTruthy();
      expect(screen.queryByText("Claude")).toBeNull();
      await act(async () => {
        first.resolve(staleResponse());
        await firstRefresh;
      });
      await settle();
      expect(screen.getByText("Cursor")).toBeTruthy();
      expect(screen.getByText("ChatGPT")).toBeTruthy();
      expect(screen.queryByText("Claude")).toBeNull();
      expect(screen.queryByText(AI.loadError)).toBeNull();
    },
  );

  it("再試行の読み込みの途中で引っ張って更新し、再試行の応答 (失敗) が後から届いても、更新の一覧を出したまま", async () => {
    listHandler = () => respond(503);
    renderScreen();
    expect(await screen.findByText(AI.loadError)).toBeTruthy();
    const retryPending = deferred<Response>();
    listHandler = () => retryPending.promise;
    fireEvent.click(retryButton());
    await waitFor(() => expect(listCalls()).toHaveLength(2));
    listHandler = () => respond(200, { grants: [CHATGPT] });
    await act(async () => {
      await state.refresh!();
    });
    expect(await screen.findByText("ChatGPT")).toBeTruthy();
    await act(async () => {
      retryPending.resolve(respond(503));
    });
    await settle();
    expect(screen.getByText("ChatGPT")).toBeTruthy();
    expect(screen.queryByText(AI.loadError)).toBeNull();
    expect(isLoadingShown()).toBe(false);
  });

  // getAccessToken の後のガード: 待っている間に次の読み込みが終わったら、Worker を呼ばずに終える
  it.each([
    ["null (ログインし直しが要る)", null],
    ["取れた", ACCESS_TOKEN],
  ] as Array<[string, string | null]>)(
    "更新の token の取得 (%s) が、次の更新が終わった後に返っても、Worker を呼ばず、一覧をエラーにしない",
    async (_label, lateToken) => {
      const tokenPending = deferred<string | null>();
      let n = 0;
      const getAccessToken = vi.fn(async (): Promise<string | null> => (++n === 2 ? tokenPending.promise : ACCESS_TOKEN));
      setAuth({ getAccessToken });
      await renderList();
      const firstRefresh = startRefresh();
      await waitFor(() => expect(getAccessToken).toHaveBeenCalledTimes(2));
      listHandler = () => respond(200, { grants: [CHATGPT, CURSOR] });
      await act(async () => {
        await state.refresh!();
      });
      expect(await screen.findByText("Cursor")).toBeTruthy();
      const getsBefore = listCalls().length;
      await act(async () => {
        tokenPending.resolve(lateToken);
        await firstRefresh;
      });
      await settle();
      expect(listCalls()).toHaveLength(getsBefore);
      expect(screen.getByText("Cursor")).toBeTruthy();
      expect(screen.queryByText(AI.loadError)).toBeNull();
    },
  );

  it("画面を閉じた後に token が届いても、Worker を呼ばない", async () => {
    const tokenPending = deferred<string | null>();
    const getAccessToken = vi.fn((): Promise<string | null> => tokenPending.promise);
    setAuth({ getAccessToken });
    const { unmount } = renderScreen();
    await waitFor(() => expect(getAccessToken).toHaveBeenCalledTimes(1));
    unmount();
    await act(async () => {
      tokenPending.resolve(ACCESS_TOKEN);
    });
    await settle();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

// =============================================================================
// 解除の失敗の帯は、一覧を取り直せたら消す
// =============================================================================
describe("解除の失敗の帯", () => {
  it("解除に失敗した後、引っ張って更新で一覧を取り直せたら、帯が消える", async () => {
    deleteHandler = () => respond(500, "boom");
    await renderList();
    await disconnect("Claude");
    expect(await screen.findByText(AI.revokeError)).toBeTruthy();
    await act(async () => {
      await state.refresh!();
    });
    await waitFor(() => expect(screen.queryByText(AI.revokeError)).toBeNull());
    expect(screen.getByText("Claude")).toBeTruthy();
  });

  it("解除に失敗した後、更新も失敗した間は帯を残し、再試行で取り直せたら消える", async () => {
    deleteHandler = () => respond(500, "boom");
    await renderList();
    await disconnect("Claude");
    expect(await screen.findByText(AI.revokeError)).toBeTruthy();
    listHandler = () => respond(503);
    await act(async () => {
      await state.refresh!();
    });
    expect(await screen.findByText(AI.loadError)).toBeTruthy();
    expect(screen.getByText(AI.revokeError)).toBeTruthy();
    listHandler = () => respond(200, { grants: [CLAUDE, CHATGPT] });
    fireEvent.click(retryButton());
    expect(await screen.findByText("Claude")).toBeTruthy();
    expect(screen.queryByText(AI.revokeError)).toBeNull();
  });
});

// =============================================================================
// 解除のときの access_token
// =============================================================================
describe("解除のときの access_token", () => {
  it("解除のときに getAccessToken() を取り直し、その token を DELETE の Authorization に載せる", async () => {
    const tokens = ["TOKEN_AT_LIST_LOAD", "TOKEN_AT_REVOKE"];
    let n = 0;
    const getAccessToken = vi.fn(async () => tokens[Math.min(n++, tokens.length - 1)] ?? null);
    setAuth({ getAccessToken });
    await renderList();
    await disconnect("Claude");
    await waitFor(() => expect(screen.queryByText("Claude")).toBeNull());
    expect(getAccessToken).toHaveBeenCalledTimes(2);
    expect(listCalls().map((c) => c.authorization)).toEqual(["Bearer TOKEN_AT_LIST_LOAD"]);
    expect(deleteCalls().map((c) => c.authorization)).toEqual(["Bearer TOKEN_AT_REVOKE"]);
  });

  it("解除のときに token が取れない (null) なら、DELETE を送らず、一覧に残して失敗の帯を出す", async () => {
    let n = 0;
    const getAccessToken = vi.fn(async () => (++n === 1 ? ACCESS_TOKEN : null));
    setAuth({ getAccessToken });
    await renderList();
    await disconnect("Claude");
    expect(await screen.findByText(AI.revokeError)).toBeTruthy();
    expect(deleteCalls()).toEqual([]);
    expect(screen.getByText("Claude")).toBeTruthy();
    expect(disconnectButtonOf("Claude").disabled).toBe(false);
  });
});

/**
 * PracticeLogClient — SwimHub Scanner の解析結果をチームの練習ログに取り込む (web)
 *
 * 仕様: docs/specs/scanner-handoff.md §1.6 (チーム) / §2 W9、成功条件 29 / 30
 *
 * 前提 (★ は QA が決めた名前・形):
 *   ★ PracticeLogClient の prop: scannerHandoff?: { id: string; payload: ScannerHandoffPayload }
 *     (logs/page.tsx が searchParams.scannerHandoff を受け、PracticeLogDataLoader が行を読んで
 *      parseScannerHandoffPayload を通したものを渡す)
 *   scannerHandoff があれば OcrScanModal を最初から開き、initialResult に payload を渡す。反映は handleOcrApply
 *   保存成功 (save_team_practice_logs の成功直後) に localStorage へ scannerHandoffSaved:{userId}:{handoffId} = practiceId を書き、
 *   consume_scanner_handoff({ p_id, p_practice_id }) を呼ぶ。失敗は 1 回だけ再試行。成功したらマーカーを消す。
 *   2 回とも失敗したらマーカーを残す。保存後の遷移 (/teams-admin/{teamId}?tab=practices) は変えない
 */

import React from "react";
import { renderWithI18n as render, waitFor, fireEvent, screen, within } from "@/__tests__/helpers/teamQueryTestUtils";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { PracticeTag } from "@apps/shared/types";
import ja from "@apps/shared/messages/ja.json";
import { buildAuthContext } from "@/__tests__/utils/authContext";

vi.mock("@/contexts/AuthProvider");
vi.mock("@/i18n/navigation");

import { useAuth } from "@/contexts/AuthProvider";
import { useRouter as mockedI18nRouter } from "@/i18n/navigation";
import PracticeLogClient from "../../../app/[locale]/(authenticated)/teams-admin/[teamId]/practices/[practiceId]/logs/_client/PracticeLogClient";

const H = "8f5b8c2e-1a2b-4c3d-9e8f-0123456789ab";
const MARKER_KEY = `scannerHandoffSaved:user-1:${H}`;

const rpc = vi.fn();
const invoke = vi.fn();

const basePractice = {
  id: "practice-1",
  user_id: "user-1",
  team_id: "team-1",
  date: "2026-12-06",
  title: null,
  place: null,
  note: null,
  created_at: "2020-01-01T00:00:00Z",
  updated_at: "2020-01-01T00:00:00Z",
  team: { id: "team-1", name: "チーム" },
};

const members = [
  { id: "user-1", user_id: "user-1", role: "admin", users: { id: "user-1", name: "管理者" } },
  { id: "u-taro", user_id: "u-taro", role: "user", users: { id: "u-taro", name: "山田太郎" } },
];

const PAYLOAD = {
  menu: { distance: 50, repCount: 2, setCount: 1, circle: 60, description: "2 x 50" },
  swimmers: [{ no: 1, name: "山田", style: "Fr", times: [30.1, 30.5] }],
};

type ClientProps = React.ComponentProps<typeof PracticeLogClient> & {
  scannerHandoff?: { id: string; payload: typeof PAYLOAD };
};
const Client = PracticeLogClient as unknown as React.FC<ClientProps>;

function renderClient(withHandoff = true) {
  return render(
    <Client
      teamId="team-1"
      practiceId="practice-1"
      practice={basePractice}
      members={members}
      existingLogs={[]}
      availableTags={[] as PracticeTag[]}
      presentUserIds={["u-taro"]}
      {...(withHandoff ? { scannerHandoff: { id: H, payload: PAYLOAD } } : {})}
    />,
  );
}

function consumeCalls() {
  return rpc.mock.calls.filter((c) => c[0] === "consume_scanner_handoff").map((c) => c[1] as Record<string, unknown>);
}

async function applyAndSave() {
  renderClient();
  await waitFor(() => expect(screen.getByRole("button", { name: ja.teamsAdmin.ocr.results.applyButton })).toBeInTheDocument());
  fireEvent.click(screen.getByRole("button", { name: ja.teamsAdmin.ocr.results.applyButton }));
  fireEvent.click(document.querySelector('[data-testid="team-practice-log-submit-button"]')!);
  await waitFor(() => expect(rpc.mock.calls.some((c) => c[0] === "save_team_practice_logs")).toBe(true));
}

function navigations(): unknown[] {
  const router = mockedI18nRouter();
  return [...vi.mocked(router.push).mock.calls, ...vi.mocked(router.replace).mock.calls].map((c) => c[0]);
}

beforeEach(() => {
  window.localStorage.clear();
  rpc.mockReset();
  rpc.mockImplementation(async (name: string) =>
    name === "save_team_practice_logs"
      ? { data: { success: true, log_ids: ["log-1"] }, error: null }
      : { data: "ok", error: null },
  );
  vi.mocked(useAuth).mockReturnValue(buildAuthContext({ supabase: { rpc, functions: { invoke } } }));
  vi.spyOn(window, "alert").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("scannerHandoff があるとき (成功条件 29)", () => {
  it("解析結果の段階で OcrScanModal が開き、選手がメンバーに割り当たっている。AI は呼ばない", async () => {
    renderClient();
    await waitFor(() => expect(screen.getAllByRole("combobox").length).toBeGreaterThan(0));
    const select = screen
      .getAllByRole("combobox")
      .find((el) => Array.from((el as unknown as HTMLSelectElement).options).some((o) => o.value === "u-taro")) as unknown as HTMLSelectElement;
    expect(select.value).toBe("u-taro");
    expect(screen.queryByRole("button", { name: new RegExp(ja.teamsAdmin.ocr.results.retryButton) })).not.toBeInTheDocument();
    expect(invoke).not.toHaveBeenCalled();
  });

  it("反映すると、何も入力していないフォームは確認なしで解析結果に置き換わる", async () => {
    renderClient();
    await waitFor(() => expect(screen.getByRole("button", { name: ja.teamsAdmin.ocr.results.applyButton })).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: ja.teamsAdmin.ocr.results.applyButton }));
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: ja.teamsAdmin.ocr.results.applyButton })).not.toBeInTheDocument(),
    );
    expect(screen.getByDisplayValue("2 x 50")).toBeInTheDocument();
  });
});

describe("保存と consume (成功条件 30)", () => {
  it("保存に成功したらマーカーを書いてから consume(handoffId, practiceId) を呼び、成功したらマーカーを消す。遷移は従来どおり", async () => {
    const setItem = vi.spyOn(Storage.prototype, "setItem");
    await applyAndSave();

    await waitFor(() => expect(consumeCalls()).toHaveLength(1));
    expect(consumeCalls()[0]!.p_id).toBe(H);
    expect(consumeCalls()[0]!.p_practice_id).toBe("practice-1");
    expect(consumeCalls()[0]!.p_practice_log_id ?? null).toBeNull();

    const markerWrite = setItem.mock.calls.findIndex((c) => c[0] === MARKER_KEY);
    expect(markerWrite, "マーカーが書かれていない").toBeGreaterThanOrEqual(0);
    expect(setItem.mock.calls[markerWrite]![1]).toBe("practice-1");
    const consumeOrder = rpc.mock.invocationCallOrder[rpc.mock.calls.findIndex((c) => c[0] === "consume_scanner_handoff")]!;
    const replaceOrder = rpc.mock.invocationCallOrder[rpc.mock.calls.findIndex((c) => c[0] === "save_team_practice_logs")]!;
    expect(replaceOrder).toBeLessThan(setItem.mock.invocationCallOrder[markerWrite]!);
    expect(setItem.mock.invocationCallOrder[markerWrite]!).toBeLessThan(consumeOrder);

    await waitFor(() => expect(window.localStorage.getItem(MARKER_KEY)).toBeNull());
    await waitFor(() => expect(navigations()).toContain("/teams-admin/team-1?tab=practices"));
  });

  it("consume が 1 回失敗したら 1 回だけ再試行する", async () => {
    let n = 0;
    rpc.mockImplementation(async (name: string) => {
      if (name === "save_team_practice_logs") return { data: { success: true, log_ids: ["log-1"] }, error: null };
      return ++n === 1 ? { data: null, error: { message: "network" } } : { data: "ok", error: null };
    });
    await applyAndSave();
    await waitFor(() => expect(consumeCalls()).toHaveLength(2));
    await waitFor(() => expect(window.localStorage.getItem(MARKER_KEY)).toBeNull());
  });

  it("consume が 2 回とも失敗したらマーカーを残し (3 回目は呼ばない)、保存済みであることを知らせる", async () => {
    rpc.mockImplementation(async (name: string) =>
      name === "save_team_practice_logs"
        ? { data: { success: true, log_ids: ["log-1"] }, error: null }
        : { data: null, error: { message: "network" } },
    );
    await applyAndSave();
    await waitFor(() => expect(consumeCalls()).toHaveLength(2));
    await new Promise((r) => setTimeout(r, 50));
    expect(consumeCalls()).toHaveLength(2);
    expect(window.localStorage.getItem(MARKER_KEY)).toBe("practice-1");
    const shown = `${document.body.textContent ?? ""}${JSON.stringify(vi.mocked(window.alert).mock.calls)}`;
    expect(shown).toMatch(/練習ログは保存されています/);
  });

  it("保存が失敗したらマーカーを書かず consume も呼ばない", async () => {
    rpc.mockImplementation(async (name: string) =>
      name === "save_team_practice_logs" ? { data: null, error: { message: "boom" } } : { data: "ok", error: null },
    );
    await applyAndSave();
    await new Promise((r) => setTimeout(r, 50));
    expect(consumeCalls()).toEqual([]);
    expect(window.localStorage.getItem(MARKER_KEY)).toBeNull();
  });
});

describe("scannerHandoff が無い通常の開き方 (回帰)", () => {
  it("OcrScanModal は開かず、保存しても consume もマーカーも使わない", async () => {
    renderClient(false);
    expect(screen.queryByRole("button", { name: ja.teamsAdmin.ocr.results.applyButton })).not.toBeInTheDocument();
    fireEvent.click(document.querySelector('[data-testid="team-practice-log-submit-button"]')!);
    await new Promise((r) => setTimeout(r, 50));
    expect(consumeCalls()).toEqual([]);
    expect(Object.keys(window.localStorage).filter((k) => k.startsWith("scannerHandoffSaved:"))).toEqual([]);
  });
});

// =============================================================================
// 解析結果を反映しなかった保存では使用済みにしない (docs/specs/scanner-handoff.md §7.2 B1)
// ?scannerHandoff= で開いても、モーダルを閉じて (反映せずに) 保存したら consume もマーカーも使わない。
// 反映してから保存したときは今までどおり consume する (上の「保存と consume」)
// =============================================================================
describe("解析結果を反映しなかった保存 (§7.2 B1)", () => {
  const existingLog = {
    id: "log-existing",
    user_id: "u-taro",
    style: "Fr",
    swim_category: "Swim" as const,
    distance: 100,
    rep_count: 1,
    set_count: 1,
    circle: null,
    note: "既存のログ",
    practice_log_tags: [],
    practice_times: [{ id: "t-1", user_id: "u-taro", set_number: 1, rep_number: 1, time: 65.2 }],
  };

  function renderWithExistingLog() {
    return render(
      <Client
        teamId="team-1"
        practiceId="practice-1"
        practice={basePractice}
        members={members}
        existingLogs={[existingLog]}
        availableTags={[] as PracticeTag[]}
        presentUserIds={["u-taro"]}
        scannerHandoff={{ id: H, payload: PAYLOAD }}
      />,
    );
  }

  it("モーダルを閉じて反映せずに保存すると、保存はするが consume もマーカーも使わない", async () => {
    const setItem = vi.spyOn(Storage.prototype, "setItem");
    renderWithExistingLog();
    const apply = await screen.findByRole("button", { name: ja.teamsAdmin.ocr.results.applyButton });
    const dialog = apply.closest('[role="dialog"]') as HTMLElement;
    fireEvent.click(within(dialog).getByRole("button", { name: ja.teamsAdmin.ocr.results.cancelButton }));
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: ja.teamsAdmin.ocr.results.applyButton })).not.toBeInTheDocument(),
    );

    // fix5 D3: 変更 0 件の保存は RPC を呼ばないので、メモを直して保存させる
    fireEvent.change(screen.getByTestId("team-practice-log-note-1"), { target: { value: "既存のログ (直した)" } });
    fireEvent.click(document.querySelector('[data-testid="team-practice-log-submit-button"]')!);
    await waitFor(() => expect(rpc.mock.calls.some((c) => c[0] === "save_team_practice_logs")).toBe(true));
    await waitFor(() => expect(navigations()).toContain("/teams-admin/team-1?tab=practices"));

    expect(consumeCalls()).toEqual([]);
    expect(setItem.mock.calls.some((c) => c[0] === MARKER_KEY)).toBe(false);
    expect(window.localStorage.getItem(MARKER_KEY)).toBeNull();
  });

  it("反映してから保存すると consume する (対照)", async () => {
    renderWithExistingLog();
    fireEvent.click(await screen.findByRole("button", { name: ja.teamsAdmin.ocr.results.applyButton }));
    // 既存ログがあるので上書き / 追加の確認が出る。上書きを選ぶ
    const overwrite = await screen.findByRole("button", { name: ja.teamsAdmin.practiceLog.overwriteConfirm.confirmLabel });
    fireEvent.click(overwrite);
    fireEvent.click(document.querySelector('[data-testid="team-practice-log-submit-button"]')!);
    // fix5 Contract v2: 上書きで既存ログが消えるので、保存時に削除確認が出る。了承する
    const deleteConfirm = await screen.findByRole("dialog");
    expect(deleteConfirm.textContent).toContain("太郎");
    const accept = within(deleteConfirm)
      .getAllByRole("button")
      .find((b) => b.textContent !== ja.common.cancel);
    fireEvent.click(accept!);
    await waitFor(() => expect(consumeCalls()).toHaveLength(1));
    expect(rpc.mock.calls.find((c) => c[0] === "save_team_practice_logs")?.[1]).toEqual(
      expect.objectContaining({ p_delete_log_ids: ["log-existing"] }),
    );
    expect(consumeCalls()[0]!.p_id).toBe(H);
  });
});

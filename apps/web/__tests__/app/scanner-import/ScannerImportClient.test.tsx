/**
 * scanner-import/[handoffId]/_client/ScannerImportClient.tsx — 取り込み先 (チームの練習) を選ぶ (web)
 *
 * 仕様: docs/specs/scanner-handoff.md §1.6 (チーム、web) / §2 W7 / §3、付録 A-2 (案 1)
 * 成功条件: 29 / 30 (開き直し) / 47 / 51
 *
 * 前提 (★ は QA が決めた名前・形):
 *   ★ default export ScannerImportClient({ handoffId, payload, createdAt, adminTeams })
 *     adminTeams: Array<{ id: string; name: string }> (page.tsx が渡す、自分が管理者のチーム)
 *   日付の初期値は createdAt の JST 日付 (日付の入力欄に yyyy-MM-dd で出る)。選び直せる
 *   その日の練習は useAuth().supabase の practices から読む (タイトルで表示)。
 *   練習を選ぶと router.push(`/teams-admin/{teamId}/practices/{practiceId}/logs?scannerHandoff={id}`) (@/i18n/navigation)
 *   管理者のチームが無ければ「管理者になっているチームがありません」+ アプリから取り込める案内。個人の取り込みは出さない
 *   localStorage に scannerHandoffSaved:{userId}:{handoffId} があれば、選択を出さず consume(handoffId, その値) だけ行い
 *   「すでに保存されています」。成功したらマーカーを消す
 *   新しく作る (PracticeBasicForm → TeamPracticesAPI.create → logs へ) は手動確認 (Phase B) に回す
 */

import React from "react";
import { renderWithI18n as render, screen, waitFor, fireEvent } from "@/__tests__/helpers/teamQueryTestUtils";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { buildAuthContext } from "@/__tests__/utils/authContext";
import { createTableFake, type RpcResult } from "./supabaseTableFake";

vi.mock("@/contexts/AuthProvider");
vi.mock("@/contexts");
vi.mock("@/i18n/navigation");

import { useAuth } from "@/contexts/AuthProvider";
import { useAuth as useAuthBarrel } from "@/contexts";
import { useRouter } from "@/i18n/navigation";
import ScannerImportClient from "../../../app/[locale]/(authenticated)/scanner-import/[handoffId]/_client/ScannerImportClient";

const H = "8f5b8c2e-1a2b-4c3d-9e8f-0123456789ab";
const MARKER_KEY = `scannerHandoffSaved:user-1:${H}`;

const PAYLOAD = {
  menu: { distance: 100, repCount: 6, setCount: 3, circle: 90, description: "6x3x100" },
  swimmers: [
    { no: 1, name: "山田", style: "Fr", times: [60.1, null] },
    { no: 2, name: "佐藤", style: "Br", times: [70.2] },
  ],
};

type ClientProps = {
  handoffId: string;
  payload: typeof PAYLOAD;
  createdAt: string;
  adminTeams: Array<{ id: string; name: string }>;
};
const Client = ScannerImportClient as unknown as React.FC<ClientProps>;

function setup(opts: { practices?: unknown[]; consume?: RpcResult } = {}) {
  const fake = createTableFake({
    tables: { practices: opts.practices ?? [] },
    rpc: { consume_scanner_handoff: opts.consume ?? { data: "ok", error: null } },
  });
  const auth = buildAuthContext({ supabase: fake.supabase, user: { id: "user-1", email: "taro@example.com" } });
  vi.mocked(useAuth).mockReturnValue(auth);
  vi.mocked(useAuthBarrel).mockReturnValue(auth);
  return fake;
}

function renderClient(over: Partial<ClientProps> = {}) {
  return render(
    <Client
      handoffId={H}
      payload={PAYLOAD}
      createdAt="2026-12-05T15:30:00+00:00"
      adminTeams={[{ id: "team-1", name: "QA高校水泳部" }]}
      {...over}
    />,
  );
}

const pageText = () => document.body.textContent ?? "";

/** チームを選ぶ段があれば、そのチームを選ぶ (ボタン・ラジオ・select のどれでも) */
function chooseTeamIfAsked(teamId: string, name: string) {
  const select = Array.from(document.querySelectorAll("select")).find((s) =>
    Array.from(s.options).some((o) => o.value === teamId),
  );
  if (select) {
    fireEvent.change(select, { target: { value: teamId } });
    return;
  }
  const el = screen.queryByRole("button", { name: new RegExp(name) }) ?? screen.queryByLabelText(new RegExp(name));
  if (el) fireEvent.click(el);
}

beforeEach(() => {
  window.localStorage.clear();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("ScannerImportClient", () => {
  it("要約 (距離・本数・セット・選手数) を出す", async () => {
    setup();
    renderClient();
    await waitFor(() => expect(pageText()).toMatch(/100\s*m/));
    expect(pageText()).toMatch(/2\s*人/);
  });

  it("日付の初期値は createdAt の JST 日付 (UTC 15:30 → 翌日) (成功条件 51)", async () => {
    setup();
    renderClient();
    expect(await screen.findByDisplayValue("2026-12-06")).toBeInTheDocument();
  });

  it("日付の初期値は UTC 14:59 なら同じ日", async () => {
    setup();
    renderClient({ createdAt: "2026-12-05T14:59:00+00:00" });
    expect(await screen.findByDisplayValue("2026-12-05")).toBeInTheDocument();
  });

  it("その日の練習を選ぶと、logs ページを ?scannerHandoff 付きで開く (成功条件 29)", async () => {
    setup({ practices: [{ id: "p-1", team_id: "team-1", date: "2026-12-06", title: "朝練", place: "市民プール" }] });
    renderClient();
    await waitFor(() => expect(pageText()).toMatch(/QA高校水泳部/));
    chooseTeamIfAsked("team-1", "QA高校水泳部");
    fireEvent.click(await screen.findByText(/朝練/));

    const router = useRouter();
    await waitFor(() =>
      expect(router.push).toHaveBeenCalledWith(`/teams-admin/team-1/practices/p-1/logs?scannerHandoff=${H}`),
    );
  });

  it("「新しく作る」を出す", async () => {
    setup();
    renderClient();
    await waitFor(() => expect(pageText()).toMatch(/QA高校水泳部/));
    chooseTeamIfAsked("team-1", "QA高校水泳部");
    expect(await screen.findByText(/新しく作る/)).toBeInTheDocument();
  });

  it("管理者のチームが無ければ専用の案内を出し、個人への取り込みは出さない (成功条件 47)", async () => {
    setup();
    renderClient({ adminTeams: [] });
    await waitFor(() => expect(pageText()).toMatch(/管理者になっているチームがありません/));
    expect(pageText()).toMatch(/アプリ/);
    expect(pageText()).not.toMatch(/自分の練習に取り込む/);
    expect(screen.queryByText(/新しく作る/)).toBeNull();
  });

  it("保存済みのマーカーがあれば、選択を出さず consume だけ行い、成功したらマーカーを消す (成功条件 30)", async () => {
    window.localStorage.setItem(MARKER_KEY, "p-saved");
    const fake = setup();
    renderClient();

    await waitFor(() => expect(fake.rpcCalls("consume_scanner_handoff")).toHaveLength(1));
    const args = fake.rpcCalls("consume_scanner_handoff")[0]!;
    expect(args.p_id).toBe(H);
    expect(args.p_practice_id).toBe("p-saved");
    await waitFor(() => expect(pageText()).toMatch(/すでに保存されています/));
    await waitFor(() => expect(window.localStorage.getItem(MARKER_KEY)).toBeNull());
    expect(screen.queryByText(/新しく作る/)).toBeNull();
    expect(useRouter().push).not.toHaveBeenCalled();
  });

  it("別のユーザーのマーカーは使わない", async () => {
    window.localStorage.setItem(`scannerHandoffSaved:someone-else:${H}`, "p-saved");
    const fake = setup();
    renderClient();
    await waitFor(() => expect(pageText()).toMatch(/QA高校水泳部/));
    expect(fake.rpcCalls("consume_scanner_handoff")).toEqual([]);
  });
});

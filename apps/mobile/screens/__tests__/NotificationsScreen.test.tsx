// =============================================================================
// NotificationsScreen.test.tsx — ヘッダーのお知らせ (ベル) から開く画面
// =============================================================================
// Sprint Contract v1 (2026-12-18 mobile 共通ヘッダー + 5タブ):
//   - チームのお知らせと記録 FB を1本のリストに新しい順で並べる (絞り込みチップは作らない: PM 決定 6)
//   - FB 行を押すと Competitions タブに openRecord が渡る (navigate("MainTabs", { screen: "Competitions", params: { openRecord } }))
//   - チームのお知らせの行を押すと本文をポップアップで出す (旧ホームの DashboardNoticesSection と同じ)
//   - 承認済みかつ有効なチームのお知らせだけが対象。所属チームなしでも落ちない。FB の作者名が null でも落ちない
//   - loading / error (再試行) / empty の3状態
//   - 画面に入ったら、お知らせを最後に開いた時刻 (AsyncStorage、userId ごと) を今に更新する
// 旧 components/dashboard/__tests__/DashboardNoticesSection.test.tsx の「お知らせ」の観点 (行はタイトル、押すと本文。承認待ちのチームは出さない) はここへ移した。
// ヘッダーの赤い点が消えることは TabScreenHeader.test.tsx が見る。
//
// 前提 (★ = QA が決めた形。実装と食い違うときは QA に相談):
//   ★ 3状態の testID: notifications-loading / notifications-error / notifications-empty
//   ★ エラーの再試行ボタンの文言は common.retry (ErrorView と同じ)
//   ★ 記録 FB は useReceivedRecordFeedbacksQuery から取り、1行は ReceivedRecordFeedback (headerNoticesHarness の receivedFeedback())
//   ★ 新しさは チームのお知らせ = updated_at (created_at と同じ値にしてある)、FB = updated_at で比べる
//   ★ lastOpenedAt は ISO 8601 の文字列で保存する
//   - FB の行は押せる要素で、文字に作者名・大会名・本文の抜粋を含む
// =============================================================================

import React from "react";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ja from "@apps/shared/messages/ja.json";
import {
  USER_ID,
  announcement,
  byTestId,
  errorState,
  h,
  lastOpenedKey,
  loadedState,
  loadingState,
  membership,
  receivedFeedback,
  renderWithQueryClient,
  resetHeaderNotices,
} from "./headerNoticesHarness";
import { NotificationsScreen } from "../NotificationsScreen";

const KAIHO = membership("team-1", "スイムクラブ海峰");
const follows = (a: HTMLElement, b: HTMLElement) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);

beforeEach(() => resetHeaderNotices());

function seedMixed() {
  h.teams = [KAIHO];
  h.announcements = {
    "team-1": [
      announcement("a-new", "team-1", "2026-12-18T10:00:00Z"),
      announcement("a-old", "team-1", "2026-12-10T00:00:00Z"),
    ],
  };
  h.received = loadedState([
    receivedFeedback("fb-mid", "2026-12-15T00:00:00Z"),
    receivedFeedback("fb-oldest", "2026-12-01T00:00:00Z"),
  ]);
}

describe("NotificationsScreen — 並び", () => {
  it("チームのお知らせと記録 FB を1本のリストに新しい順で並べる", () => {
    seedMixed();
    renderWithQueryClient(<NotificationsScreen />);

    const aNew = screen.getByText(/お知らせ a-new/);
    const fbMid = screen.getByText(/コメント fb-mid/);
    const aOld = screen.getByText(/お知らせ a-old/);
    const fbOldest = screen.getByText(/コメント fb-oldest/);
    expect(follows(aNew, fbMid)).toBe(true);
    expect(follows(fbMid, aOld)).toBe(true);
    expect(follows(aOld, fbOldest)).toBe(true);
  });

  // 予約公開 (start_at) のお知らせは公開された時刻で並べる (Phase B の Medium)。
  // 修正前は updated_at で並べていたので、前に作って今公開されたお知らせが一番下に出ていた
  it("予約公開のお知らせは start_at (公開された時刻) で並べ、作成・更新が古くても先頭に来る", () => {
    h.teams = [KAIHO];
    h.announcements = {
      "team-1": [
        announcement("a-recent", "team-1", "2026-12-17T00:00:00Z"),
        announcement("a-sched", "team-1", "2026-12-01T00:00:00Z", { start_at: "2026-12-18T00:00:00Z" }),
      ],
    };
    h.received = loadedState([receivedFeedback("fb-mid", "2026-12-15T00:00:00Z")]);
    renderWithQueryClient(<NotificationsScreen />);

    const sched = screen.getByText(/お知らせ a-sched/);
    expect(follows(sched, screen.getByText(/お知らせ a-recent/))).toBe(true);
    expect(follows(sched, screen.getByText(/コメント fb-mid/))).toBe(true);
  });

  it("start_at が updated_at より古いお知らせは、従来どおり updated_at で並べる", () => {
    h.teams = [KAIHO];
    h.announcements = {
      "team-1": [
        announcement("a-edited", "team-1", "2026-12-16T00:00:00Z", { start_at: "2026-12-01T00:00:00Z" }),
        announcement("a-recent", "team-1", "2026-12-17T00:00:00Z"),
      ],
    };
    h.received = loadedState([receivedFeedback("fb-mid", "2026-12-15T00:00:00Z")]);
    renderWithQueryClient(<NotificationsScreen />);

    const edited = screen.getByText(/お知らせ a-edited/);
    expect(follows(screen.getByText(/お知らせ a-recent/), edited)).toBe(true);
    expect(follows(edited, screen.getByText(/コメント fb-mid/))).toBe(true);
  });

  it("所属チームが無くても落ちず、記録 FB だけを出す", () => {
    h.teams = [];
    h.received = loadedState([receivedFeedback("fb-1", "2026-12-15T00:00:00Z")]);
    renderWithQueryClient(<NotificationsScreen />);
    expect(screen.getByText(/コメント fb-1/)).toBeTruthy();
  });

  it("承認済みかつ有効なチームのお知らせだけを対象にする", () => {
    h.teams = [
      KAIHO,
      membership("team-pending", "承認待ち", { status: "pending", is_active: null }),
      membership("team-left", "脱退済み", { is_active: false }),
    ];
    h.announcements = {
      "team-1": [announcement("a1", "team-1", "2026-12-18T10:00:00Z")],
      "team-pending": [announcement("p1", "team-pending", "2026-12-18T11:00:00Z")],
      "team-left": [announcement("l1", "team-left", "2026-12-18T12:00:00Z")],
    };
    renderWithQueryClient(<NotificationsScreen />);

    expect(h.calls.announcementTeamIds.length).toBeGreaterThan(0);
    for (const ids of h.calls.announcementTeamIds) expect([...ids]).toEqual(["team-1"]);
    expect(screen.getByText(/お知らせ a1/)).toBeTruthy();
    expect(screen.queryByText(/お知らせ p1/)).toBeNull();
    expect(screen.queryByText(/お知らせ l1/)).toBeNull();
  });
});

describe("NotificationsScreen — 記録 FB の行", () => {
  it("作者名・大会名・本文の抜粋を出し、押すと大会タブに openRecord を渡す", () => {
    h.received = loadedState([receivedFeedback("fb-1", "2026-12-15T00:00:00Z")]);
    renderWithQueryClient(<NotificationsScreen />);

    const fbRow = screen.getByRole("button", { name: /コメント fb-1/ });
    expect(fbRow.textContent).toContain("田中コーチ");
    expect(fbRow.textContent).toContain("秋季大会");

    fireEvent.click(fbRow);

    expect(h.navigate).toHaveBeenCalledWith("MainTabs", {
      screen: "Competitions",
      params: {
        openRecord: {
          recordId: "rec-fb-1",
          competitionId: "comp-1",
          competitionTitle: "秋季大会",
          competitionDate: "2026-11-20",
          requestKey: expect.any(String),
        },
      },
    });
  });

  it("作者名が null (退会・チーム外) でも落ちず、本文を出し、「null」と書かない", () => {
    h.received = loadedState([
      receivedFeedback("fb-anon", "2026-12-15T00:00:00Z", { author_id: null, author_name: null }),
    ]);
    renderWithQueryClient(<NotificationsScreen />);

    const fbRow = screen.getByRole("button", { name: /コメント fb-anon/ });
    expect(fbRow.textContent).not.toMatch(/null|undefined/);
  });

  it("大会に紐づかない記録の FB (大会名・大会日が null) でも落ちない", () => {
    h.received = loadedState([
      receivedFeedback("fb-nocomp", "2026-12-15T00:00:00Z", {
        competition_id: null,
        competition_title: null,
        competition_date: null,
      }),
    ]);
    renderWithQueryClient(<NotificationsScreen />);
    const fbRow = screen.getByRole("button", { name: /コメント fb-nocomp/ });
    expect(fbRow.textContent).not.toMatch(/null|undefined/);
  });
});

describe("NotificationsScreen — チームのお知らせの行", () => {
  it("行には本文を出さず、押すとポップアップで本文を出す", () => {
    h.teams = [KAIHO];
    h.announcements = {
      "team-1": [announcement("a1", "team-1", "2026-12-18T10:00:00Z", { content: "年末年始はお休みです" })],
    };
    renderWithQueryClient(<NotificationsScreen />);

    expect(screen.queryByText("年末年始はお休みです")).toBeNull();
    fireEvent.click(screen.getByText(/お知らせ a1/));
    expect(screen.getByText("年末年始はお休みです")).toBeTruthy();
  });
});

describe("NotificationsScreen — loading / error / empty", () => {
  it("記録 FB の読み込み中は notifications-loading を出す", () => {
    h.teams = [KAIHO];
    h.received = loadingState();
    const { container } = renderWithQueryClient(<NotificationsScreen />);
    expect(byTestId(container, "notifications-loading")).not.toBeNull();
    expect(byTestId(container, "notifications-empty")).toBeNull();
  });

  it("チーム一覧の読み込み中も notifications-loading を出す", () => {
    h.teamsState = { ...h.teamsState, isLoading: true };
    const { container } = renderWithQueryClient(<NotificationsScreen />);
    expect(byTestId(container, "notifications-loading")).not.toBeNull();
    expect(byTestId(container, "notifications-empty")).toBeNull();
  });

  it("記録 FB の取得に失敗したら notifications-error と再試行を出し、再試行で取り直す", async () => {
    h.teams = [KAIHO];
    const failed = errorState<unknown[]>();
    h.received = failed;
    const { container } = renderWithQueryClient(<NotificationsScreen />);

    expect(byTestId(container, "notifications-error")).not.toBeNull();
    expect(byTestId(container, "notifications-empty")).toBeNull();
    await act(async () => {
      fireEvent.click(screen.getByText(ja.common.retry));
    });
    await waitFor(() => expect(failed.refetch).toHaveBeenCalled());
  });

  it("チーム一覧の取得に失敗したら notifications-error を出す", () => {
    h.teamsState = { ...h.teamsState, isError: true };
    const { container } = renderWithQueryClient(<NotificationsScreen />);
    expect(byTestId(container, "notifications-error")).not.toBeNull();
  });

  it("お知らせも FB も無ければ notifications-empty を出す", () => {
    h.teams = [KAIHO];
    const { container } = renderWithQueryClient(<NotificationsScreen />);
    expect(byTestId(container, "notifications-empty")).not.toBeNull();
    expect(byTestId(container, "notifications-loading")).toBeNull();
    expect(byTestId(container, "notifications-error")).toBeNull();
  });
});

describe("NotificationsScreen — 最後に開いた時刻", () => {
  it("画面に入ると、自分の userId のキーに今の時刻 (ISO 8601) を保存する", async () => {
    const before = Date.now();
    renderWithQueryClient(<NotificationsScreen />);

    await waitFor(() => expect(AsyncStorage.setItem).toHaveBeenCalledWith(lastOpenedKey(USER_ID), expect.any(String)));
    const saved = vi.mocked(AsyncStorage.setItem).mock.calls.find(([k]) => k === lastOpenedKey(USER_ID))![1];
    const savedAt = Date.parse(saved);
    expect(Number.isNaN(savedAt)).toBe(false);
    expect(savedAt).toBeGreaterThanOrEqual(before - 1000);
    expect(savedAt).toBeLessThanOrEqual(Date.now() + 1000);
  });
});

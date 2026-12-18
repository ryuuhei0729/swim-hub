// =============================================================================
// TabScreenHeader.test.tsx — 5タブ共通のヘッダー (画面名 + お知らせ・ToDo・アカウントの3連ボタン)
// =============================================================================
// Sprint Contract v1 (2026-12-18 mobile 共通ヘッダー + 5タブ) の自動テスト項目のうち、ヘッダー単体で見るもの:
//   - 左に画面名、右に header-notifications / header-todo / header-account の3ボタン
//   - ToDo のバッジ = ToDo 画面の行数 (出欠はイベント単位)。0 件なら出さない。formatBadgeCount に従う (100 以上は "99+")
//   - お知らせの赤い点 (useNotificationsBadge):
//       未読 FB があれば出る / lastOpenedAt より新しいチームのお知らせがあれば出る / どちらも無ければ出ない /
//       お知らせ画面を開くと後者は消える (全ヘッダーで即座に) / 保存値の無い初回は出さず、今の時刻を保存する /
//       保存キーは userId ごと (swimhub:notifications:lastOpenedAt:${userId})
//   - 承認済みかつ有効なチームのお知らせだけが点の対象
// 3ボタンを押したときの実際の遷移 (stack に積まれ、戻るとタブに戻る) は
// __tests__/navigation-integration/headerTabs.integration.test.tsx が見る。
// このファイルは screens/__tests__/headerNoticesHarness を共有するため screens/__tests__ に置く。
//
// 前提 (★ = QA が決めた形。実装と食い違うときは QA に相談):
//   - export const TabScreenHeader: React.FC<{ title: string }>  (components/navigation/TabScreenHeader.tsx)
//   ★ ToDo のバッジの testID: header-todo-badge (中の文字が件数)
//   ★ お知らせの赤い点の testID: header-notifications-dot
//   ★ lastOpenedAt は ISO 8601 の文字列で保存する
//   - 未読 FB は useUnreadRecordFeedbacksQuery (既存 RPC) から判定する (受信一覧の read_at も同じ状態にしてある)
//   - 点の状態をモジュール内で持つ実装でもテスト間で漏れないよう、点のテストは毎回別の userId を使う
// =============================================================================

import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, waitFor } from "@testing-library/react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  announcement,
  attendanceItem,
  byTestId,
  entryItem,
  h,
  lastOpenedKey,
  loadedState,
  membership,
  receivedFeedback,
  renderWithQueryClient,
  resetHeaderNotices,
  setUser,
  unreadFeedback,
  unrecordedItem,
} from "./headerNoticesHarness";
import { TabScreenHeader } from "@/components/navigation/TabScreenHeader";
import { NotificationsScreen } from "../NotificationsScreen";

const KAIHO = membership("team-1", "スイムクラブ海峰");

let userSeq = 0;
/** 点のテストごとに別の userId を使う */
function freshUser(): string {
  userSeq += 1;
  const id = `user-dot-${userSeq}`;
  setUser(id);
  return id;
}

const dots = (root: ParentNode) => root.querySelectorAll('[testid="header-notifications-dot"]');

/** AsyncStorage の読み込みが終わるのを待つ (点が「出ない」ことを確かめる前に) */
async function waitStorageRead(userId: string) {
  await waitFor(() => expect(AsyncStorage.getItem).toHaveBeenCalledWith(lastOpenedKey(userId)));
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
}

beforeEach(() => resetHeaderNotices());

describe("TabScreenHeader — 画面名と3ボタン", () => {
  it("画面名と header-notifications / header-todo / header-account の3ボタンを出す", () => {
    const { container, getByText } = renderWithQueryClient(<TabScreenHeader title="練習" />);
    expect(getByText("練習")).toBeTruthy();
    for (const id of ["header-notifications", "header-todo", "header-account"]) {
      expect(byTestId(container, id), id).not.toBeNull();
    }
  });
});

describe("TabScreenHeader — ToDo のバッジ", () => {
  it("ToDo の行数 (出欠はイベント単位: 2 + エントリー 1 + 記録 1) を出す", () => {
    h.teams = [KAIHO];
    h.attendance = loadedState([
      attendanceItem("team-1", "スイムクラブ海峰", "p1", "合同練習"),
      attendanceItem("team-1", "スイムクラブ海峰", "p2", "朝練"),
    ]);
    h.entries = loadedState([entryItem("team-1", "スイムクラブ海峰", "comp-9", "春季選手権", "2027-03-20")]);
    h.unrecorded = loadedState([unrecordedItem("comp-2", "秋季記録会", "2026-11-23")]);
    const { container } = renderWithQueryClient(<TabScreenHeader title="ホーム" />);
    expect(byTestId(container, "header-todo-badge")?.textContent).toBe("4");
  });

  it("0 件ならバッジを出さない", () => {
    h.teams = [KAIHO];
    const { container } = renderWithQueryClient(<TabScreenHeader title="ホーム" />);
    expect(byTestId(container, "header-todo-badge")).toBeNull();
  });

  it("100 件以上は 99+ と出す (formatBadgeCount)", () => {
    h.teams = [KAIHO];
    h.attendance = loadedState(
      Array.from({ length: 120 }, (_, i) => attendanceItem("team-1", "スイムクラブ海峰", `p${i}`, `練習${i}`)),
    );
    const { container } = renderWithQueryClient(<TabScreenHeader title="ホーム" />);
    expect(byTestId(container, "header-todo-badge")?.textContent).toBe("99+");
  });

  it("99 件はそのまま 99 と出す (境界)", () => {
    h.teams = [KAIHO];
    h.attendance = loadedState(
      Array.from({ length: 99 }, (_, i) => attendanceItem("team-1", "スイムクラブ海峰", `p${i}`, `練習${i}`)),
    );
    const { container } = renderWithQueryClient(<TabScreenHeader title="ホーム" />);
    expect(byTestId(container, "header-todo-badge")?.textContent).toBe("99");
  });
});

describe("TabScreenHeader — お知らせの赤い点 (useNotificationsBadge)", () => {
  it("未読の記録 FB があれば出す (チームのお知らせが古くても)", async () => {
    const uid = freshUser();
    h.storage.set(lastOpenedKey(uid), "2026-12-17T00:00:00.000Z");
    h.teams = [KAIHO];
    h.announcements = { "team-1": [announcement("a-old", "team-1", "2026-12-01T00:00:00Z")] };
    h.unread = loadedState([unreadFeedback("fb-1", "2026-12-10T00:00:00Z")]);
    h.received = loadedState([receivedFeedback("fb-1", "2026-12-10T00:00:00Z", { read_at: null })]);
    const { container } = renderWithQueryClient(<TabScreenHeader title="ホーム" />);
    await waitFor(() => expect(dots(container)).toHaveLength(1));
  });

  it("lastOpenedAt より新しいチームのお知らせがあれば出す", async () => {
    const uid = freshUser();
    h.storage.set(lastOpenedKey(uid), "2026-01-01T00:00:00.000Z");
    h.teams = [KAIHO];
    h.announcements = { "team-1": [announcement("a-new", "team-1", "2026-02-01T00:00:00Z")] };
    const { container } = renderWithQueryClient(<TabScreenHeader title="ホーム" />);
    await waitFor(() => expect(dots(container)).toHaveLength(1));
  });

  it("未読 FB も新しいお知らせも無ければ出さない", async () => {
    const uid = freshUser();
    h.storage.set(lastOpenedKey(uid), "2026-03-01T00:00:00.000Z");
    h.teams = [KAIHO];
    h.announcements = { "team-1": [announcement("a-old", "team-1", "2026-02-01T00:00:00Z")] };
    h.received = loadedState([receivedFeedback("fb-read", "2026-02-15T00:00:00Z")]);
    const { container } = renderWithQueryClient(<TabScreenHeader title="ホーム" />);
    await waitStorageRead(uid);
    expect(dots(container)).toHaveLength(0);
  });

  it("保存値の無い初回は、お知らせがあっても出さず、今の時刻を自分のキーに保存する", async () => {
    const uid = freshUser();
    h.teams = [KAIHO];
    h.announcements = { "team-1": [announcement("a-1", "team-1", "2026-02-01T00:00:00Z")] };
    const before = Date.now();
    const { container } = renderWithQueryClient(<TabScreenHeader title="ホーム" />);

    await waitFor(() => expect(AsyncStorage.setItem).toHaveBeenCalledWith(lastOpenedKey(uid), expect.any(String)));
    const saved = vi.mocked(AsyncStorage.setItem).mock.calls.find(([k]) => k === lastOpenedKey(uid))![1];
    expect(Date.parse(saved)).toBeGreaterThanOrEqual(before - 1000);
    await waitStorageRead(uid);
    expect(dots(container)).toHaveLength(0);
  });

  it("保存キーは userId ごと。別のユーザーの保存値は読まない", async () => {
    // user-A は古い時刻 (点が出る)、いま使う user-B は新しい時刻 (点が出ない)
    const other = "user-dot-other";
    h.storage.set(lastOpenedKey(other), "2026-01-01T00:00:00.000Z");
    const uid = freshUser();
    h.storage.set(lastOpenedKey(uid), "2026-03-01T00:00:00.000Z");
    h.teams = [KAIHO];
    h.announcements = { "team-1": [announcement("a-1", "team-1", "2026-02-01T00:00:00Z")] };
    const { container } = renderWithQueryClient(<TabScreenHeader title="ホーム" />);

    await waitStorageRead(uid);
    expect(dots(container)).toHaveLength(0);
    expect(AsyncStorage.getItem).not.toHaveBeenCalledWith(lastOpenedKey(other));
  });

  it("承認待ち・脱退済みのチームのお知らせでは出さない", async () => {
    const uid = freshUser();
    h.storage.set(lastOpenedKey(uid), "2026-01-01T00:00:00.000Z");
    h.teams = [
      KAIHO,
      membership("team-pending", "承認待ち", { status: "pending", is_active: null }),
      membership("team-left", "脱退済み", { is_active: false }),
    ];
    h.announcements = {
      "team-pending": [announcement("p-1", "team-pending", "2026-02-01T00:00:00Z")],
      "team-left": [announcement("l-1", "team-left", "2026-02-01T00:00:00Z")],
    };
    const { container } = renderWithQueryClient(<TabScreenHeader title="ホーム" />);
    await waitStorageRead(uid);
    expect(dots(container)).toHaveLength(0);
    for (const ids of h.calls.announcementTeamIds) expect([...ids]).toEqual(["team-1"]);
  });

  // 予約公開 (start_at) のお知らせは、公開された時点で「新しい」 (Phase B の Medium)。
  // 修正前は updated_at (無ければ created_at) だけで比べていたので、前日に作って今日公開されたお知らせで点が出なかった
  it("予約公開: start_at が lastOpenedAt より後なら、作成・更新が前でも点を出す", async () => {
    const uid = freshUser();
    h.storage.set(lastOpenedKey(uid), "2026-03-01T00:00:00.000Z");
    h.teams = [KAIHO];
    h.announcements = {
      "team-1": [announcement("a-sched", "team-1", "2026-02-01T00:00:00Z", { start_at: "2026-03-05T00:00:00Z" })],
    };
    const { container } = renderWithQueryClient(<TabScreenHeader title="ホーム" />);
    await waitFor(() => expect(dots(container)).toHaveLength(1));
  });

  it("予約公開: start_at が updated_at より古ければ従来どおり updated_at で比べる (lastOpenedAt より前なら出さない)", async () => {
    const uid = freshUser();
    h.storage.set(lastOpenedKey(uid), "2026-03-01T00:00:00.000Z");
    h.teams = [KAIHO];
    h.announcements = {
      "team-1": [announcement("a-old", "team-1", "2026-02-01T00:00:00Z", { start_at: "2026-01-15T00:00:00Z" })],
    };
    const { container } = renderWithQueryClient(<TabScreenHeader title="ホーム" />);
    await waitStorageRead(uid);
    expect(dots(container)).toHaveLength(0);
  });

  it("予約公開: start_at が updated_at より古くても、updated_at が lastOpenedAt より後なら出す", async () => {
    const uid = freshUser();
    h.storage.set(lastOpenedKey(uid), "2026-01-20T00:00:00.000Z");
    h.teams = [KAIHO];
    h.announcements = {
      "team-1": [announcement("a-edit", "team-1", "2026-02-01T00:00:00Z", { start_at: "2026-01-15T00:00:00Z" })],
    };
    const { container } = renderWithQueryClient(<TabScreenHeader title="ホーム" />);
    await waitFor(() => expect(dots(container)).toHaveLength(1));
  });

  it("所属チームが無くても落ちない (未読 FB があれば出す)", async () => {
    const uid = freshUser();
    h.storage.set(lastOpenedKey(uid), "2026-03-01T00:00:00.000Z");
    h.teams = [];
    h.unread = loadedState([unreadFeedback("fb-1", "2026-12-10T00:00:00Z")]);
    h.received = loadedState([receivedFeedback("fb-1", "2026-12-10T00:00:00Z", { read_at: null })]);
    const { container } = renderWithQueryClient(<TabScreenHeader title="ホーム" />);
    await waitFor(() => expect(dots(container)).toHaveLength(1));
  });
});

describe("TabScreenHeader — お知らせ画面を開いたとき", () => {
  function Host({ client, open }: { client: QueryClient; open: boolean }) {
    return (
      <QueryClientProvider client={client}>
        <TabScreenHeader title="ホーム" />
        <TabScreenHeader title="練習" />
        {open && <NotificationsScreen />}
      </QueryClientProvider>
    );
  }
  const newClient = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });

  it("新しいお知らせの点は、お知らせ画面に入ると全てのヘッダーで消える", async () => {
    const uid = freshUser();
    h.storage.set(lastOpenedKey(uid), "2026-01-01T00:00:00.000Z");
    h.teams = [KAIHO];
    h.announcements = { "team-1": [announcement("a-new", "team-1", "2026-02-01T00:00:00Z")] };
    const client = newClient();
    const { container, rerender } = render(<Host client={client} open={false} />);
    await waitFor(() => expect(dots(container)).toHaveLength(2));

    rerender(<Host client={client} open />);

    await waitFor(() => expect(AsyncStorage.setItem).toHaveBeenCalledWith(lastOpenedKey(uid), expect.any(String)));
    await waitFor(() => expect(dots(container)).toHaveLength(0));
  });

  it("未読の記録 FB が残っていれば、お知らせ画面に入っても点は消えない (FB は記録を開いて既読になる)", async () => {
    const uid = freshUser();
    h.storage.set(lastOpenedKey(uid), "2026-01-01T00:00:00.000Z");
    h.teams = [KAIHO];
    h.unread = loadedState([unreadFeedback("fb-1", "2026-12-10T00:00:00Z")]);
    h.received = loadedState([receivedFeedback("fb-1", "2026-12-10T00:00:00Z", { read_at: null })]);
    const client = newClient();
    const { container, rerender } = render(<Host client={client} open={false} />);
    await waitFor(() => expect(dots(container)).toHaveLength(2));

    rerender(<Host client={client} open />);

    await waitFor(() => expect(AsyncStorage.setItem).toHaveBeenCalledWith(lastOpenedKey(uid), expect.any(String)));
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(dots(container)).toHaveLength(2);
  });
});

/**
 * PracticesScreen — 一覧の形 (2026-12-03 ユーザーと決めた形)
 *
 *   - 上のタグのボタン: 使われた回数が多い順のタグ (使われていないタグは出さない)。
 *     「すべて」のボタンは無く、選んでいるタグをもう一度押すと解除する
 *   - タグを選んでいないとき: 同じ日・同じ練習の日付と練習名は1回だけ。メニューごとに「平均」とタグを出す
 *   - タグを押すと、そのタグが付いたメニューだけを種目ごとの見出しの下に新しい順で並べる
 *     (距離・本数が違っても同じ種目なら同じカード。種目は見出しに出すので行には出さない)。
 *     選んでいるタグをもう一度押すと元に戻る
 */

import { QueryClient, QueryClientProvider, onlineManager } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import React from "react";
import { afterEach, describe, expect, it, vi, beforeEach } from "vitest";
import type { PracticeLogWithTags, PracticeTag, PracticeWithLogs } from "@swim-hub/shared/types";

vi.mock("@react-navigation/native", () => ({
  useNavigation: () => ({
    navigate: vi.fn(),
    goBack: vi.fn(),
    setOptions: vi.fn(),
  }),
  useFocusEffect: (callback: () => void) => {
    React.useEffect(() => {
      callback();
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
  },
}));

vi.mock("@shopify/flash-list", () => ({
  FlashList: ({
    data,
    renderItem,
    keyExtractor,
    ListEmptyComponent,
    refreshControl,
    ...props
  }: {
    data?: unknown[];
    renderItem?: (info: { item: unknown; index: number }) => React.ReactNode;
    keyExtractor?: (item: unknown, index: number) => string | number;
    ListEmptyComponent?: React.ReactNode;
    refreshControl?: React.ReactNode;
  } & Record<string, unknown>) =>
    React.createElement(
      "div",
      props,
      refreshControl ?? null,
      data && data.length > 0
        ? data.map((item, index) =>
            React.createElement(
              "div",
              { key: keyExtractor ? keyExtractor(item, index) : index },
              renderItem ? renderItem({ item, index }) : null,
            ),
          )
        : (ListEmptyComponent ?? null),
    ),
}));

vi.mock("@/hooks/useDayDetailHandlers", () => ({
  useDayDetailHandlers: () => ({
    isDeleting: false,
    setIsDeleting: vi.fn(),
    handleEntryPress: vi.fn(),
    handleAddPractice: vi.fn(),
    handleAddRecord: vi.fn(),
    handleEditPractice: vi.fn(),
    handleDeletePractice: vi.fn(),
    handleAddPracticeLog: vi.fn(),
    handleEditPracticeLog: vi.fn(),
    handleDeletePracticeLog: vi.fn(),
    handleEditRecord: vi.fn(),
    handleDeleteRecord: vi.fn(),
    handleEditEntry: vi.fn(),
    handleDeleteEntry: vi.fn(),
    handleAddEntry: vi.fn(),
    handleEditCompetition: vi.fn(),
    handleDeleteCompetition: vi.fn(),
  }),
}));

// DayDetailModal を props キャプチャ用スタブに差し替える (このテストの唯一の関心事)
const capturedModalProps = vi.hoisted(() => ({
  current: null as null | Record<string, unknown>,
}));
vi.mock("@/components/calendar", () => ({
  DayDetailModal: (props: Record<string, unknown>) => {
    if (props.visible) {
      capturedModalProps.current = props;
    }
    return null;
  },
  CalendarView: () => null,
}));

const apiMocks = vi.hoisted(() => ({
  getPracticeTags: vi.fn(),
  getPractices: vi.fn(),
  getCalendarEntries: vi.fn(),
}));

vi.mock("@apps/shared/api/practices", () => ({
  PracticeAPI: class {
    getPracticeTags = apiMocks.getPracticeTags;
    getPractices = apiMocks.getPractices;
  },
}));

vi.mock("@apps/shared/api/dashboard", () => ({
  DashboardAPI: class {
    getCalendarEntries = apiMocks.getCalendarEntries;
  },
}));

const USER_ID = "user-1";
vi.mock("@/contexts/AuthProvider", () => ({
  useAuth: () => ({ supabase: {}, user: { id: USER_ID } }),
}));

import { PracticesScreen } from "../PracticesScreen";

const tag = (id: string, name: string, color: string): PracticeTag => ({
  id,
  user_id: USER_ID,
  name,
  color,
  created_at: "",
  updated_at: "",
});
const GOAL = tag("t-goal", "ゴールセット", "#DC2626");
const KICK = tag("t-kick", "キック", "#047857");
const UNUSED = tag("t-unused", "使っていないタグ", "#4B5563");

function makeLog(
  id: string,
  overrides: Partial<PracticeLogWithTags> & {
    tags?: PracticeTag[];
    times?: number[];
  } = {},
): PracticeLogWithTags {
  const { tags = [], times = [], ...rest } = overrides;
  return {
    id,
    user_id: USER_ID,
    practice_id: "p",
    style: "Fr",
    swim_category: "Swim",
    rep_count: 6,
    set_count: 3,
    distance: 100,
    circle: 90,
    note: null,
    created_at: "",
    updated_at: "",
    practice_times: times.map((time, i) => ({
      id: `${id}-${i}`,
      user_id: USER_ID,
      practice_log_id: id,
      set_number: 1,
      rep_number: i + 1,
      time,
      created_at: "",
    })),
    practice_log_tags: tags.map((t) => ({
      practice_tag_id: t.id,
      practice_tags: t,
    })),
    ...rest,
  };
}

const practice = (
  id: string,
  date: string,
  title: string,
  logs: PracticeLogWithTags[],
): PracticeWithLogs => ({
  id,
  user_id: USER_ID,
  date,
  title,
  place: "辰巳",
  note: null,
  created_at: `${date}T06:00:00Z`,
  updated_at: `${date}T06:00:00Z`,
  practice_logs: logs,
});

const PRACTICES: PracticeWithLogs[] = [
  practice("p1", "2026-12-02", "朝練", [
    makeLog("l1", { tags: [GOAL], times: [68.2, 68.6] }),
    makeLog("l2", {
      distance: 50,
      rep_count: 8,
      set_count: 1,
      style: "Fly",
      tags: [KICK],
    }),
  ]),
  practice("p2", "2026-11-25", "朝練", [
    makeLog("l3", { rep_count: 4, tags: [GOAL], times: [67.9] }),
  ]),
  practice("p3", "2026-11-20", "夕練", [
    makeLog("l4", {
      distance: 50,
      rep_count: 8,
      set_count: 2,
      style: "Fly",
      tags: [GOAL],
    }),
  ]),
];

function renderScreen() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <PracticesScreen />
    </QueryClientProvider>,
  );
}

const chipLabels = () =>
  Array.from(document.querySelectorAll<HTMLElement>('[testid^="practice-tag-chip-"]')).map(
    (el) => el.textContent,
  );
const menuButtons = () =>
  Array.from(document.querySelectorAll<HTMLElement>("button[accessibilitylabel]"))
    .map((el) => el.getAttribute("accessibilitylabel"))
    .filter((label): label is string => !!label && /m × /.test(label));

describe("PracticesScreen — 一覧の形", () => {
  beforeEach(() => {
    capturedModalProps.current = null;
    apiMocks.getPracticeTags.mockResolvedValue([UNUSED, KICK, GOAL]);
    apiMocks.getPractices.mockResolvedValue(PRACTICES);
    apiMocks.getCalendarEntries.mockResolvedValue([]);
  });

  it("タグのボタンは使われた回数が多い順で、「すべて」は無く、使われていないタグは出さない", async () => {
    renderScreen();
    await waitFor(() => expect(chipLabels()).toEqual(["ゴールセット", "キック"]));
  });

  it("タグを選んでいないときは、同じ練習の練習名は1回だけで、メニューごとに平均とタグを出す", async () => {
    renderScreen();
    await screen.findByText("2026年12月");
    // 12/2 の朝練は2メニューあるが、練習名は1回だけ (11/25 の朝練と合わせて2回)
    expect(screen.getAllByText("朝練")).toHaveLength(2);
    expect(menuButtons()).toEqual([
      "朝練 100m × 6 × 3",
      "朝練 50m × 8",
      "朝練 100m × 4 × 3",
      "夕練 50m × 8 × 2",
    ]);
    // 平均 (68.2 と 68.6 → 1:08.40)。タイムが無いメニューには平均を出さない
    expect(screen.getByText("1:08.40")).toBeTruthy();
    expect(screen.getAllByText("平均")).toHaveLength(2);
  });

  it("タグを選んでいないときも、キック・プルのメニューは種目の後ろに Kick / Pull を付ける (Swim は付けない)", async () => {
    apiMocks.getPractices.mockResolvedValue([
      practice("p1", "2026-12-02", "朝練", [
        makeLog("swim", { distance: 100 }),
        makeLog("kick", { distance: 50, swim_category: "Kick" }),
        makeLog("pull", { distance: 200, swim_category: "Pull", circle: null }),
      ]),
    ]);
    renderScreen();
    await screen.findByText("2026年12月");
    expect(screen.getByText(`@1'30" 自由形`)).toBeTruthy();
    expect(screen.getByText(`@1'30" 自由形 Kick`)).toBeTruthy();
    expect(screen.getByText("自由形 Pull")).toBeTruthy();
  });

  it("タグを押すと、そのタグが付いたメニューだけを種目ごとの見出しの下に新しい順で並べ、もう一度押すと戻る", async () => {
    renderScreen();
    await waitFor(() => expect(chipLabels()).toContain("ゴールセット"));

    fireEvent.click(document.querySelector('[testid="practice-tag-chip-t-goal"]')!);

    // 自由形 (2件) が先、バタフライ (1件) が後。距離・本数が違っても同じ種目なら同じまとまり
    expect(menuButtons()).toEqual(["朝練 100m × 6 × 3", "朝練 100m × 4 × 3", "夕練 50m × 8 × 2"]);
    const headers = Array.from(document.querySelectorAll('[accessibilityrole="header"]')).map(
      (el) => el.textContent,
    );
    expect(headers).toEqual(["自由形 Swim", "バタフライ Swim"]);
    // 種目は見出しに出すので、行のメニューには付けない
    expect(screen.getAllByText(/自由形/)).toHaveLength(1);
    expect(screen.getAllByText(/バタフライ/)).toHaveLength(1);
    expect(screen.queryByText("2026年12月")).toBeNull();

    // 行を押すと、そのメニューだけを詳細で開く
    fireEvent.click(document.querySelector('button[accessibilitylabel="夕練 50m × 8 × 2"]')!);
    await waitFor(() => expect(capturedModalProps.current?.targetId).toBe("l4"));

    fireEvent.click(document.querySelector('[testid="practice-tag-chip-t-goal"]')!);
    expect(menuButtons()).toHaveLength(4);
    expect(screen.getByText("2026年12月")).toBeTruthy();
  });

  it("タグを押すと、Swim と Kick は別のカードにし、各カードは5件まで。「もっと見る」でそのカードの残りを出す", async () => {
    const logs = Array.from({ length: 7 }, (_, i) =>
      practice(`s${i}`, `2026-11-${String(20 - i).padStart(2, "0")}`, "朝練", [
        makeLog(`swim-${i}`, { distance: 50 + i, tags: [GOAL] }),
      ]),
    );
    apiMocks.getPractices.mockResolvedValue([
      ...logs,
      practice("k1", "2026-11-01", "夕練", [
        makeLog("kick-1", { swim_category: "Kick", distance: 25, tags: [GOAL] }),
      ]),
    ]);
    renderScreen();
    await waitFor(() => expect(chipLabels()).toContain("ゴールセット"));
    fireEvent.click(document.querySelector('[testid="practice-tag-chip-t-goal"]')!);

    const headers = () =>
      Array.from(document.querySelectorAll('[accessibilityrole="header"]')).map(
        (el) => el.textContent,
      );
    expect(headers()).toEqual(["自由形 Swim", "自由形 Kick"]);
    // 自由形 Swim は新しい5件 + 「もっと見る」、Kick は1件
    expect(menuButtons()).toEqual([
      "朝練 50m × 6 × 3",
      "朝練 51m × 6 × 3",
      "朝練 52m × 6 × 3",
      "朝練 53m × 6 × 3",
      "朝練 54m × 6 × 3",
      "夕練 25m × 6 × 3",
    ]);
    expect(screen.getByText("もっと見る (あと2件)")).toBeTruthy();
    expect(document.querySelector('[testid="practice-tag-more-Fr-Kick"]')).toBeNull();

    fireEvent.click(document.querySelector('[testid="practice-tag-more-Fr-Swim"]')!);
    expect(menuButtons()).toHaveLength(8);
    expect(screen.queryByText(/もっと見る/)).toBeNull();

    // タグを選び直すと、開いたカードも閉じる
    fireEvent.click(document.querySelector('[testid="practice-tag-chip-t-goal"]')!);
    fireEvent.click(document.querySelector('[testid="practice-tag-chip-t-goal"]')!);
    expect(menuButtons()).toHaveLength(6);
  });
});

// ---------------------------------------------------------------------------
// X-02 (Android のオフライン): 手元に練習の一覧があるとき、オフラインになったら「前回読み込んだ内容」の帯を出す
// (再取得の失敗を待たない)。一覧が無ければ出さない
// ---------------------------------------------------------------------------
describe("PracticesScreen — オフラインの帯 (X-02)", () => {
  const STALE_OFFLINE = "オフラインのため、前回読み込んだ内容を表示しています。";

  beforeEach(() => {
    capturedModalProps.current = null;
    apiMocks.getPracticeTags.mockResolvedValue([UNUSED, KICK, GOAL]);
    apiMocks.getCalendarEntries.mockResolvedValue([]);
  });

  afterEach(() => {
    onlineManager.setOnline(true);
  });

  it("一覧を読み込んだあとオフラインになると、帯を出す", async () => {
    apiMocks.getPractices.mockResolvedValue(PRACTICES);
    renderScreen();
    await screen.findByText("2026年12月");
    expect(screen.queryByText(STALE_OFFLINE)).toBeNull();

    act(() => {
      onlineManager.setOnline(false);
    });
    expect(screen.getByText(STALE_OFFLINE)).toBeTruthy();
  });

  it("練習が1件も無ければ、オフラインでも帯は出さない", async () => {
    apiMocks.getPractices.mockResolvedValue([]);
    renderScreen();
    await waitFor(() => expect(apiMocks.getPractices).toHaveBeenCalled());
    act(() => {
      onlineManager.setOnline(false);
    });
    expect(screen.queryByText(STALE_OFFLINE)).toBeNull();
  });
});

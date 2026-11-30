/**
 * PracticeTabModal — 無料プランの練習タイム上限 (18件) の数え方
 *
 * 上限は「1メニュー(= 1練習ログ)あたり」で数える。練習全体の合計では数えない
 * (モバイルの PracticeTimeFormScreen・料金表の「1ログあたり」と同じ)。
 * swimhub-tasks#55: web だけ練習全体の合計で数えていたため、10本ずつのメニューが
 * 2つある練習が web では保存できず mobile では保存できた。
 *
 * メニューのタイムはタイム入力モーダル経由でしか入らないため、usePracticeLogForm の
 * 戻り値の menus だけをテストデータに差し替える (他の振る舞いは実物のまま)。
 */

import { renderWithI18n as render, screen, waitFor } from "../../utils/render";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PracticeMenu } from "@/components/forms/practice-log/types";

const mocks = vi.hoisted(() => ({
  menus: null as PracticeMenu[] | null,
  /** 編集モードで DB から読み込む既存ログ (practice_logs の行) */
  savedLogs: [] as Array<Record<string, unknown>>,
}));

/** practice_logs の取得 (select → eq → order) にだけ答える */
const fakeSupabase = {
  from: () => {
    const chain = {
      select: () => chain,
      eq: () => chain,
      order: () => Promise.resolve({ data: mocks.savedLogs, error: null }),
    };
    return chain;
  },
};

vi.mock("@/contexts", () => ({
  useAuth: () => ({ subscription: null, supabase: fakeSupabase }),
}));

vi.mock("@swim-hub/shared/hooks", () => ({
  useCreatePracticeLogTemplateMutation: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));

vi.mock("@/components/practice-log-templates/PracticeLogTemplateSelectModal", () => ({
  PracticeLogTemplateSelectModal: () => null,
}));

vi.mock("@/components/forms/practice-log/hooks", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/components/forms/practice-log/hooks")>();
  return {
    ...actual,
    usePracticeLogForm: (...args: Parameters<typeof actual.usePracticeLogForm>) => {
      const result = actual.usePracticeLogForm(...args);
      return mocks.menus ? { ...result, menus: mocks.menus } : result;
    },
  };
});

import PracticeTabModal from "@/components/forms/PracticeTabModal";

function makeMenu(id: string, timeCount: number): PracticeMenu {
  return {
    id,
    style: "Fr",
    swimCategory: "Swim",
    distance: 50,
    reps: timeCount,
    sets: 1,
    circleMin: 1,
    circleSec: 0,
    note: "",
    tags: [],
    times: Array.from({ length: timeCount }, (_, i) => ({
      setNumber: 1,
      repNumber: i + 1,
      time: 30 + i,
    })),
  };
}

function renderModal(editingPracticeId: string | null = null) {
  return render(
    <PracticeTabModal
      isOpen={true}
      onClose={vi.fn()}
      onSave={vi.fn()}
      selectedDate={new Date("2099-01-01")}
      editingData={null}
      editingPracticeId={editingPracticeId}
      availableTags={[]}
      setAvailableTags={vi.fn()}
      isLoading={false}
      initialTab="practice"
    />,
  );
}

describe("PracticeTabModal 練習タイム上限 (Free プラン)", () => {
  beforeEach(() => {
    mocks.menus = null;
    mocks.savedLogs = [];
  });

  it("10件ずつのメニューが2つ (合計20件) でも、各メニューが18件以内なら保存できる", () => {
    mocks.menus = [makeMenu("m1", 10), makeMenu("m2", 10)];
    renderModal();

    expect(screen.getByTestId("practice-tab-modal-save")).not.toBeDisabled();
    expect(screen.queryByTestId("practice-time-limit-message")).toBeNull();
  });

  it("ちょうど18件のメニューは保存できる", () => {
    mocks.menus = [makeMenu("m1", 18)];
    renderModal();

    expect(screen.getByTestId("practice-tab-modal-save")).not.toBeDisabled();
  });

  it(
    "19件のメニューがあると保存できず、どのメニューが超えているかの理由が" +
      "練習タブを開いたままでも見える",
    () => {
      mocks.menus = [makeMenu("m1", 3), makeMenu("m2", 19)];
      renderModal();

      expect(screen.getByTestId("practice-tab-modal-save")).toBeDisabled();
      const message = screen.getByTestId("practice-time-limit-message");
      expect(message).toBeVisible();
      expect(message.textContent).toContain("メニュー 2");
      expect(message.textContent).not.toContain("メニュー 1");
      expect(message.textContent).toContain("18");
    },
  );

  it("上限の理由に「1メニューあたり」が入り、超えたメニューはロケールの並べ方で列挙される", () => {
    mocks.menus = [makeMenu("m1", 19), makeMenu("m2", 3), makeMenu("m3", 20)];
    renderModal();

    const message = screen.getByTestId("practice-time-limit-message");
    expect(message.textContent).toContain("1メニューあたり");
    // 区切りは固定の「・」ではなく Intl.ListFormat (ja は「、」)
    expect(message.textContent).toContain("メニュー 1、メニュー 3");
    expect(message.textContent).not.toContain("・");
  });

  describe("Premium の期間に上限を超えて保存した練習 (Free に戻った後の編集)", () => {
    const PRACTICE_ID = "11111111-1111-4111-8111-111111111111";
    const LOG_ID = "22222222-2222-4222-8222-222222222222";
    const savedRow = (timeCount: number) => ({
      id: LOG_ID,
      style: "Fr",
      swim_category: "Swim",
      distance: 50,
      rep_count: timeCount,
      set_count: 1,
      circle: 60,
      note: "",
      video_path: null,
      video_thumbnail_path: null,
      practice_log_tags: [],
      practice_times: Array.from({ length: timeCount }, (_, i) => ({
        set_number: 1,
        rep_number: i + 1,
        time: 30 + i,
      })),
    });

    it("保存済みの25件のままなら、タイトルなどを直して保存できる", async () => {
      mocks.savedLogs = [savedRow(25)];
      mocks.menus = [makeMenu(LOG_ID, 25)];
      renderModal(PRACTICE_ID);

      await waitFor(() => expect(screen.getByTestId("practice-tab-modal-save")).not.toBeDisabled());
      expect(screen.queryByTestId("practice-time-limit-message")).toBeNull();
    });

    it("保存済みの件数より増やす (26件) と保存できない", async () => {
      mocks.savedLogs = [savedRow(25)];
      mocks.menus = [makeMenu(LOG_ID, 26)];
      renderModal(PRACTICE_ID);

      expect(await screen.findByTestId("practice-time-limit-message")).toBeVisible();
      expect(screen.getByTestId("practice-tab-modal-save")).toBeDisabled();
    });

    it("新しく足したメニューは、既存の超過分に関係なく18件まで", async () => {
      mocks.savedLogs = [savedRow(25)];
      mocks.menus = [makeMenu(LOG_ID, 25), makeMenu("new-menu", 19)];
      renderModal(PRACTICE_ID);

      const message = await screen.findByTestId("practice-time-limit-message");
      expect(message.textContent).toContain("メニュー 2");
      expect(message.textContent).not.toContain("メニュー 1");
    });
  });
});

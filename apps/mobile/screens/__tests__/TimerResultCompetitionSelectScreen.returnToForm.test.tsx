/**
 * TimerResultCompetitionSelectScreen — #53 の戻りで大会タブフォームを 2 つ重ねない
 * Sprint Contract timer-handoff §2 A7 / 成功条件 20・21・22 (PM 追加: フォームが 2 つ重なる問題)
 *
 *   - 計測に出た元のフォームがスタックに残っていれば、そこへ戻す。新しいフォームは作らない。
 *     状態が ok なら元のフォームに反映を頼み、ok 以外なら文言を出すだけ (反映は頼まない)
 *   - 元のフォームが無ければ (アプリが終了されていた)、下書きから新しいフォームを 1 つ復元する
 *   - スタックに別の大会タブフォーム (計測に出たものではない) があっても、それは元のフォームではない
 *
 * ナビゲーションは「スタックを持つ偽物」にして、遷移の後のスタックの形 (大会タブフォームの数・
 * どのフォームが一番上か・そのフォームの params) を見る。どの API (popTo / replace / navigate …) で
 * 実現するかは問わない。偽物は React Navigation 7 の意味で動かす
 * (navigate / push は積む、replace は一番上を置き換える、popTo は同名の一番近い画面まで戻して params を渡す)。
 */

import AsyncStorage from "@react-native-async-storage/async-storage";
import React from "react";
import { configure, render, waitFor } from "@testing-library/react";
import { Alert } from "react-native";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ja from "@apps/shared/messages/ja.json";
import { useAuth } from "@/contexts/AuthProvider";
import { buildAuthContext } from "@/__tests__/helpers/authContext";
import type { CompetitionFormDraftForm } from "@/lib/timerHandoff/competitionFormDraftForm";

type Route = { key: string; name: string; params?: Record<string, unknown> };

const h = vi.hoisted(() => ({
  stack: [] as Array<{ key: string; name: string; params?: Record<string, unknown> }>,
  selfKey: "select-1",
  handoffId: "",
  fetchStatus: vi.fn(),
  keySeq: 0,
  competitions: [] as Array<{ id: string; title: string; date: string; place: string | null }>,
  competitionsQueryOptions: [] as unknown[],
}));

vi.mock("@/contexts/AuthProvider");
vi.mock("@/lib/timerHandoff/api", () => ({
  fetchTimerHandoffStatus: h.fetchStatus,
  fetchTimerHandoff: vi.fn(),
  consumeTimerHandoff: vi.fn(),
}));
// 期間の指定 (startDate / endDate) は本物の API と同じく両端を含めて絞る。
// 画面で絞る実装でも、問い合わせで絞る実装でも同じ結果になる
vi.mock("@apps/shared/hooks/queries/records", () => ({
  useCompetitionsListQuery: (_supabase: unknown, options: { startDate?: string; endDate?: string } = {}) => {
    h.competitionsQueryOptions.push(options);
    const data = h.competitions.filter(
      (c) => (!options.startDate || c.date >= options.startDate) && (!options.endDate || c.date <= options.endDate),
    );
    return { data, isLoading: false, isError: false };
  },
}));

vi.mock("@react-navigation/native", () => {
  const newKey = (name: string) => `${name}-new-${++h.keySeq}`;
  const navigation = {
    getState: () => ({ routes: h.stack, index: h.stack.length - 1 }),
    navigate: (name: string, params?: Record<string, unknown>) => {
      h.stack.push({ key: newKey(name), name, params });
    },
    push: (name: string, params?: Record<string, unknown>) => {
      h.stack.push({ key: newKey(name), name, params });
    },
    replace: (name: string, params?: Record<string, unknown>) => {
      h.stack.splice(h.stack.length - 1, 1, { key: newKey(name), name, params });
    },
    popTo: (name: string, params?: Record<string, unknown>, options?: { merge?: boolean }) => {
      const index = h.stack.map((r) => r.name).lastIndexOf(name);
      if (index === -1) {
        h.stack.push({ key: newKey(name), name, params });
        return;
      }
      const target = h.stack[index]!;
      target.params = options?.merge ? { ...target.params, ...params } : params;
      h.stack.splice(index + 1);
    },
    goBack: () => {
      h.stack.pop();
    },
    pop: () => {
      h.stack.pop();
    },
    setParams: vi.fn(),
    setOptions: vi.fn(),
    dispatch: () => {
      throw new Error("fake navigation: dispatch はこのテストの偽物では扱わない");
    },
  };
  return {
    useRoute: () => ({ key: h.selfKey, name: "TimerResultCompetitionSelect", params: { handoffId: h.handoffId } }),
    useNavigation: () => navigation,
    useFocusEffect: () => {},
  };
});

import { TimerResultCompetitionSelectScreen } from "@/screens/TimerResultCompetitionSelectScreen";
import { COMPETITION_FORM_DRAFT_KEY } from "@/lib/timerHandoff/competitionFormDraft";

configure({ testIdAttribute: "testID" });

// ---------------------------------------------------------------------------
// フィクスチャ
// ---------------------------------------------------------------------------
const REQUEST_ID = "3f2b8c1e-5d4a-4e6f-9a7b-1c2d3e4f5a6b";
const ORIGINAL_FORM_KEY = "CompetitionTabForm-original";
const ORIGINAL_PARAMS = { competitionId: "comp-1", date: "2026-11-30", initialTab: "record" };

const storage = new Map<string, string>();

function draftForm(over: Partial<CompetitionFormDraftForm> = {}): CompetitionFormDraftForm {
  return {
    competitionId: "comp-1",
    sourceRouteKey: ORIGINAL_FORM_KEY,
    teamId: null,
    date: "2026-11-30",
    endDate: "",
    title: "冬季記録会",
    place: "辰巳",
    poolType: 0,
    competitionNote: "",
    entries: [
      { draftId: "e1", styleId: "", entryTime: 0, entryTimeDisplayValue: "", note: "", isRelaying: false },
    ],
    records: [
      {
        draftId: "r1",
        existingRecordId: "r1",
        styleId: "2",
        time: 29,
        timeDisplayValue: "29.00",
        isRelaying: false,
        splitTimes: [],
        note: "予選メモ",
        reactionTime: "",
        videoPath: null,
        videoThumbnailPath: null,
      },
    ],
    activeEntryIndex: 0,
    activeRecordIndex: 0,
    targetRecordDraftId: "r1",
    ...over,
  };
}

function storeDraft(form: CompetitionFormDraftForm = draftForm()) {
  storage.set(
    COMPETITION_FORM_DRAFT_KEY,
    JSON.stringify({ requestId: REQUEST_ID, userId: "user-1", savedAt: new Date().toISOString(), form }),
  );
}

const forms = () => h.stack.filter((r) => r.name === "CompetitionTabForm");
const top = (): Route => h.stack[h.stack.length - 1]!;
const statusText = (status: "not_found" | "other_account" | "expired" | "consumed") => ja.timerHandoff.status[status];
/**
 * 下書きを復元する経路 (#53) で出す文言。v1.2: not_found は計測をやめて戻った場合と区別できないので、
 * 「計測結果は送られていません。入力途中の内容を戻しました」にする。他の状態は §3 のまま
 */
const draftStatusText = (status: "not_found" | "other_account" | "expired" | "consumed") =>
  status === "not_found" ? ja.timerHandoff.draft.restoredWithoutResult : statusText(status);
const alertTexts = () =>
  vi.mocked(Alert.alert).mock.calls.flatMap((args) => args.filter((a): a is string => typeof a === "string"));

function renderScreen() {
  return render(<TimerResultCompetitionSelectScreen />);
}

beforeEach(() => {
  storage.clear();
  h.competitions = [];
  h.competitionsQueryOptions = [];
  h.keySeq = 0;
  h.handoffId = REQUEST_ID;
  vi.mocked(useAuth).mockReturnValue(buildAuthContext());
  vi.mocked(AsyncStorage.getItem).mockImplementation(async (key: string) => storage.get(key) ?? null);
  vi.mocked(AsyncStorage.setItem).mockImplementation(async (key: string, value: string) => {
    storage.set(key, value);
  });
  vi.mocked(AsyncStorage.removeItem).mockImplementation(async (key: string) => {
    storage.delete(key);
  });
  h.fetchStatus.mockResolvedValue("ok");
  vi.spyOn(console, "error").mockImplementation(() => {});
});

// ---------------------------------------------------------------------------
// 元のフォームがスタックに残っている
// ---------------------------------------------------------------------------
describe("#53 の戻り — 計測に出た元のフォームがスタックに残っている", () => {
  beforeEach(() => {
    storeDraft();
    h.stack = [
      { key: "MainTabs-1", name: "MainTabs" },
      { key: ORIGINAL_FORM_KEY, name: "CompetitionTabForm", params: { ...ORIGINAL_PARAMS } },
      { key: h.selfKey, name: "TimerResultCompetitionSelect", params: { handoffId: REQUEST_ID } },
    ];
  });

  it("ok: 新しいフォームは作らず元のフォームへ戻し、計測結果の反映を頼む", async () => {
    renderScreen();
    await waitFor(() => expect(top().name).toBe("CompetitionTabForm"));

    expect(forms()).toHaveLength(1);
    expect(top().key).toBe(ORIGINAL_FORM_KEY);
    expect(top().params).toMatchObject({
      ...ORIGINAL_PARAMS,
      timerHandoffId: REQUEST_ID,
      timerDraftRequestId: REQUEST_ID,
    });
  });

  it.each(["not_found", "expired", "consumed", "other_account"] as const)(
    "%s: 文言を出すだけで、新しいフォームを作らず、元のフォームに反映も頼まない",
    async (status) => {
      h.fetchStatus.mockResolvedValue(status);
      renderScreen();
      await waitFor(() => expect(alertTexts()).toContain(draftStatusText(status)));
      await waitFor(() => expect(top().name).toBe("CompetitionTabForm"));

      expect(forms()).toHaveLength(1);
      expect(top().key).toBe(ORIGINAL_FORM_KEY);
      expect(top().params?.timerHandoffId).toBeUndefined();
    },
  );

  it("スタックの大会タブフォームが計測に出たものでなければ (別のフォーム)、元のフォームとして扱わない", async () => {
    storeDraft(draftForm({ sourceRouteKey: "CompetitionTabForm-gone" }));
    renderScreen();
    await waitFor(() => expect(forms().some((r) => r.key !== ORIGINAL_FORM_KEY)).toBe(true));

    expect(h.stack.find((r) => r.key === ORIGINAL_FORM_KEY)?.params).toEqual(ORIGINAL_PARAMS);
    expect(top().name).toBe("CompetitionTabForm");
    expect(top().params).toMatchObject({ timerDraftRequestId: REQUEST_ID, timerHandoffId: REQUEST_ID });
  });
});

// ---------------------------------------------------------------------------
// 元のフォームが無い (アプリが終了されていた)
// ---------------------------------------------------------------------------
describe("#53 の戻り — 元のフォームが無い (アプリが終了されていた)", () => {
  beforeEach(() => {
    storeDraft();
    h.stack = [
      { key: "MainTabs-1", name: "MainTabs" },
      { key: h.selfKey, name: "TimerResultCompetitionSelect", params: { handoffId: REQUEST_ID } },
    ];
  });

  it("ok: 下書きの大会・日付で新しいフォームを 1 つだけ開き、下書きの復元と反映を頼む", async () => {
    renderScreen();
    await waitFor(() => expect(forms()).toHaveLength(1));

    expect(top().name).toBe("CompetitionTabForm");
    expect(top().params).toMatchObject({
      competitionId: "comp-1",
      date: "2026-11-30",
      timerDraftRequestId: REQUEST_ID,
      timerHandoffId: REQUEST_ID,
    });
    expect(h.stack.some((r) => r.name === "TimerResultCompetitionSelect")).toBe(false);
  });

  it("ok 以外: 文言を出し、下書きの復元だけを頼む (反映は頼まない)", async () => {
    h.fetchStatus.mockResolvedValue("not_found");
    renderScreen();
    await waitFor(() => expect(forms()).toHaveLength(1));

    expect(alertTexts()).toContain(draftStatusText("not_found"));
    expect(top().params).toMatchObject({ timerDraftRequestId: REQUEST_ID });
    expect(top().params?.timerHandoffId).toBeUndefined();
  });
});

// =============================================================================
// Reviewer 指摘への対応 (2026-12-06)
// =============================================================================

// 指摘 2: #51 で開いたフォーム (params に前の受け渡し timerHandoffId を持つ) で別の行を計測して戻る
describe("#53 の戻り — 元のフォームが #51 で開いたもの (前の受け渡しの timerHandoffId を持つ)", () => {
  const OLD_HANDOFF_ID = "aaaaaaaa-0000-4000-8000-000000000051";
  const PARAMS_51 = { date: "2026-11-30", initialTab: "record", timerHandoffId: OLD_HANDOFF_ID };

  beforeEach(() => {
    storeDraft(draftForm({ competitionId: null }));
    h.stack = [
      { key: "MainTabs-1", name: "MainTabs" },
      { key: ORIGINAL_FORM_KEY, name: "CompetitionTabForm", params: { ...PARAMS_51 } },
      { key: h.selfKey, name: "TimerResultCompetitionSelect", params: { handoffId: REQUEST_ID } },
    ];
  });

  it("ok: 元のフォームに戻し、反映を頼むのは今回の受け渡しだけ (前の受け渡しを指したままにしない)", async () => {
    renderScreen();
    await waitFor(() => expect(top().name).toBe("CompetitionTabForm"));
    expect(forms()).toHaveLength(1);
    expect(top().key).toBe(ORIGINAL_FORM_KEY);
    expect(top().params?.timerHandoffId).toBe(REQUEST_ID);
    expect(top().params?.timerDraftRequestId).toBe(REQUEST_ID);
  });

  it.each(["not_found", "expired", "consumed", "other_account"] as const)(
    "%s: 元のフォームに戻すが、前の受け渡しを反映し直させない",
    async (status) => {
      h.fetchStatus.mockResolvedValue(status);
      renderScreen();
      await waitFor(() => expect(alertTexts()).toContain(draftStatusText(status)));
      await waitFor(() => expect(top().name).toBe("CompetitionTabForm"));
      expect(forms()).toHaveLength(1);
      expect(top().key).toBe(ORIGINAL_FORM_KEY);
      expect(top().params?.timerHandoffId).not.toBe(OLD_HANDOFF_ID);
      expect(top().params?.timerHandoffId).toBeUndefined();
    },
  );
});

// 指摘 5: 再起動時の問いかけ (CompetitionDraftResumePrompt) から下書きを復元したフォームは、
// 計測に出たフォームと route.key が違う (アプリが終了されて作り直された)。それでも元のフォームとして扱う
describe("#53 の戻り — 再起動時の問いかけから復元したフォームが開いている", () => {
  const RESTORED_KEY = "CompetitionTabForm-restored";

  beforeEach(() => {
    storeDraft(draftForm({ sourceRouteKey: "CompetitionTabForm-before-kill" }));
    h.stack = [
      { key: "MainTabs-1", name: "MainTabs" },
      {
        key: RESTORED_KEY,
        name: "CompetitionTabForm",
        params: { ...ORIGINAL_PARAMS, timerDraftRequestId: REQUEST_ID },
      },
      { key: h.selfKey, name: "TimerResultCompetitionSelect", params: { handoffId: REQUEST_ID } },
    ];
  });

  it("ok: 2 つ目のフォームを作らず、復元したフォームへ戻して反映を頼む", async () => {
    renderScreen();
    await waitFor(() => expect(top().name).toBe("CompetitionTabForm"));
    expect(forms()).toHaveLength(1);
    expect(top().key).toBe(RESTORED_KEY);
    expect(top().params).toMatchObject({ timerHandoffId: REQUEST_ID, timerDraftRequestId: REQUEST_ID });
  });

  it("ok 以外: 2 つ目のフォームを作らず、文言を出すだけ", async () => {
    h.fetchStatus.mockResolvedValue("not_found");
    renderScreen();
    await waitFor(() => expect(alertTexts()).toContain(draftStatusText("not_found")));
    await waitFor(() => expect(top().name).toBe("CompetitionTabForm"));
    expect(forms()).toHaveLength(1);
    expect(top().key).toBe(RESTORED_KEY);
    expect(top().params?.timerHandoffId).toBeUndefined();
  });
});

// 指摘 6: 大会選択に今日より後の大会を出さない。「今日」は端末の日付 (JST)。
// UTC の日付で比べると、JST の 0〜9 時に今日の大会が消える
describe("大会選択 — 今日より後の大会を出さない (TZ = Asia/Tokyo)", () => {
  const ORIGINAL_TZ = process.env.TZ;

  beforeEach(() => {
    process.env.TZ = "Asia/Tokyo";
    h.stack = [
      { key: "MainTabs-1", name: "MainTabs" },
      { key: h.selfKey, name: "TimerResultCompetitionSelect", params: { handoffId: REQUEST_ID } },
    ];
    h.competitions = [
      { id: "c-1205", title: "12/5", date: "2026-12-05", place: null },
      { id: "c-1206", title: "12/6", date: "2026-12-06", place: null },
      { id: "c-1207", title: "12/7", date: "2026-12-07", place: null },
      { id: "c-1208", title: "12/8", date: "2026-12-08", place: null },
    ];
  });

  afterEach(() => {
    vi.useRealTimers();
    process.env.TZ = ORIGINAL_TZ;
  });

  it.each([
    ["JST 12/6 12:00 (UTC も 12/6)", "2026-12-06T03:00:00Z", ["c-1205", "c-1206"]],
    ["JST 12/7 00:30 (UTC はまだ 12/6)", "2026-12-06T15:30:00Z", ["c-1205", "c-1206", "c-1207"]],
    ["JST 12/7 08:59 (UTC はまだ 12/6)", "2026-12-06T23:59:00Z", ["c-1205", "c-1206", "c-1207"]],
    ["JST 12/7 09:00 (UTC も 12/7)", "2026-12-07T00:00:00Z", ["c-1205", "c-1206", "c-1207"]],
    ["JST 12/6 23:59 (UTC は 12/6 14:59)", "2026-12-06T14:59:00Z", ["c-1205", "c-1206"]],
  ])("%s: 今日までの大会だけを出す", async (_label, nowIso, expected) => {
    vi.useFakeTimers({ now: new Date(nowIso), toFake: ["Date"] });
    expect(new Date().getTimezoneOffset()).toBe(-540); // TZ が効いている (前提)
    const utils = renderScreen();
    await waitFor(() => expect(utils.getByTestId("timer-result-new-competition")).toBeTruthy());

    const shown = h.competitions
      .map((c) => c.id)
      .filter((id) => utils.queryByTestId(`timer-result-competition-${id}`) !== null);
    expect(shown).toEqual(expected);
  });
});

// v1.2: 下書きの無い経路 (#51 / #52) の not_found は、§3 の「計測結果が見つかりません」のまま
describe("下書きの無いリンク (#51 / #52) — not_found", () => {
  beforeEach(() => {
    h.stack = [
      { key: "MainTabs-1", name: "MainTabs" },
      { key: h.selfKey, name: "TimerResultCompetitionSelect", params: { handoffId: REQUEST_ID } },
    ];
  });

  it("「計測結果が見つかりません」を出し、フォームを開かない (下書きの経路の文言は出さない)", async () => {
    h.fetchStatus.mockResolvedValue("not_found");
    renderScreen();
    await waitFor(() => expect(alertTexts()).toContain(statusText("not_found")));
    expect(alertTexts()).not.toContain(ja.timerHandoff.draft.restoredWithoutResult);
    expect(forms()).toHaveLength(0);
  });
});

// =============================================================================
// #53 の CompetitionTabForm の下書き (AsyncStorage) — Sprint Contract timer-handoff §2 A6・A8 / 成功条件 21・23
//
//   - フォーム全体の下書きを requestId・userId・savedAt と一緒に AsyncStorage に保存する
//     (アプリが終了されても戻ったときに復元できる)
//   - 寿命は 24 時間。別ユーザーのものは復元しない (捨てる)
//   - 復元しただけでは消さない。保存成功・フォームの破棄で消す (clearCompetitionFormDraft)
//   - requestId を指定したときは、その requestId の下書きだけを返す (#53 の戻り)。
//     指定しないときは有効な下書きを返す (アプリ再起動時の「続きから入力しますか？」)
//
// 下書きの form の中身 (大会・エントリー・記録の各行など) は画面の都合で決まるので、ここでは
// 任意のオブジェクトがそのまま往復することだけを見る。
// AsyncStorage は vitest.setup.ts のモックを、このファイルでメモリの Map に結線する。
// =============================================================================

import AsyncStorage from "@react-native-async-storage/async-storage";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  COMPETITION_FORM_DRAFT_KEY,
  clearCompetitionFormDraft,
  isCompetitionFormDraftUsable,
  loadCompetitionFormDraft,
  saveCompetitionFormDraft,
  type CompetitionFormDraft,
} from "@/lib/timerHandoff/competitionFormDraft";

const storage = new Map<string, string>();

beforeEach(() => {
  storage.clear();
  vi.mocked(AsyncStorage.getItem).mockImplementation(async (key: string) => storage.get(key) ?? null);
  vi.mocked(AsyncStorage.setItem).mockImplementation(async (key: string, value: string) => {
    storage.set(key, value);
  });
  vi.mocked(AsyncStorage.removeItem).mockImplementation(async (key: string) => {
    storage.delete(key);
  });
});

const USER = "user-1";
const OTHER_USER = "user-2";
const REQUEST_ID = "3f2b8c1e-5d4a-4e6f-9a7b-1c2d3e4f5a6b";
const SAVED_AT = new Date("2026-12-06T10:00:00.000Z");
const at = (ms: number) => new Date(SAVED_AT.getTime() + ms);
const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;

const FORM = {
  competition: { id: null, date: "2026-12-06", title: "冬季記録会", place: "辰巳", poolType: 1 },
  entries: [{ styleId: "2", entryTime: 61.5, note: "" }],
  records: [
    { draftId: "record-a", styleId: "2", time: 0, note: "予選", splitTimes: [] },
    { draftId: "record-b", styleId: "", time: 0, note: "", splitTimes: [] },
  ],
  activeRecordIndex: 1,
  targetRecordDraftId: "record-b",
};

function draft(over: Partial<CompetitionFormDraft> = {}): CompetitionFormDraft {
  return { requestId: REQUEST_ID, userId: USER, savedAt: SAVED_AT.toISOString(), form: FORM, ...over };
}

describe("isCompetitionFormDraftUsable", () => {
  it("同じユーザー・24 時間以内なら使える", () => {
    expect(isCompetitionFormDraftUsable(draft(), { userId: USER, now: at(0) })).toBe(true);
    expect(isCompetitionFormDraftUsable(draft(), { userId: USER, now: at(23 * HOUR + 59 * MINUTE) })).toBe(true);
  });

  it("24 時間を過ぎたら使えない", () => {
    expect(isCompetitionFormDraftUsable(draft(), { userId: USER, now: at(24 * HOUR + MINUTE) })).toBe(false);
  });

  it("別のユーザーの下書きは使えない", () => {
    expect(isCompetitionFormDraftUsable(draft(), { userId: OTHER_USER, now: at(0) })).toBe(false);
  });

  it("savedAt が日時として読めなければ使えない", () => {
    expect(isCompetitionFormDraftUsable(draft({ savedAt: "not-a-date" }), { userId: USER, now: at(0) })).toBe(false);
  });
});

describe("saveCompetitionFormDraft / loadCompetitionFormDraft", () => {
  it("保存した下書きが AsyncStorage を経由してそのまま戻る (アプリを終了しても残る)", async () => {
    await saveCompetitionFormDraft(draft());
    expect(storage.has(COMPETITION_FORM_DRAFT_KEY)).toBe(true);

    const loaded = await loadCompetitionFormDraft({ userId: USER, requestId: REQUEST_ID, now: at(HOUR) });
    expect(loaded).toEqual(draft());
  });

  it("復元しただけでは消さない (2 回目も読める)", async () => {
    await saveCompetitionFormDraft(draft());
    await loadCompetitionFormDraft({ userId: USER, requestId: REQUEST_ID, now: at(HOUR) });
    const again = await loadCompetitionFormDraft({ userId: USER, requestId: REQUEST_ID, now: at(2 * HOUR) });
    expect(again).toEqual(draft());
  });

  it("requestId が違えば返さない (別の計測要求の戻りでは復元しない)", async () => {
    await saveCompetitionFormDraft(draft());
    const loaded = await loadCompetitionFormDraft({
      userId: USER,
      requestId: "00000000-0000-4000-8000-000000000000",
      now: at(HOUR),
    });
    expect(loaded).toBeNull();
  });

  it("requestId を指定しなければ有効な下書きを返す (再起動時の「続きから入力しますか？」)", async () => {
    await saveCompetitionFormDraft(draft());
    expect(await loadCompetitionFormDraft({ userId: USER, now: at(HOUR) })).toEqual(draft());
  });

  it("24 時間を過ぎた下書きは返さず、捨てる", async () => {
    await saveCompetitionFormDraft(draft());
    const loaded = await loadCompetitionFormDraft({ userId: USER, requestId: REQUEST_ID, now: at(24 * HOUR + MINUTE) });
    expect(loaded).toBeNull();
    expect(storage.has(COMPETITION_FORM_DRAFT_KEY)).toBe(false);
  });

  it("別ユーザーの下書きは返さず、捨てる", async () => {
    await saveCompetitionFormDraft(draft({ userId: OTHER_USER }));
    const loaded = await loadCompetitionFormDraft({ userId: USER, now: at(HOUR) });
    expect(loaded).toBeNull();
    expect(storage.has(COMPETITION_FORM_DRAFT_KEY)).toBe(false);
  });

  it("下書きが無ければ null", async () => {
    expect(await loadCompetitionFormDraft({ userId: USER, now: at(0) })).toBeNull();
  });

  it("壊れた JSON は null を返し、捨てる", async () => {
    storage.set(COMPETITION_FORM_DRAFT_KEY, "{not json");
    expect(await loadCompetitionFormDraft({ userId: USER, now: at(0) })).toBeNull();
    expect(storage.has(COMPETITION_FORM_DRAFT_KEY)).toBe(false);
  });
});

describe("clearCompetitionFormDraft", () => {
  it("保存成功・フォームの破棄で呼ぶと、下書きが消える", async () => {
    await saveCompetitionFormDraft(draft());
    await clearCompetitionFormDraft();
    expect(storage.has(COMPETITION_FORM_DRAFT_KEY)).toBe(false);
    expect(await loadCompetitionFormDraft({ userId: USER, now: at(HOUR) })).toBeNull();
  });
});

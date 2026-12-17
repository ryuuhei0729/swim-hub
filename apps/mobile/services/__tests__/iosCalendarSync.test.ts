/**
 * iosCalendarSync — iOS カレンダー連携が expo-calendar/legacy の関数を呼ぶこと (Sprint Contract fix5 D7 / ACC-17・ACC-18)
 *
 * 不具合: expo-calendar 58 のルート (`expo-calendar`) の *Async は「呼ぶと throw する」スタブになり、
 * 旧 API は `expo-calendar/legacy` に移った。ルートのまま呼んでいたため、権限のダイアログが出ないまま
 * 「カレンダーへのアクセス許可が必要です」になり、カレンダー・イベントの作成も全部失敗していた。
 *
 * このテストでは、ルートの `expo-calendar` の *Async を本物と同じく「呼ぶと throw する」ものにし、
 * `expo-calendar/legacy` の側だけを正しく動くモックにする。ルートを呼んでいれば落ちる。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Platform } from "react-native";

const legacy = vi.hoisted(() => ({
  requestCalendarPermissionsAsync: vi.fn(),
  getCalendarPermissionsAsync: vi.fn(),
  getCalendarsAsync: vi.fn(),
  createCalendarAsync: vi.fn(),
  createEventAsync: vi.fn(),
  updateEventAsync: vi.fn(),
  deleteEventAsync: vi.fn(),
}));

const ENUMS = vi.hoisted(() => ({
  EntityTypes: { EVENT: "event", REMINDER: "reminder" },
  SourceType: { LOCAL: "local", CALDAV: "caldav" },
  CalendarAccessLevel: { OWNER: "owner" },
}));

vi.mock("expo-calendar/legacy", () => ({ ...legacy, ...ENUMS }));

// ルートの旧 API は本物 (58.0.8 の legacyWarnings.js) と同じく、呼ぶと throw する
vi.mock("expo-calendar", () => {
  const deprecated = (name: string) => () => {
    throw new Error(`Method ${name} imported from "expo-calendar" is deprecated. Use "expo-calendar/legacy".`);
  };
  return {
    ...ENUMS,
    requestCalendarPermissionsAsync: deprecated("requestCalendarPermissionsAsync"),
    getCalendarPermissionsAsync: deprecated("getCalendarPermissionsAsync"),
    getCalendarsAsync: deprecated("getCalendarsAsync"),
    createCalendarAsync: deprecated("createCalendarAsync"),
    createEventAsync: deprecated("createEventAsync"),
    updateEventAsync: deprecated("updateEventAsync"),
    deleteEventAsync: deprecated("deleteEventAsync"),
  };
});

import type { Competition, Practice } from "@swim-hub/shared/types";
import {
  competitionToIOSEvent,
  practiceToIOSEvent,
  createCalendarEvent,
  deleteCalendarEvent,
  getCalendarPermissionStatus,
  getOrCreateSwimHubCalendar,
  requestCalendarPermissions,
  updateCalendarEvent,
} from "../iosCalendarSync";

const mutablePlatform = Platform as unknown as { OS: string };
const originalOS = mutablePlatform.OS;

const EVENT = {
  title: "記録会",
  startDate: new Date(2026, 11, 20),
  endDate: new Date(2026, 11, 20),
  allDay: true,
};

beforeEach(() => {
  mutablePlatform.OS = "ios";
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  legacy.getCalendarsAsync.mockResolvedValue([
    { id: "cal-icloud", title: "仕事", allowsModifications: true, source: { id: "src-icloud", type: "caldav", name: "iCloud" } },
  ]);
  legacy.createCalendarAsync.mockResolvedValue("cal-swimhub");
  legacy.createEventAsync.mockResolvedValue("event-1");
  legacy.updateEventAsync.mockResolvedValue(undefined);
  legacy.deleteEventAsync.mockResolvedValue(undefined);
});

afterEach(() => {
  mutablePlatform.OS = originalOS;
});

describe("権限の要求 (ACC-17 / ACC-18)", () => {
  it("許可されたら true を返し、legacy の requestCalendarPermissionsAsync を呼ぶ (OS の権限ダイアログが出る経路)", async () => {
    legacy.requestCalendarPermissionsAsync.mockResolvedValue({ status: "granted" });
    await expect(requestCalendarPermissions()).resolves.toBe(true);
    expect(legacy.requestCalendarPermissionsAsync).toHaveBeenCalledTimes(1);
  });

  it("拒否されたら false を返す (画面は「カレンダーへのアクセス許可が必要です」を出す)", async () => {
    legacy.requestCalendarPermissionsAsync.mockResolvedValue({ status: "denied" });
    await expect(requestCalendarPermissions()).resolves.toBe(false);
    expect(legacy.requestCalendarPermissionsAsync).toHaveBeenCalledTimes(1);
  });

  it("iOS 以外では権限を求めず false", async () => {
    mutablePlatform.OS = "android";
    await expect(requestCalendarPermissions()).resolves.toBe(false);
    expect(legacy.requestCalendarPermissionsAsync).not.toHaveBeenCalled();
  });
});

describe("権限の状態 (ACC-18)", () => {
  it.each(["granted", "denied", "undetermined"] as const)("legacy の getCalendarPermissionsAsync の %s をそのまま返す", async (status) => {
    legacy.getCalendarPermissionsAsync.mockResolvedValue({ status });
    await expect(getCalendarPermissionStatus()).resolves.toBe(status);
    expect(legacy.getCalendarPermissionsAsync).toHaveBeenCalledTimes(1);
  });
});

describe("カレンダーとイベント", () => {
  it("SwimHub カレンダーが無ければ legacy の createCalendarAsync で作る", async () => {
    await expect(getOrCreateSwimHubCalendar()).resolves.toBe("cal-swimhub");
    expect(legacy.getCalendarsAsync).toHaveBeenCalledWith("event");
    expect(legacy.createCalendarAsync).toHaveBeenCalledWith(expect.objectContaining({ title: "SwimHub", sourceId: "src-icloud" }));
  });

  it("SwimHub カレンダーがあれば作らずにその id を返す", async () => {
    legacy.getCalendarsAsync.mockResolvedValue([
      { id: "cal-existing", title: "SwimHub", allowsModifications: true, source: { id: "src-icloud", type: "caldav", name: "iCloud" } },
    ]);
    await expect(getOrCreateSwimHubCalendar()).resolves.toBe("cal-existing");
    expect(legacy.createCalendarAsync).not.toHaveBeenCalled();
  });

  it("イベントの作成は legacy の createEventAsync を呼んで成功する", async () => {
    await expect(createCalendarEvent(EVENT, "cal-swimhub")).resolves.toEqual({ success: true, eventId: "event-1" });
    expect(legacy.createEventAsync).toHaveBeenCalledWith("cal-swimhub", expect.objectContaining({ title: "記録会", allDay: true }));
  });

  it("イベントの更新は legacy の updateEventAsync を呼んで成功する", async () => {
    await expect(updateCalendarEvent("event-1", EVENT)).resolves.toEqual({ success: true, eventId: "event-1" });
    expect(legacy.updateEventAsync).toHaveBeenCalledWith("event-1", expect.objectContaining({ title: "記録会" }));
  });

  it("イベントの削除は legacy の deleteEventAsync を呼んで成功する", async () => {
    await expect(deleteCalendarEvent("event-1")).resolves.toEqual({ success: true });
    expect(legacy.deleteEventAsync).toHaveBeenCalledWith("event-1");
  });

  it("legacy の API が失敗したときは success: false を返す (例外で画面を落とさない)", async () => {
    legacy.createEventAsync.mockRejectedValue(new Error("EKErrorDomain"));
    const result = await createCalendarEvent(EVENT, "cal-swimhub");
    expect(result.success).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// ACC-17 (回帰テストの NG): チームの予定はタイトルに「[チーム名]」を付ける。
// 複数日の大会は全日程の終日の予定にする (終了を終了日の 0:00 にすると iOS は終了日を含めず、初日だけの予定になる)。
// 日付は端末の時刻で解釈するので、テストの時刻はローカルの年月日・時分秒で見る
// ---------------------------------------------------------------------------
describe("予定への変換 (ACC-17)", () => {
  const practice = (extra: Partial<Practice> = {}) =>
    ({ id: "p-1", date: "2026-12-20", title: "朝練", place: "辰巳", note: null, team_id: null, ...extra }) as Practice;
  const competition = (extra: Partial<Competition> = {}) =>
    ({
      id: "c-1",
      date: "2026-12-20",
      end_date: null,
      title: "冬季記録会",
      place: "辰巳",
      note: null,
      team_id: null,
      ...extra,
    }) as Competition;

  it("チーム名を渡すと、練習のタイトルが「[チーム名] タイトル」になる", () => {
    expect(practiceToIOSEvent(practice(), "水泳部")?.title).toBe("[水泳部] 朝練");
  });

  it("チーム名を渡すと、大会のタイトルが「[チーム名] タイトル」になる", () => {
    expect(competitionToIOSEvent(competition(), "水泳部")?.title).toBe("[水泳部] 冬季記録会");
  });

  it("チーム名が無ければタイトルはそのまま (個人の予定)", () => {
    expect(practiceToIOSEvent(practice())?.title).toBe("朝練");
    expect(competitionToIOSEvent(competition(), null)?.title).toBe("冬季記録会");
  });

  it("複数日の大会 (12/20〜12/22) は、終了が終了日の 23:59:59 になる", () => {
    const event = competitionToIOSEvent(competition({ end_date: "2026-12-22" }))!;
    expect(event.allDay).toBe(true);
    expect([event.startDate.getFullYear(), event.startDate.getMonth() + 1, event.startDate.getDate()]).toEqual([
      2026, 12, 20,
    ]);
    expect([
      event.endDate.getFullYear(),
      event.endDate.getMonth() + 1,
      event.endDate.getDate(),
      event.endDate.getHours(),
      event.endDate.getMinutes(),
      event.endDate.getSeconds(),
    ]).toEqual([2026, 12, 22, 23, 59, 59]);
  });

  it("1日だけの大会 (終了日なし・終了日が同じ日) は、開始と終了が同じ (従来どおり)", () => {
    for (const end_date of [null, "2026-12-20"]) {
      const event = competitionToIOSEvent(competition({ end_date }))!;
      expect(event.endDate.getTime()).toBe(event.startDate.getTime());
    }
  });

  it("練習は 1 日の予定のまま (開始と終了が同じ)", () => {
    const event = practiceToIOSEvent(practice())!;
    expect(event.endDate.getTime()).toBe(event.startDate.getTime());
  });
});

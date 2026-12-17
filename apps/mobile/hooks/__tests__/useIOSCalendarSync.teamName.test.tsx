/**
 * useIOSCalendarSync — チームの予定のタイトルに「[チーム名]」を付ける (ACC-17)
 *
 * 回帰テストの NG: syncPractice・syncCompetition の呼び出し元 6 か所がチーム名を渡しておらず、
 * チームの練習・大会も個人の予定と同じタイトルで iOS のカレンダーに入っていた。
 * 呼び出し元が渡さなくても、team_id があれば teams.name を引いてタイトルに付ける。
 * チーム名の取得に失敗しても同期は止めず、チーム名なしで作る。
 *
 * iOS カレンダーの操作 (services/iosCalendarSync) は createCalendarEvent / updateCalendarEvent だけを
 * モックにし、予定への変換 (practiceToIOSEvent / competitionToIOSEvent) は実物を通す。
 */
import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Competition, Practice } from "@swim-hub/shared/types";
import { useAuth } from "@/contexts/AuthProvider";
import { buildAuthContext } from "@/__tests__/helpers/authContext";

const h = vi.hoisted(() => ({
  createCalendarEvent: vi.fn(),
  updateCalendarEvent: vi.fn(),
  deleteCalendarEvent: vi.fn(),
  teamsLookups: [] as string[],
  teamName: "水泳部" as string | null,
  teamsLookupThrows: false,
}));

vi.mock("@/contexts/AuthProvider");
// services/iosCalendarSync の実物 (予定への変換) を読み込むため、ネイティブの module はスタブにする
// (カレンダーの操作そのものは下で createCalendarEvent などをモックにしているので呼ばれない)
vi.mock("expo-calendar/legacy", () => ({
  EntityTypes: { EVENT: "event", REMINDER: "reminder" },
  SourceType: { LOCAL: "local", CALDAV: "caldav" },
  CalendarAccessLevel: { OWNER: "owner" },
}));
vi.mock("@/services/iosCalendarSync", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/services/iosCalendarSync")>();
  return {
    ...actual,
    getCalendarPermissionStatus: vi.fn(async () => "granted"),
    requestCalendarPermissions: vi.fn(async () => true),
    createCalendarEvent: h.createCalendarEvent,
    updateCalendarEvent: h.updateCalendarEvent,
    deleteCalendarEvent: h.deleteCalendarEvent,
  };
});

import { useIOSCalendarSync } from "../useIOSCalendarSync";

/** teams.name の取得と、予定の ID の保存 (practices / competitions の update) に答える Supabase のフェイク */
function fakeSupabase() {
  return {
    from: (table: string) => {
      if (table === "teams") {
        return {
          select: () => ({
            eq: (_col: string, id: string) => ({
              maybeSingle: async () => {
                h.teamsLookups.push(id);
                if (h.teamsLookupThrows) throw new Error("network");
                return { data: h.teamName === null ? null : { name: h.teamName }, error: null };
              },
            }),
          }),
        };
      }
      return { update: () => ({ eq: async () => ({ error: null }) }) };
    },
  };
}

const practice = (extra: Partial<Practice> = {}) =>
  ({
    id: "p-1",
    date: "2026-12-20",
    title: "朝練",
    place: null,
    note: null,
    team_id: "team-1",
    ios_calendar_event_id: null,
    ...extra,
  }) as Practice;

const competition = (extra: Partial<Competition> = {}) =>
  ({
    id: "c-1",
    date: "2026-12-20",
    end_date: null,
    title: "冬季記録会",
    place: null,
    note: null,
    team_id: "team-1",
    ios_calendar_event_id: null,
    ...extra,
  }) as Competition;

const createdTitle = () => (h.createCalendarEvent.mock.calls.at(-1)?.[0] as { title: string } | undefined)?.title;

beforeEach(() => {
  h.teamsLookups = [];
  h.teamName = "水泳部";
  h.teamsLookupThrows = false;
  h.createCalendarEvent.mockReset().mockResolvedValue({ success: true, eventId: "ev-1" });
  h.updateCalendarEvent.mockReset().mockResolvedValue({ success: true, eventId: "ev-1" });
  vi.mocked(useAuth).mockReturnValue(buildAuthContext({ supabase: fakeSupabase() }));
});

async function run<T>(fn: (hook: ReturnType<typeof useIOSCalendarSync>) => Promise<T>): Promise<T> {
  const { result } = renderHook(() => useIOSCalendarSync());
  let out!: T;
  await act(async () => {
    out = await fn(result.current);
  });
  return out;
}

describe("useIOSCalendarSync — チームの予定のタイトル (ACC-17)", () => {
  it("チームの練習: チーム名を渡さなくても team_id から引いて「[水泳部] 朝練」で作る", async () => {
    const result = await run((s) => s.syncPractice(practice(), "create"));
    expect(result.success).toBe(true);
    expect(h.teamsLookups).toEqual(["team-1"]);
    expect(createdTitle()).toBe("[水泳部] 朝練");
  });

  it("チームの大会: 「[水泳部] 冬季記録会」で作る", async () => {
    await run((s) => s.syncCompetition(competition(), "create"));
    expect(createdTitle()).toBe("[水泳部] 冬季記録会");
  });

  it("更新でもチーム名を付ける", async () => {
    await run((s) => s.syncPractice(practice({ ios_calendar_event_id: "ev-old" }), "update"));
    expect(h.updateCalendarEvent).toHaveBeenCalledWith("ev-old", expect.objectContaining({ title: "[水泳部] 朝練" }));
  });

  it("呼び出し元がチーム名を渡したときはそれを使い、teams を引かない", async () => {
    await run((s) => s.syncPractice(practice(), "create", "Aチーム"));
    expect(createdTitle()).toBe("[Aチーム] 朝練");
    expect(h.teamsLookups).toEqual([]);
  });

  it("個人の練習 (team_id なし) はチーム名を付けず、teams も引かない", async () => {
    await run((s) => s.syncPractice(practice({ team_id: null }), "create"));
    expect(createdTitle()).toBe("朝練");
    expect(h.teamsLookups).toEqual([]);
  });

  it("チーム名の取得に失敗しても同期は止めず、チーム名なしで作る", async () => {
    h.teamsLookupThrows = true;
    const result = await run((s) => s.syncCompetition(competition(), "create"));
    expect(result.success).toBe(true);
    expect(createdTitle()).toBe("冬季記録会");
  });

  it("チームが見つからない (null) ときもチーム名なしで作る", async () => {
    h.teamName = null;
    await run((s) => s.syncPractice(practice(), "create"));
    expect(createdTitle()).toBe("朝練");
  });
});

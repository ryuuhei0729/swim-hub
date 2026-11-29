/**
 * DashboardAPI.getCalendarEntries の表示対象の絞り込み (多層防御) と変換、エラーの扱い。
 *
 * 固定する観点:
 *  - チームの練習ログは自分のものだけ出す (チーム全体のログはダッシュボードに出さない)
 *  - チームのその他のデータ (大会など) は user_id を見ずに出す
 *  - 個人のデータは metadata.user_id か metadata.record.user_id が自分のときだけ出す。どちらも無ければ出す
 *  - place が無い行は旧カラム location を使い、metadata が null なら {} にそろえる
 *  - calendar_view のエラーは投げる / data が null なら空配列
 *  - 月間サマリーは未ログインなら認証エラー
 */
import { describe, expect, it } from "vitest";
import { DashboardAPI } from "../../api/dashboard";
import { createMockSupabaseClient } from "../../__mocks__/supabase";
import { createSupabaseMock } from "../utils/supabase-mock";

const ME = "test-user-id";

const row = (id: string, itemType: string, metadata: Record<string, unknown> | null, extra: Record<string, unknown> = {}) => ({
  id,
  item_type: itemType,
  item_date: "2026-11-10",
  title: id,
  place: "市民プール",
  note: null,
  metadata,
  ...extra,
});

describe("DashboardAPI.getCalendarEntries の表示対象", () => {
  it("チームの練習ログは自分の分だけ、チームのその他のデータは誰のものでも出す", async () => {
    const supabase = createSupabaseMock({ userId: ME });
    supabase.queueTable("calendar_view", [
      {
        data: [
          row("team-log-mine", "practice_log", { team_id: "t1", user_id: ME }),
          row("team-log-other", "practice_log", { team_id: "t1", user_id: "someone" }),
          row("team-competition", "competition", { team_id: "t1", user_id: "someone" }),
        ],
      },
    ]);

    const items = await new DashboardAPI(supabase.client).getCalendarEntries("2026-11-01", "2026-11-30");

    expect(items.map((i) => i.id)).toEqual(["team-log-mine", "team-competition"]);
  });

  it("個人のデータは metadata.user_id / metadata.record.user_id が自分のものだけ。どちらも無い行は出す", async () => {
    const supabase = createSupabaseMock({ userId: ME });
    supabase.queueTable("calendar_view", [
      {
        data: [
          row("practice-mine", "practice", { user_id: ME }),
          row("practice-other", "practice", { user_id: "someone" }),
          row("record-mine", "record", { record: { user_id: ME } }),
          row("record-other", "record", { record: { user_id: "someone" } }),
          row("no-owner", "competition", null),
        ],
      },
    ]);

    const items = await new DashboardAPI(supabase.client).getCalendarEntries("2026-11-01", "2026-11-30");

    expect(items.map((i) => i.id)).toEqual(["practice-mine", "record-mine", "no-owner"]);
  });

  it("place が無ければ location を使い、metadata が null なら {} にして editData に id と日付を入れる", async () => {
    const supabase = createSupabaseMock({ userId: ME });
    supabase.queueTable("calendar_view", [
      { data: [row("legacy", "competition", null, { place: null, location: "旧会場" })] },
    ]);

    const [item] = await new DashboardAPI(supabase.client).getCalendarEntries("2026-11-01", "2026-11-30");

    expect(item).toMatchObject({
      id: "legacy",
      type: "competition",
      date: "2026-11-10",
      place: "旧会場",
      metadata: {},
      editData: { id: "legacy", date: "2026-11-10" },
    });
  });

  it("期間で絞って問い合わせる", async () => {
    const supabase = createSupabaseMock({ userId: ME });
    await new DashboardAPI(supabase.client).getCalendarEntries("2026-11-01", "2026-11-30");
    const builder = supabase.getBuilder("calendar_view");
    expect(builder.gte).toHaveBeenCalledWith("item_date", "2026-11-01");
    expect(builder.lte).toHaveBeenCalledWith("item_date", "2026-11-30");
  });

  it("calendar_view のエラーは投げる / data が null なら空配列", async () => {
    const dbError = { code: "42501", message: "permission denied" };
    const failing = createSupabaseMock({ userId: ME });
    failing.queueTable("calendar_view", [{ data: null, error: dbError }]);
    await expect(
      new DashboardAPI(failing.client).getCalendarEntries("2026-11-01", "2026-11-30"),
    ).rejects.toBe(dbError);

    const empty = createSupabaseMock({ userId: ME });
    empty.queueTable("calendar_view", [{ data: null }]);
    await expect(
      new DashboardAPI(empty.client).getCalendarEntries("2026-11-01", "2026-11-30"),
    ).resolves.toEqual([]);
  });
});

describe("DashboardAPI.getMonthlySummary", () => {
  it("未ログインなら数えずに認証エラー", async () => {
    const client = createMockSupabaseClient({ userId: "" });
    await expect(new DashboardAPI(client).getMonthlySummary(2026, 11)).rejects.toThrow("認証が必要です");
    expect(client.from).not.toHaveBeenCalled();
  });
});

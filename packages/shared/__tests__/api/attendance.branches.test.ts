/**
 * AttendanceAPI の分岐テスト
 *
 * attendance.test.ts / attendance-edit-mark.test.ts が扱っていない経路を検証する。
 * - getMyAttendancesByMonth (月範囲での絞り込み・ID が無いときのクエリ省略・各エラー)
 * - bulkUpdateMyAttendances の入力検証 (空・重複・所有者・件数不一致) と大会経由の締切判定
 * - 大会経由でのチーム特定 (createAttendance / updateAttendance)
 * - 各クエリの error を握りつぶさずに投げること
 */
import { addDays, format, subDays } from "date-fns";
import { beforeEach, describe, expect, it } from "vitest";
import { AttendanceAPI } from "../../api/attendance";
import { createSupabaseMock } from "../utils/supabase-mock";

const USER_ID = "test-user-id";
const ymd = (d: Date) => format(d, "yyyy-MM-dd");
const tomorrow = () => ymd(addDays(new Date(), 1));
const yesterday = () => ymd(subDays(new Date(), 1));
const EDIT_MARK_RE = /\(\d{2}\/\d{2}\s\d{2}:\d{2}締切後編集\)/;

describe("AttendanceAPI 分岐", () => {
  let supabaseMock: ReturnType<typeof createSupabaseMock>;
  let api: AttendanceAPI;

  beforeEach(() => {
    supabaseMock = createSupabaseMock({ userId: USER_ID });
    api = new AttendanceAPI(supabaseMock.client);
  });

  describe("getAttendanceByPractice / getAttendanceByCompetition のエラー伝播", () => {
    it("練習の取得エラーはメンバーシップ確認前に投げる", async () => {
      const error = { message: "practice fetch failed" };
      supabaseMock.queueTable("practices", [{ data: null, error }]);

      await expect(api.getAttendanceByPractice("practice-1")).rejects.toBe(
        error,
      );
      expect(supabaseMock.getBuilderHistory("team_memberships")).toHaveLength(
        0,
      );
    });

    it("練習が見つからない (data=null) ときはチーム練習ではないエラー", async () => {
      supabaseMock.queueTable("practices", [{ data: null }]);
      await expect(api.getAttendanceByPractice("practice-1")).rejects.toThrow(
        "チーム練習ではありません",
      );
    });

    it("練習の出欠取得エラーを投げ、作成日時の昇順で取得している", async () => {
      const error = { message: "attendance fetch failed" };
      supabaseMock.queueTable("practices", [{ data: { team_id: "team-1" } }]);
      supabaseMock.queueTable("team_memberships", [{ data: { id: "m-1" } }]);
      supabaseMock.queueTable("team_attendance", [{ data: null, error }]);

      await expect(api.getAttendanceByPractice("practice-1")).rejects.toBe(
        error,
      );
      const builder = supabaseMock.getBuilder("team_attendance");
      expect(builder.eq).toHaveBeenCalledWith("practice_id", "practice-1");
      expect(builder.order).toHaveBeenCalledWith("created_at", {
        ascending: true,
      });
    });

    it("大会の取得エラーはメンバーシップ確認前に投げる", async () => {
      const error = { message: "competition fetch failed" };
      supabaseMock.queueTable("competitions", [{ data: null, error }]);

      await expect(
        api.getAttendanceByCompetition("competition-1"),
      ).rejects.toBe(error);
      expect(supabaseMock.getBuilderHistory("team_memberships")).toHaveLength(
        0,
      );
    });

    it("大会が見つからない (data=null) ときはチーム大会ではないエラー", async () => {
      supabaseMock.queueTable("competitions", [{ data: null }]);
      await expect(
        api.getAttendanceByCompetition("competition-1"),
      ).rejects.toThrow("チーム大会ではありません");
    });

    it("大会の出欠取得エラーを投げる", async () => {
      const error = { message: "attendance fetch failed" };
      supabaseMock.queueTable("competitions", [
        { data: { team_id: "team-1" } },
      ]);
      supabaseMock.queueTable("team_memberships", [{ data: { id: "m-1" } }]);
      supabaseMock.queueTable("team_attendance", [{ data: null, error }]);

      await expect(
        api.getAttendanceByCompetition("competition-1"),
      ).rejects.toBe(error);
      expect(
        supabaseMock.getBuilder("team_attendance").eq,
      ).toHaveBeenCalledWith("competition_id", "competition-1");
    });
  });

  describe("getMyAttendancesByMonth", () => {
    const allowMembership = () =>
      supabaseMock.queueTable("team_memberships", [{ data: { id: "m-1" } }]);

    it("指定月の練習・大会の自分の出欠を統合し、team_id を付けて返す", async () => {
      allowMembership();
      supabaseMock.queueTable("practices", [
        { data: [{ id: "p-1" }, { id: "p-2" }] },
      ]);
      supabaseMock.queueTable("competitions", [{ data: [{ id: "c-1" }] }]);
      supabaseMock.queueTable("team_attendance", [
        { data: [{ id: "a-p1" }, { id: "a-p2" }] },
        { data: [{ id: "a-c1" }] },
      ]);

      const result = await api.getMyAttendancesByMonth("team-1", 2024, 2);

      expect(result).toEqual([
        { id: "a-p1", team_id: "team-1" },
        { id: "a-p2", team_id: "team-1" },
        { id: "a-c1", team_id: "team-1" },
      ]);

      // 2024年2月 (うるう年) の範囲で絞り込む
      for (const table of ["practices", "competitions"]) {
        const b = supabaseMock.getBuilder(table);
        expect(b.eq).toHaveBeenCalledWith("team_id", "team-1");
        expect(b.gte).toHaveBeenCalledWith("date", "2024-02-01");
        expect(b.lte).toHaveBeenCalledWith("date", "2024-02-29");
      }

      const practiceAtt = supabaseMock.getBuilder("team_attendance", 0);
      expect(practiceAtt.eq).toHaveBeenCalledWith("user_id", USER_ID);
      expect(practiceAtt.in).toHaveBeenCalledWith("practice_id", [
        "p-1",
        "p-2",
      ]);
      const competitionAtt = supabaseMock.getBuilder("team_attendance", 1);
      expect(competitionAtt.in).toHaveBeenCalledWith("competition_id", ["c-1"]);
    });

    it("月内に練習・大会が無いときは出欠テーブルを問い合わせずに空配列を返す", async () => {
      allowMembership();
      supabaseMock.queueTable("practices", [{ data: null }]);
      supabaseMock.queueTable("competitions", [{ data: [] }]);

      await expect(
        api.getMyAttendancesByMonth("team-1", 2025, 1),
      ).resolves.toEqual([]);
      expect(supabaseMock.getBuilderHistory("team_attendance")).toHaveLength(0);
    });

    it("練習だけある月は大会側の出欠クエリを省略する", async () => {
      allowMembership();
      supabaseMock.queueTable("practices", [{ data: [{ id: "p-1" }] }]);
      supabaseMock.queueTable("competitions", [{ data: null }]);
      supabaseMock.queueTable("team_attendance", [{ data: null }]);

      await expect(
        api.getMyAttendancesByMonth("team-1", 2025, 1),
      ).resolves.toEqual([]);
      expect(supabaseMock.getBuilderHistory("team_attendance")).toHaveLength(1);
      expect(
        supabaseMock.getBuilder("team_attendance").in,
      ).toHaveBeenCalledWith("practice_id", ["p-1"]);
    });

    it("メンバーでなければ練習を取得しない", async () => {
      supabaseMock.queueTable("team_memberships", [
        { data: null },
        { data: null },
      ]);

      await expect(
        api.getMyAttendancesByMonth("team-1", 2025, 1),
      ).rejects.toThrow("チームへのアクセス権限がありません");
      expect(supabaseMock.getBuilderHistory("practices")).toHaveLength(0);
    });

    it("練習 ID 取得のエラーを投げる", async () => {
      const error = { message: "practices failed" };
      allowMembership();
      supabaseMock.queueTable("practices", [{ data: null, error }]);

      await expect(api.getMyAttendancesByMonth("team-1", 2025, 1)).rejects.toBe(
        error,
      );
      expect(supabaseMock.getBuilderHistory("competitions")).toHaveLength(0);
    });

    it("大会 ID 取得のエラーを投げる", async () => {
      const error = { message: "competitions failed" };
      allowMembership();
      supabaseMock.queueTable("practices", [{ data: [] }]);
      supabaseMock.queueTable("competitions", [{ data: null, error }]);

      await expect(api.getMyAttendancesByMonth("team-1", 2025, 1)).rejects.toBe(
        error,
      );
    });

    it("練習の出欠取得エラーを投げる", async () => {
      const error = { message: "practice attendance failed" };
      allowMembership();
      supabaseMock.queueTable("practices", [{ data: [{ id: "p-1" }] }]);
      supabaseMock.queueTable("competitions", [{ data: [{ id: "c-1" }] }]);
      supabaseMock.queueTable("team_attendance", [{ data: null, error }]);

      await expect(api.getMyAttendancesByMonth("team-1", 2025, 1)).rejects.toBe(
        error,
      );
      expect(supabaseMock.getBuilderHistory("team_attendance")).toHaveLength(1);
    });

    it("大会の出欠取得エラーを投げる", async () => {
      const error = { message: "competition attendance failed" };
      allowMembership();
      supabaseMock.queueTable("practices", [{ data: [] }]);
      supabaseMock.queueTable("competitions", [{ data: [{ id: "c-1" }] }]);
      supabaseMock.queueTable("team_attendance", [{ data: null, error }]);

      await expect(api.getMyAttendancesByMonth("team-1", 2025, 1)).rejects.toBe(
        error,
      );
    });
  });

  describe("bulkUpdateMyAttendances の入力検証", () => {
    it("空配列なら DB に触らず空配列を返す", async () => {
      await expect(api.bulkUpdateMyAttendances([])).resolves.toEqual([]);
      expect(supabaseMock.client.from).not.toHaveBeenCalled();
    });

    it("未認証ならエラー (空配列でも認証を先に確認する)", async () => {
      supabaseMock = createSupabaseMock({ userId: "" });
      api = new AttendanceAPI(supabaseMock.client);
      await expect(api.bulkUpdateMyAttendances([])).rejects.toThrow(
        "認証が必要です",
      );
    });

    it("同じ attendanceId が重複したら ID を1つにまとめ、最後の値で1回だけ更新する", async () => {
      supabaseMock.queueTable("team_attendance", [
        {
          data: [
            {
              id: "a-1",
              user_id: USER_ID,
              practice_id: "p-1",
              competition_id: null,
            },
          ],
        },
        { data: { id: "a-1", status: "absent", note: "最後" } },
      ]);
      supabaseMock.queueTable("practices", [
        { data: { attendance_status: "open", date: tomorrow() } },
      ]);

      const result = await api.bulkUpdateMyAttendances([
        { attendanceId: "a-1", status: "present", note: "最初" },
        { attendanceId: "a-1", status: "absent", note: "最後" },
      ]);

      expect(result).toEqual([{ id: "a-1", status: "absent", note: "最後" }]);
      expect(
        supabaseMock.getBuilder("team_attendance", 0).in,
      ).toHaveBeenCalledWith("id", ["a-1"]);
      // 所有者確認 + 更新1回 = 2回
      expect(supabaseMock.getBuilderHistory("team_attendance")).toHaveLength(2);
      const updateBuilder = supabaseMock.getBuilder("team_attendance", 1);
      expect(updateBuilder.update).toHaveBeenCalledWith({
        status: "absent",
        note: "最後",
      });
      expect(updateBuilder.eq).toHaveBeenCalledWith("id", "a-1");
    });

    it("所有者確認クエリのエラーを投げる", async () => {
      const error = { message: "check failed" };
      supabaseMock.queueTable("team_attendance", [{ data: null, error }]);

      await expect(
        api.bulkUpdateMyAttendances([
          { attendanceId: "a-1", status: "present", note: null },
        ]),
      ).rejects.toBe(error);
    });

    it("見つかった件数が要求より少なければエラーにして更新しない", async () => {
      supabaseMock.queueTable("team_attendance", [
        {
          data: [
            {
              id: "a-1",
              user_id: USER_ID,
              practice_id: "p-1",
              competition_id: null,
            },
          ],
        },
      ]);

      await expect(
        api.bulkUpdateMyAttendances([
          { attendanceId: "a-1", status: "present", note: null },
          { attendanceId: "a-2", status: "present", note: null },
        ]),
      ).rejects.toThrow("一部の出欠情報が見つかりません");
      expect(supabaseMock.getBuilderHistory("team_attendance")).toHaveLength(1);
    });

    it("data が null でも見つからないエラーにする", async () => {
      supabaseMock.queueTable("team_attendance", [{ data: null }]);
      await expect(
        api.bulkUpdateMyAttendances([
          { attendanceId: "a-1", status: "present", note: null },
        ]),
      ).rejects.toThrow("一部の出欠情報が見つかりません");
    });

    it("他人の出欠が1件でも含まれていればエラーにして更新しない", async () => {
      supabaseMock.queueTable("team_attendance", [
        {
          data: [
            {
              id: "a-1",
              user_id: USER_ID,
              practice_id: "p-1",
              competition_id: null,
            },
            {
              id: "a-2",
              user_id: "other-user",
              practice_id: "p-1",
              competition_id: null,
            },
          ],
        },
      ]);

      await expect(
        api.bulkUpdateMyAttendances([
          { attendanceId: "a-1", status: "present", note: null },
          { attendanceId: "a-2", status: "present", note: null },
        ]),
      ).rejects.toThrow("自分の出欠情報のみ更新可能です");
      expect(supabaseMock.getBuilderHistory("team_attendance")).toHaveLength(1);
    });

    it("返ってきた行の ID が要求と食い違う (件数は一致) ときはその ID が見つからないエラー", async () => {
      supabaseMock.queueTable("team_attendance", [
        {
          data: [
            {
              id: "a-x",
              user_id: USER_ID,
              practice_id: "p-1",
              competition_id: null,
            },
          ],
        },
      ]);

      await expect(
        api.bulkUpdateMyAttendances([
          { attendanceId: "a-1", status: "present", note: null },
        ]),
      ).rejects.toThrow("出欠情報 a-1 が見つかりません");
    });
  });

  describe("bulkUpdateMyAttendances の締切判定 (大会・日付)", () => {
    const queueOwned = (row: {
      practice_id: string | null;
      competition_id: string | null;
    }) =>
      supabaseMock.queueTable("team_attendance", [
        { data: [{ id: "a-1", user_id: USER_ID, ...row }] },
        { data: { id: "a-1" } },
      ]);

    const updatedNote = () =>
      (
        supabaseMock.getBuilder("team_attendance", 1).update.mock
          .calls[0]?.[0] as {
          note: string | null;
        }
      ).note;

    it("大会の出欠は competitions の attendance_status で締切を判定し、締切後ならマークを付ける", async () => {
      queueOwned({ practice_id: null, competition_id: "c-1" });
      supabaseMock.queueTable("competitions", [
        { data: { attendance_status: "closed", date: tomorrow() } },
      ]);

      await api.bulkUpdateMyAttendances([
        { attendanceId: "a-1", status: "absent", note: "体調" },
      ]);

      expect(supabaseMock.getBuilder("competitions").eq).toHaveBeenCalledWith(
        "id",
        "c-1",
      );
      expect(supabaseMock.getBuilderHistory("practices")).toHaveLength(0);
      const note = updatedNote();
      expect(note).toMatch(/^体調 /);
      expect(note).toMatch(EDIT_MARK_RE);
    });

    it("大会が open かつ未来日ならマークを付けない", async () => {
      queueOwned({ practice_id: null, competition_id: "c-1" });
      supabaseMock.queueTable("competitions", [
        { data: { attendance_status: "open", date: tomorrow() } },
      ]);

      await api.bulkUpdateMyAttendances([
        { attendanceId: "a-1", status: "absent", note: "体調" },
      ]);
      expect(updatedNote()).toBe("体調");
    });

    it("DB 上は open でもイベント日が過去なら締切後としてマークを付ける", async () => {
      queueOwned({ practice_id: "p-1", competition_id: null });
      supabaseMock.queueTable("practices", [
        { data: { attendance_status: "open", date: yesterday() } },
      ]);

      await api.bulkUpdateMyAttendances([
        { attendanceId: "a-1", status: "present", note: null },
      ]);
      expect(updatedNote()).toMatch(new RegExp(`^${EDIT_MARK_RE.source}$`));
    });

    it("練習にも大会にも紐づかない出欠は締切扱いにせず、イベントを問い合わせない", async () => {
      queueOwned({ practice_id: null, competition_id: null });

      await api.bulkUpdateMyAttendances([
        { attendanceId: "a-1", status: "present", note: "x" },
      ]);
      expect(updatedNote()).toBe("x");
      expect(supabaseMock.getBuilderHistory("practices")).toHaveLength(0);
      expect(supabaseMock.getBuilderHistory("competitions")).toHaveLength(0);
    });

    it("締切判定用の練習取得エラーを投げる", async () => {
      const error = { message: "practice status failed" };
      queueOwned({ practice_id: "p-1", competition_id: null });
      supabaseMock.queueTable("practices", [{ data: null, error }]);

      await expect(
        api.bulkUpdateMyAttendances([
          { attendanceId: "a-1", status: "present", note: null },
        ]),
      ).rejects.toBe(error);
    });

    it("締切判定用の大会取得エラーを投げる", async () => {
      const error = { message: "competition status failed" };
      queueOwned({ practice_id: null, competition_id: "c-1" });
      supabaseMock.queueTable("competitions", [{ data: null, error }]);

      await expect(
        api.bulkUpdateMyAttendances([
          { attendanceId: "a-1", status: "present", note: null },
        ]),
      ).rejects.toBe(error);
    });

    it("更新クエリのエラーを投げる", async () => {
      const error = { message: "update failed" };
      supabaseMock.queueTable("team_attendance", [
        {
          data: [
            {
              id: "a-1",
              user_id: USER_ID,
              practice_id: null,
              competition_id: null,
            },
          ],
        },
        { data: null, error },
      ]);

      await expect(
        api.bulkUpdateMyAttendances([
          { attendanceId: "a-1", status: "present", note: null },
        ]),
      ).rejects.toBe(error);
    });
  });

  describe("updateMyAttendance", () => {
    it("出欠行が見つからなければ自分の出欠ではないエラー", async () => {
      supabaseMock.queueTable("team_attendance", [{ data: null }]);
      await expect(
        api.updateMyAttendance("a-1", { status: "present" }),
      ).rejects.toThrow("自分の出欠情報のみ更新可能です");
    });

    it("大会の出欠は大会が open・未来日なら note をそのまま更新する", async () => {
      supabaseMock.queueTable("team_attendance", [
        {
          data: { user_id: USER_ID, practice_id: null, competition_id: "c-1" },
        },
        { data: { id: "a-1", note: "遅刻" } },
      ]);
      // canSubmitAttendance と isEventClosed でそれぞれ1回ずつ大会を読む
      supabaseMock.queueTable("competitions", [
        { data: { attendance_status: "open", date: tomorrow() } },
        { data: { attendance_status: "open", date: tomorrow() } },
      ]);

      await expect(
        api.updateMyAttendance("a-1", { note: "遅刻" }),
      ).resolves.toEqual({
        id: "a-1",
        note: "遅刻",
      });
      expect(
        supabaseMock.getBuilder("team_attendance", 1).update,
      ).toHaveBeenCalledWith({
        note: "遅刻",
      });
    });

    it("更新クエリのエラーを投げる", async () => {
      const error = { message: "update failed" };
      supabaseMock.queueTable("team_attendance", [
        {
          data: { user_id: USER_ID, practice_id: "p-1", competition_id: null },
        },
        { data: null, error },
      ]);
      supabaseMock.queueTable("practices", [
        { data: { attendance_status: "open", date: tomorrow() } },
        { data: { attendance_status: "open", date: tomorrow() } },
      ]);

      await expect(
        api.updateMyAttendance("a-1", { status: "present" }),
      ).rejects.toBe(error);
    });
  });

  describe("createAttendance / updateAttendance (管理者用)", () => {
    const insertInput = {
      practice_id: null,
      competition_id: "c-1",
      user_id: "member-1",
      status: "present" as const,
      note: null,
    };

    it("createAttendance: 大会の team_id で管理者権限を確認して insert する", async () => {
      supabaseMock.queueTable("competitions", [
        { data: { team_id: "team-9" } },
      ]);
      supabaseMock.queueTable("team_memberships", [
        { data: { role: "admin" } },
      ]);
      supabaseMock.queueTable("team_attendance", [
        { data: { id: "a-new", ...insertInput } },
      ]);

      await expect(api.createAttendance(insertInput)).resolves.toEqual({
        id: "a-new",
        ...insertInput,
      });
      expect(supabaseMock.getBuilder("competitions").eq).toHaveBeenCalledWith(
        "id",
        "c-1",
      );
      expect(
        supabaseMock.getBuilder("team_memberships").eq,
      ).toHaveBeenCalledWith("team_id", "team-9");
      expect(
        supabaseMock.getBuilder("team_attendance").insert,
      ).toHaveBeenCalledWith(insertInput);
    });

    it("createAttendance: 大会が個人大会ならチーム情報が見つからないエラー", async () => {
      supabaseMock.queueTable("competitions", [{ data: { team_id: null } }]);
      await expect(api.createAttendance(insertInput)).rejects.toThrow(
        "チーム情報が見つかりません",
      );
      expect(supabaseMock.getBuilderHistory("team_attendance")).toHaveLength(0);
    });

    it("createAttendance: 練習も大会も指定されていなければ DB を引かずにエラー", async () => {
      await expect(
        api.createAttendance({ ...insertInput, competition_id: null }),
      ).rejects.toThrow("チーム情報が見つかりません");
      expect(supabaseMock.client.from).not.toHaveBeenCalled();
    });

    it("createAttendance: insert エラーを投げる", async () => {
      const error = { message: "insert failed" };
      supabaseMock.queueTable("competitions", [
        { data: { team_id: "team-9" } },
      ]);
      supabaseMock.queueTable("team_memberships", [
        { data: { role: "admin" } },
      ]);
      supabaseMock.queueTable("team_attendance", [{ data: null, error }]);

      await expect(api.createAttendance(insertInput)).rejects.toBe(error);
    });

    it("updateAttendance: 大会の出欠は大会の team_id で管理者権限を確認する", async () => {
      supabaseMock.queueTable("team_attendance", [
        { data: { practice_id: null, competition_id: "c-1" } },
        { data: { id: "a-1", status: "absent" } },
      ]);
      supabaseMock.queueTable("competitions", [
        { data: { team_id: "team-9" } },
      ]);
      supabaseMock.queueTable("team_memberships", [
        { data: { role: "admin" } },
      ]);

      await expect(
        api.updateAttendance("a-1", { status: "absent" }),
      ).resolves.toEqual({
        id: "a-1",
        status: "absent",
      });
      expect(supabaseMock.getBuilderHistory("practices")).toHaveLength(0);
      expect(
        supabaseMock.getBuilder("team_memberships").eq,
      ).toHaveBeenCalledWith("team_id", "team-9");
      const updateBuilder = supabaseMock.getBuilder("team_attendance", 1);
      expect(updateBuilder.update).toHaveBeenCalledWith({ status: "absent" });
      expect(updateBuilder.eq).toHaveBeenCalledWith("id", "a-1");
    });

    it("updateAttendance: update エラーを投げる", async () => {
      const error = { message: "update failed" };
      supabaseMock.queueTable("team_attendance", [
        { data: { practice_id: "p-1", competition_id: null } },
        { data: null, error },
      ]);
      supabaseMock.queueTable("practices", [{ data: { team_id: "team-1" } }]);
      supabaseMock.queueTable("team_memberships", [
        { data: { role: "admin" } },
      ]);

      await expect(
        api.updateAttendance("a-1", { status: "absent" }),
      ).rejects.toBe(error);
    });
  });

  describe("canSubmitAttendance のエラー・境界", () => {
    it("練習の取得エラーを投げる", async () => {
      const error = { message: "practice failed" };
      supabaseMock.queueTable("practices", [{ data: null, error }]);
      await expect(api.canSubmitAttendance("p-1", null)).rejects.toBe(error);
    });

    it("大会の取得エラーを投げる", async () => {
      const error = { message: "competition failed" };
      supabaseMock.queueTable("competitions", [{ data: null, error }]);
      await expect(api.canSubmitAttendance(null, "c-1")).rejects.toBe(error);
    });

    it("open で日付が無ければ提出可能", async () => {
      supabaseMock.queueTable("practices", [
        { data: { attendance_status: "open", date: null } },
      ]);
      await expect(api.canSubmitAttendance("p-1", null)).resolves.toBe(true);
    });

    it("attendance_status が未設定 (null) なら未来日でも提出不可", async () => {
      supabaseMock.queueTable("competitions", [
        { data: { attendance_status: null, date: tomorrow() } },
      ]);
      await expect(api.canSubmitAttendance(null, "c-1")).resolves.toBe(false);
    });

    it("行が見つからない (data=null) なら提出不可", async () => {
      supabaseMock.queueTable("practices", [{ data: null }]);
      await expect(api.canSubmitAttendance("p-1", null)).resolves.toBe(false);
    });
  });
});

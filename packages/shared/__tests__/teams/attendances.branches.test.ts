/**
 * TeamAttendancesAPI の分岐テスト (大会経由のチーム特定・クエリエラー伝播)
 *
 * attendances.test.ts は練習経由の正常系と権限ガードを扱う。ここでは
 * - upsert / update で competition_id からチームを特定する経路
 * - 各クエリが error を返したときに後続処理へ進まずそのエラーを投げること
 * - data が null のときのフォールバック
 * を検証する。
 */
import { beforeEach, describe, expect, it } from "vitest";
import { TeamAttendancesAPI } from "../../api/teams/attendances";
import { createSupabaseMock } from "../utils/supabase-mock";

const competitionInput = {
  practice_id: null,
  competition_id: "competition-1",
  user_id: "member-1",
  status: "present" as const,
  note: null,
};

describe("TeamAttendancesAPI 分岐", () => {
  let supabaseMock: ReturnType<typeof createSupabaseMock>;
  let api: TeamAttendancesAPI;

  beforeEach(() => {
    supabaseMock = createSupabaseMock();
    api = new TeamAttendancesAPI(supabaseMock.client);
  });

  describe("listByTeam", () => {
    it("練習側の取得でエラーならそのエラーを投げる", async () => {
      const error = { message: "practice side failed" };
      supabaseMock.queueTable("team_memberships", [{ data: { id: "m-1" } }]);
      supabaseMock.queueTable("team_attendance", [
        { data: null, error },
        { data: [] },
      ]);

      await expect(api.listByTeam("team-1")).rejects.toBe(error);
    });

    it("大会側の取得でエラーならそのエラーを投げる", async () => {
      const error = { message: "competition side failed" };
      supabaseMock.queueTable("team_memberships", [{ data: { id: "m-1" } }]);
      supabaseMock.queueTable("team_attendance", [
        { data: [{ id: "a1" }] },
        { data: null, error },
      ]);

      await expect(api.listByTeam("team-1")).rejects.toBe(error);
    });

    it("両方 data が null のときは空配列を返し、team_id で絞り込む", async () => {
      supabaseMock.queueTable("team_memberships", [{ data: { id: "m-1" } }]);
      supabaseMock.queueTable("team_attendance", [
        { data: null },
        { data: null },
      ]);

      await expect(api.listByTeam("team-1")).resolves.toEqual([]);
      expect(
        supabaseMock.getBuilder("team_attendance", 0).eq,
      ).toHaveBeenCalledWith("practice.team_id", "team-1");
      expect(
        supabaseMock.getBuilder("team_attendance", 1).eq,
      ).toHaveBeenCalledWith("competition.team_id", "team-1");
    });
  });

  describe("listByPractice / listByCompetition", () => {
    it("練習の取得エラーはメンバーシップ確認前に投げる", async () => {
      const error = { message: "practice fetch failed" };
      supabaseMock.queueTable("practices", [{ data: null, error }]);

      await expect(api.listByPractice("practice-1")).rejects.toBe(error);
      expect(supabaseMock.getBuilderHistory("team_memberships")).toHaveLength(
        0,
      );
    });

    it("練習が見つからない (data=null) ときはチーム練習ではないエラー", async () => {
      supabaseMock.queueTable("practices", [{ data: null }]);
      await expect(api.listByPractice("practice-1")).rejects.toThrow(
        "チーム練習ではありません",
      );
    });

    it("練習の出欠取得エラーを投げる", async () => {
      const error = { message: "attendance fetch failed" };
      supabaseMock.queueTable("practices", [{ data: { team_id: "team-1" } }]);
      supabaseMock.queueTable("team_memberships", [{ data: { id: "m-1" } }]);
      supabaseMock.queueTable("team_attendance", [{ data: null, error }]);

      await expect(api.listByPractice("practice-1")).rejects.toBe(error);
      expect(
        supabaseMock.getBuilder("team_attendance").eq,
      ).toHaveBeenCalledWith("practice_id", "practice-1");
    });

    it("大会の取得エラーはメンバーシップ確認前に投げる", async () => {
      const error = { message: "competition fetch failed" };
      supabaseMock.queueTable("competitions", [{ data: null, error }]);

      await expect(api.listByCompetition("competition-1")).rejects.toBe(error);
      expect(supabaseMock.getBuilderHistory("team_memberships")).toHaveLength(
        0,
      );
    });

    it("大会が見つからない (data=null) ときはチーム大会ではないエラー", async () => {
      supabaseMock.queueTable("competitions", [{ data: null }]);
      await expect(api.listByCompetition("competition-1")).rejects.toThrow(
        "チーム大会ではありません",
      );
    });

    it("大会の出欠取得エラーを投げる", async () => {
      const error = { message: "attendance fetch failed" };
      supabaseMock.queueTable("competitions", [
        { data: { team_id: "team-1" } },
      ]);
      supabaseMock.queueTable("team_memberships", [{ data: { id: "m-1" } }]);
      supabaseMock.queueTable("team_attendance", [{ data: null, error }]);

      await expect(api.listByCompetition("competition-1")).rejects.toBe(error);
      expect(
        supabaseMock.getBuilder("team_attendance").eq,
      ).toHaveBeenCalledWith("competition_id", "competition-1");
    });
  });

  describe("upsert", () => {
    it("competition_id のみ指定時は大会の team_id でメンバーシップを確認して upsert する", async () => {
      const upserted = { id: "attendance-1", ...competitionInput };
      supabaseMock.queueTable("competitions", [
        { data: { team_id: "team-9" } },
      ]);
      supabaseMock.queueTable("team_memberships", [{ data: { id: "m-1" } }]);
      supabaseMock.queueTable("team_attendance", [{ data: upserted }]);

      await expect(api.upsert(competitionInput)).resolves.toEqual(upserted);

      expect(supabaseMock.getBuilder("competitions").eq).toHaveBeenCalledWith(
        "id",
        "competition-1",
      );
      expect(
        supabaseMock.getBuilder("team_memberships").eq,
      ).toHaveBeenCalledWith("team_id", "team-9");
      expect(supabaseMock.getBuilderHistory("practices")).toHaveLength(0);
      expect(
        supabaseMock.getBuilder("team_attendance").upsert,
      ).toHaveBeenCalledWith(competitionInput);
    });

    it("大会の取得エラーを投げ、upsert しない", async () => {
      const error = { message: "competition fetch failed" };
      supabaseMock.queueTable("competitions", [{ data: null, error }]);

      await expect(api.upsert(competitionInput)).rejects.toBe(error);
      expect(supabaseMock.getBuilderHistory("team_attendance")).toHaveLength(0);
    });

    it("大会が個人大会 (team_id=null) ならチーム対象が特定できないエラー", async () => {
      supabaseMock.queueTable("competitions", [{ data: { team_id: null } }]);
      await expect(api.upsert(competitionInput)).rejects.toThrow(
        "チーム対象が特定できません",
      );
    });

    it("大会が見つからない (data=null) ならチーム対象が特定できないエラー", async () => {
      supabaseMock.queueTable("competitions", [{ data: null }]);
      await expect(api.upsert(competitionInput)).rejects.toThrow(
        "チーム対象が特定できません",
      );
    });

    it("練習の取得エラーを投げる", async () => {
      const error = { message: "practice fetch failed" };
      supabaseMock.queueTable("practices", [{ data: null, error }]);

      await expect(
        api.upsert({
          ...competitionInput,
          practice_id: "practice-1",
          competition_id: null,
        }),
      ).rejects.toBe(error);
    });

    it("練習が見つからない (data=null) ならチーム対象が特定できないエラー", async () => {
      supabaseMock.queueTable("practices", [{ data: null }]);
      await expect(
        api.upsert({
          ...competitionInput,
          practice_id: "practice-1",
          competition_id: null,
        }),
      ).rejects.toThrow("チーム対象が特定できません");
    });

    it("upsert 自体のエラーを投げる", async () => {
      const error = { message: "upsert failed" };
      supabaseMock.queueTable("competitions", [
        { data: { team_id: "team-1" } },
      ]);
      supabaseMock.queueTable("team_memberships", [{ data: { id: "m-1" } }]);
      supabaseMock.queueTable("team_attendance", [{ data: null, error }]);

      await expect(api.upsert(competitionInput)).rejects.toBe(error);
    });
  });

  describe("update", () => {
    it("既存行が大会の出欠なら大会の team_id でメンバーシップを確認して更新する", async () => {
      const updated = {
        id: "attendance-1",
        competition_id: "competition-1",
        status: "absent",
      };
      supabaseMock.queueTable("team_attendance", [
        { data: { practice_id: null, competition_id: "competition-1" } },
        { data: updated },
      ]);
      supabaseMock.queueTable("competitions", [
        { data: { team_id: "team-9" } },
      ]);
      supabaseMock.queueTable("team_memberships", [{ data: { id: "m-1" } }]);

      await expect(
        api.update("attendance-1", { status: "absent" as const }),
      ).resolves.toEqual(updated);

      expect(supabaseMock.getBuilder("competitions").eq).toHaveBeenCalledWith(
        "id",
        "competition-1",
      );
      expect(
        supabaseMock.getBuilder("team_memberships").eq,
      ).toHaveBeenCalledWith("team_id", "team-9");
      expect(supabaseMock.getBuilderHistory("practices")).toHaveLength(0);
      const updateBuilder = supabaseMock.getBuilder("team_attendance", 1);
      expect(updateBuilder.update).toHaveBeenCalledWith({ status: "absent" });
      expect(updateBuilder.eq).toHaveBeenCalledWith("id", "attendance-1");
    });

    it("既存行の取得エラーを投げる", async () => {
      const error = { message: "current fetch failed" };
      supabaseMock.queueTable("team_attendance", [{ data: null, error }]);

      await expect(api.update("attendance-1", { note: "x" })).rejects.toBe(
        error,
      );
      expect(supabaseMock.getBuilderHistory("team_attendance")).toHaveLength(1);
    });

    it("練習の取得エラーを投げる", async () => {
      const error = { message: "practice fetch failed" };
      supabaseMock.queueTable("team_attendance", [
        { data: { practice_id: "practice-1", competition_id: null } },
      ]);
      supabaseMock.queueTable("practices", [{ data: null, error }]);

      await expect(api.update("attendance-1", { note: "x" })).rejects.toBe(
        error,
      );
    });

    it("大会の取得エラーを投げる", async () => {
      const error = { message: "competition fetch failed" };
      supabaseMock.queueTable("team_attendance", [
        { data: { practice_id: null, competition_id: "competition-1" } },
      ]);
      supabaseMock.queueTable("competitions", [{ data: null, error }]);

      await expect(api.update("attendance-1", { note: "x" })).rejects.toBe(
        error,
      );
    });

    it("大会が見つからない (data=null) ならチーム対象が特定できないエラー", async () => {
      supabaseMock.queueTable("team_attendance", [
        { data: { practice_id: null, competition_id: "competition-1" } },
      ]);
      supabaseMock.queueTable("competitions", [{ data: null }]);

      await expect(api.update("attendance-1", { note: "x" })).rejects.toThrow(
        "チーム対象が特定できません",
      );
    });

    it("練習が見つからない (data=null) ならチーム対象が特定できないエラー", async () => {
      supabaseMock.queueTable("team_attendance", [
        { data: { practice_id: "practice-1", competition_id: null } },
      ]);
      supabaseMock.queueTable("practices", [{ data: null }]);

      await expect(api.update("attendance-1", { note: "x" })).rejects.toThrow(
        "チーム対象が特定できません",
      );
    });

    it("update 自体のエラーを投げる", async () => {
      const error = { message: "update failed" };
      supabaseMock.queueTable("team_attendance", [
        { data: { practice_id: "practice-1", competition_id: null } },
        { data: null, error },
      ]);
      supabaseMock.queueTable("practices", [{ data: { team_id: "team-1" } }]);
      supabaseMock.queueTable("team_memberships", [{ data: { id: "m-1" } }]);

      await expect(api.update("attendance-1", { note: "x" })).rejects.toBe(
        error,
      );
    });
  });

  describe("出欠提出ステータス更新", () => {
    it("練習: 見つからない (data=null) ときはチーム練習ではないエラー", async () => {
      supabaseMock.queueTable("practices", [{ data: null }]);
      await expect(
        api.updatePracticeAttendanceStatus("practice-1", "open"),
      ).rejects.toThrow("チーム練習ではありません");
    });

    it("練習: 更新エラーを投げる", async () => {
      const error = { message: "update failed" };
      supabaseMock.queueTable("practices", [
        { data: { team_id: "team-1" } },
        { data: null, error },
      ]);
      supabaseMock.queueTable("team_memberships", [
        { data: { role: "admin" } },
      ]);

      await expect(
        api.updatePracticeAttendanceStatus("practice-1", "open"),
      ).rejects.toBe(error);
    });

    it("大会: 見つからない (data=null) ときはチーム大会ではないエラー", async () => {
      supabaseMock.queueTable("competitions", [{ data: null }]);
      await expect(
        api.updateCompetitionAttendanceStatus("competition-1", "open"),
      ).rejects.toThrow("チーム大会ではありません");
    });

    it("大会: 更新エラーを投げる", async () => {
      const error = { message: "update failed" };
      supabaseMock.queueTable("competitions", [
        { data: { team_id: "team-1" } },
        { data: null, error },
      ]);
      supabaseMock.queueTable("team_memberships", [
        { data: { role: "admin" } },
      ]);

      await expect(
        api.updateCompetitionAttendanceStatus("competition-1", "open"),
      ).rejects.toBe(error);
    });
  });
});

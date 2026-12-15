// =============================================================================
// チームAPI - bulkRegister（一括登録）
// =============================================================================

import { SupabaseClient } from "@supabase/supabase-js";
import { CompetitionInsert, PracticeInsert } from "../../types";
import { requireAuth, requireTeamAdmin } from "../auth-utils";

export interface BulkRegisterInput {
  practices: Array<{
    date: string;
    title?: string | null;
    place?: string | null;
    note?: string | null;
  }>;
  competitions: Array<{
    title?: string | null;
    date: string;
    end_date?: string | null; // 終了日（複数日開催の場合）
    place?: string | null;
    pool_type: number;
    note?: string | null;
  }>;
}

export interface BulkRegisterResult {
  success: boolean;
  practicesCreated: number;
  competitionsCreated: number;
  /** 生の DB メッセージは含めない。画面は code から各言語の文言を引く */
  errors: BulkRegisterError[];
}

export interface BulkRegisterError {
  target: "practices" | "competitions";
  code: "bulkRegisterPracticeFailed" | "bulkRegisterCompetitionFailed";
}

export class TeamBulkRegisterAPI {
  constructor(private supabase: SupabaseClient) {}

  /**
   * CompetitionとPracticeを一括登録
   */
  async bulkRegister(teamId: string, input: BulkRegisterInput): Promise<BulkRegisterResult> {
    const userId = await requireAuth(this.supabase);
    await requireTeamAdmin(this.supabase, teamId);

    const errors: BulkRegisterError[] = [];
    let practicesCreated = 0;
    let competitionsCreated = 0;

    // Practiceを一括登録
    if (input.practices.length > 0) {
      try {
        const practiceInserts: PracticeInsert[] = input.practices.map((practice) => ({
          user_id: userId,
          date: practice.date,
          title: practice.title || null,
          place: practice.place || null,
          note: practice.note || null,
          team_id: teamId,
        }));

        const { data: practiceData, error: practiceError } = await this.supabase
          .from("practices")
          .insert(practiceInserts)
          .select("id");

        if (practiceError) {
          // 生のエラーは画面に出さない (コードだけ返す)。原因はログに残す
          console.error("[bulkRegister] practices insert failed", practiceError);
          errors.push({ target: "practices", code: "bulkRegisterPracticeFailed" });
        } else {
          practicesCreated = practiceData?.length || 0;
        }
      } catch (error) {
        // 生のエラーは画面に出さない (コードだけ返す)。原因はログに残す
        console.error("[bulkRegister] practices insert threw", error);
        errors.push({ target: "practices", code: "bulkRegisterPracticeFailed" });
      }
    }

    // Competitionを一括登録
    if (input.competitions.length > 0) {
      try {
        const competitionInserts: CompetitionInsert[] = input.competitions.map((competition) => ({
          user_id: userId,
          team_id: teamId,
          title: competition.title || null,
          date: competition.date,
          end_date: competition.end_date || null, // 終了日（複数日開催の場合）
          place: competition.place || null,
          pool_type: competition.pool_type,
          note: competition.note || null,
          entry_status: "before",
        }));

        const { data: competitionData, error: competitionError } = await this.supabase
          .from("competitions")
          .insert(competitionInserts)
          .select("id");

        if (competitionError) {
          console.error("[bulkRegister] competitions insert failed", competitionError);
          errors.push({ target: "competitions", code: "bulkRegisterCompetitionFailed" });
        } else {
          competitionsCreated = competitionData?.length || 0;
        }
      } catch (error) {
        console.error("[bulkRegister] competitions insert threw", error);
        errors.push({ target: "competitions", code: "bulkRegisterCompetitionFailed" });
      }
    }

    return {
      success: errors.length === 0,
      practicesCreated,
      competitionsCreated,
      errors,
    };
  }
}

/**
 * auth.getUser() が通信エラーで user を返せなかったとき、「認証が必要です」に化けず
 * 通信エラーとして伝わることの回帰テスト。
 *
 * 背景: getUser() はサーバーに問い合わせるため、圏外・低速回線では user が null になる。
 * 以前は API 層が一律に「認証が必要です」を投げており、表示側で通信エラーと判別できず
 * 「保存に失敗しました」等の汎用文言になっていた。
 */
import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { authRequiredError, requireAuth, requireTeamAdmin, requireTeamMembership } from "../../api/auth-utils";
import { createSupabaseMock } from "../utils/supabase-mock";
import { PracticeLogTemplateAPI } from "../../api/practiceLogTemplates";
import { UserFacingError } from "../../utils/userFacingError";
import { isNetworkError } from "../../utils/networkError";

const offlineAuthError = Object.assign(new Error("Network request failed"), {
  name: "AuthRetryableFetchError",
  status: 0,
});

function clientWithGetUser(result: {
  data: { user: unknown };
  error: unknown;
}) {
  return {
    auth: { getUser: vi.fn().mockResolvedValue(result) },
    from: vi.fn(),
  } as unknown as SupabaseClient;
}

describe("authRequiredError", () => {
  it("通信エラーなら元のエラーをそのまま返す", () => {
    expect(authRequiredError(offlineAuthError)).toBe(offlineAuthError);
  });

  it("通信以外 (未ログイン等) なら「認証が必要です」", () => {
    const err = authRequiredError(new Error("Auth session missing!"));
    expect(err.message).toBe("認証が必要です");
    expect(authRequiredError(null).message).toBe("認証が必要です");
  });
});

describe("requireAuth", () => {
  it("通信エラーのときは通信エラーを投げる (UserFacingError にしない)", async () => {
    const supabase = clientWithGetUser({
      data: { user: null },
      error: offlineAuthError,
    });
    const error = await requireAuth(supabase).catch((e: unknown) => e);
    expect(error).not.toBeInstanceOf(UserFacingError);
    expect(isNetworkError(error)).toBe(true);
  });

  it("未ログインのときは従来どおり UserFacingError「認証が必要です」", async () => {
    const supabase = clientWithGetUser({
      data: { user: null },
      error: Object.assign(new Error("Auth session missing!"), {
        name: "AuthSessionMissingError",
        status: 400,
      }),
    });
    // v2 D9 で code (authRequired) が付いた。message と型で比べる
    const err = await requireAuth(supabase).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(UserFacingError);
    expect((err as UserFacingError).message).toBe("認証が必要です");
  });

  it("ユーザーが取れれば id を返す", async () => {
    const supabase = clientWithGetUser({
      data: { user: { id: "u1" } },
      error: null,
    });
    await expect(requireAuth(supabase)).resolves.toBe("u1");
  });
});

describe("API メソッド (例: PracticeLogTemplateAPI.createTemplate)", () => {
  it("getUser() が通信エラーなら、その通信エラーを投げる", async () => {
    const supabase = clientWithGetUser({
      data: { user: null },
      error: offlineAuthError,
    });
    const api = new PracticeLogTemplateAPI(supabase);
    const error = await api
      .createTemplate(
        {} as Parameters<PracticeLogTemplateAPI["createTemplate"]>[0],
      )
      .catch((e: unknown) => e);
    expect(isNetworkError(error)).toBe(true);
  });

  it("getUser() が単に user なしなら、従来どおり「認証が必要です」", async () => {
    const supabase = clientWithGetUser({ data: { user: null }, error: null });
    const api = new PracticeLogTemplateAPI(supabase);
    await expect(
      api.createTemplate(
        {} as Parameters<PracticeLogTemplateAPI["createTemplate"]>[0],
      ),
    ).rejects.toThrow("認証が必要です");
  });
});

// =============================================================================
// Sprint Contract v2 D9 (2026-12-14): 権限の確認で投げる UserFacingError にコードを持たせる
//   (各言語の文言に引き当てる。message は日本語の既定文言のまま)
// =============================================================================
describe("権限の確認のコード (v2 D9)", () => {
  async function caught(promise: Promise<unknown>): Promise<UserFacingError> {
    const err = await promise.then(
      () => null,
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(UserFacingError);
    return err as UserFacingError;
  }

  it("requireAuth: ログインしていなければ code = authRequired (message は「認証が必要です」)", async () => {
    const err = await caught(requireAuth(clientWithGetUser({ data: { user: null }, error: null })));
    expect(err.code).toBe("authRequired");
    expect(err.message).toBe("認証が必要です");
  });

  it("requireTeamMembership: メンバーでなければ code = teamAccessDenied", async () => {
    const mock = createSupabaseMock();
    // 1 回目: 現役のメンバーシップの確認 / 2 回目: 承認待ちかの確認。どちらも無い (承認待ちなら PENDING_APPROVAL になる)
    mock.queueTable("team_memberships", [
      { data: null, configure: (b) => { b.single.mockResolvedValue({ data: null, error: null }); } },
      { data: null, configure: (b) => { b.single.mockResolvedValue({ data: null, error: null }); } },
    ]);
    const err = await caught(requireTeamMembership(mock.client, "team-1"));
    expect(err.code).toBe("teamAccessDenied");
  });

  it("requireTeamAdmin: 管理者でなければ code = adminRequired", async () => {
    const mock = createSupabaseMock();
    mock.queueTable("team_memberships", [
      { data: null, configure: (b) => { b.single.mockResolvedValue({ data: null, error: null }); } },
    ]);
    const err = await caught(requireTeamAdmin(mock.client, "team-1"));
    expect(err.code).toBe("adminRequired");
  });
});


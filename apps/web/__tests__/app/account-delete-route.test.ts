// QA (Sprint Contract V-03): DELETE /api/account/delete のストレージ削除失敗時の
// フェイルクローズ動作を検証する。
//
// 観点:
//   1. delete-user-storage Edge Function 呼び出しがリトライしても失敗し続けた場合、
//      auth.admin.deleteUser() が一切呼ばれないこと(孤児ストレージ防止の裏側=
//      「孤児アカウント無しストレージ残存」ではなく「アカウントも残す」フェイルクローズ)。
//   2. 呼び出し元は 500 を返し、クライアントにエラーが伝わること。
//   3. リトライは最大3回まで試行されること(常時失敗ケースで invoke 呼び出し回数を数える)。
//   4. 1〜2回目が失敗し3回目で成功する場合は deleteUser が呼ばれ 200 が返ること。
//   5. 認証ヘッダーが無い/無効な場合、ストレージ削除にも deleteUser にも到達しないこと。
//
// トートロジー回避: 実ルートハンドラ (DELETE) を import し、依存モジュール
// (@supabase/supabase-js の createClient, @/lib/supabase-server の createAdminClient)
// のみを vi.mock で差し替える。retry回数・deleteUser呼び出しの有無という
// 「観測可能な副作用」のみを assertion 対象にする。
//
// v2 D8 (2026-12-14) の観点 (有料契約の解約) は末尾の describe。外部 API は次のとおり差し替える:
//   Stripe     … @/lib/stripe の getStripe (customers.search / subscriptions.list / subscriptions.cancel)
//   RevenueCat … fetch (本物の lib/revenuecat.ts を通し、store の見分けまで確かめる)
//   user_subscriptions … admin クライアントの from("user_subscriptions").select().eq().maybeSingle()
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";

const getUserMock = vi.fn();
vi.mock("@supabase/supabase-js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@supabase/supabase-js")>();
  return {
    ...actual,
    createClient: vi.fn(() => ({
      auth: { getUser: (...args: unknown[]) => getUserMock(...args) },
    })),
  };
});

const practicesDeleteMock = vi.fn();
const competitionsDeleteMock = vi.fn();
const functionsInvokeMock = vi.fn();
const deleteUserMock = vi.fn();
// QA (Sprint Contract): 大会削除に records カスケードを追加した
// delete_competition_with_records RPC が、退会フロー (このルート) からは
// 一切呼ばれないことを検証するためのスパイ。退会時の個人大会削除は
// 従来通り adminClient.from("competitions").delete() の直接削除で行われ、
// records は (SET NULL のまま) カスケード削除の対象外であることを固定する。
const rpcMock = vi.fn();

// v2 D8: 契約の状況 (user_subscriptions の行・Stripe・RevenueCat)
const billing = vi.hoisted(() => ({
  subscriptionRow: null as null | Record<string, unknown>,
  subscriptionRowError: null as null | { message: string },
  selectedColumns: [] as string[],
  stripeList: vi.fn(),
  stripeCancel: vi.fn(),
  stripeSearch: vi.fn(),
  fetch: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/stripe", () => ({
  getStripe: () => ({
    subscriptions: { list: billing.stripeList, cancel: billing.stripeCancel },
    customers: { search: billing.stripeSearch },
  }),
}));

vi.mock("@/lib/supabase-server", () => ({
  createAdminClient: vi.fn(() => ({
    from: (table: string) => {
      if (table === "practices") {
        return { delete: () => ({ eq: () => ({ is: () => practicesDeleteMock() }) }) };
      }
      if (table === "competitions") {
        return { delete: () => ({ eq: () => ({ is: () => competitionsDeleteMock() }) }) };
      }
      if (table === "user_subscriptions") {
        return {
          // 本物の PostgREST と同じく、select で選んだ列だけを返す
          // (実装が選んでいない列 (status など) に頼っていたら、テストでも undefined になる)
          select: (columns: string) => ({
            eq: () => ({
              maybeSingle: async () => {
                billing.selectedColumns.push(columns);
                const row = billing.subscriptionRow;
                const projected =
                  row === null
                    ? null
                    : Object.fromEntries(
                        columns
                          .split(",")
                          .map((c) => c.trim())
                          .filter(Boolean)
                          .map((c) => [c, row[c] ?? null]),
                      );
                return { data: projected, error: billing.subscriptionRowError };
              },
            }),
          }),
        };
      }
      throw new Error(`unexpected table: ${table}`);
    },
    rpc: (...args: unknown[]) => rpcMock(...args),
    functions: { invoke: (...args: unknown[]) => functionsInvokeMock(...args) },
    auth: { admin: { deleteUser: (...args: unknown[]) => deleteUserMock(...args) } },
  })),
}));

import { DELETE } from "@/app/api/account/delete/route";
import { GET as PREVIEW } from "@/app/api/account/delete/preview/route";
import { rejectIfGuardian } from "@/lib/guardian-guard";

function makeAuthedRequest(): NextRequest {
  return new NextRequest("http://localhost/api/account/delete", {
    method: "DELETE",
    headers: { Authorization: "Bearer valid-access-token" },
  });
}

const VALID_USER = { id: "user-under-test", email: "a@example.com" };

describe("DELETE /api/account/delete - ストレージ削除失敗時のフェイルクローズ", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    getUserMock.mockReset();
    practicesDeleteMock.mockReset().mockResolvedValue({ error: null });
    competitionsDeleteMock.mockReset().mockResolvedValue({ error: null });
    functionsInvokeMock.mockReset();
    deleteUserMock.mockReset().mockResolvedValue({ error: null });
    rpcMock.mockReset();
    getUserMock.mockResolvedValue({ data: { user: VALID_USER }, error: null });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("ストレージ削除が3回とも失敗したら deleteUser を一切呼ばず500を返す", async () => {
    functionsInvokeMock.mockResolvedValue({
      data: null,
      error: { message: "edge function down" },
    });

    const promise = DELETE(makeAuthedRequest());
    await vi.runAllTimersAsync();
    const response = await promise;

    expect(response.status).toBe(500);
    expect(functionsInvokeMock).toHaveBeenCalledTimes(3);
    expect(deleteUserMock).not.toHaveBeenCalled();
  });

  it("3回目のリトライで成功したら deleteUser が呼ばれ200が返る", async () => {
    functionsInvokeMock
      .mockResolvedValueOnce({ data: null, error: { message: "cold start" } })
      .mockResolvedValueOnce({ data: null, error: { message: "cold start" } })
      .mockResolvedValueOnce({ data: { success: true }, error: null });

    const promise = DELETE(makeAuthedRequest());
    await vi.runAllTimersAsync();
    const response = await promise;
    const body = (await response.json()) as { success: boolean };

    expect(functionsInvokeMock).toHaveBeenCalledTimes(3);
    expect(deleteUserMock).toHaveBeenCalledTimes(1);
    expect(deleteUserMock).toHaveBeenCalledWith(VALID_USER.id);
    expect(response.status).toBe(200);
    expect(body.success).toBe(true);
  });

  it("data.success が false (HTTPエラーは無いがアプリレベルで失敗) の場合もdeleteUserを呼ばない", async () => {
    functionsInvokeMock.mockResolvedValue({
      data: { success: false, errors: ["R2 delete failed"] },
      error: null,
    });

    const promise = DELETE(makeAuthedRequest());
    await vi.runAllTimersAsync();
    const response = await promise;

    expect(functionsInvokeMock).toHaveBeenCalledTimes(3);
    expect(deleteUserMock).not.toHaveBeenCalled();
    expect(response.status).toBe(500);
  });

  it("Authorizationヘッダーが無い場合、ストレージ削除にもdeleteUserにも到達しない", async () => {
    const request = new NextRequest("http://localhost/api/account/delete", { method: "DELETE" });

    const response = await DELETE(request);

    expect(response.status).toBe(401);
    expect(functionsInvokeMock).not.toHaveBeenCalled();
    expect(deleteUserMock).not.toHaveBeenCalled();
    expect(competitionsDeleteMock).not.toHaveBeenCalled();
  });

  it("アクセストークンが無効(getUserがエラー)な場合、401を返し何も削除しない", async () => {
    getUserMock.mockResolvedValue({ data: { user: null }, error: { message: "invalid token" } });

    const response = await DELETE(makeAuthedRequest());

    expect(response.status).toBe(401);
    expect(functionsInvokeMock).not.toHaveBeenCalled();
    expect(deleteUserMock).not.toHaveBeenCalled();
  });

  it("ストレージ削除は成功したがauth.admin.deleteUser自体がエラーを返す場合は500", async () => {
    functionsInvokeMock.mockResolvedValue({ data: { success: true }, error: null });
    deleteUserMock.mockResolvedValue({ error: { message: "deleteUser failed" } });

    const promise = DELETE(makeAuthedRequest());
    await vi.runAllTimersAsync();
    const response = await promise;

    expect(deleteUserMock).toHaveBeenCalledTimes(1);
    expect(response.status).toBe(500);
  });

  // QA (Sprint Contract: 大会削除 records カスケード追加スプリント):
  // 退会フローは delete_competition_with_records RPC を経由しないことの固定。
  // 個人大会の削除は adminClient.from("competitions").delete() の直接削除のままであり、
  // records は SET NULL のまま残る (退会時の records 削除仕様変更はスコープ外)。
  // このルートが将来 RPC 経由に「まとめられて」しまうと、退会時の records 削除挙動が
  // 意図せず変わる (records 削除の権限チェックが auth.uid() 前提になり、
  // adminClient=service_role の呼び出しパターンと噛み合わなくなる可能性がある) ため、
  // 現状維持であることを明示的に固定する。
  it("[V-RETIRE-01] 正常な退会フロー完了後も delete_competition_with_records RPC は一切呼ばれない", async () => {
    functionsInvokeMock.mockResolvedValue({ data: { success: true }, error: null });

    const promise = DELETE(makeAuthedRequest());
    await vi.runAllTimersAsync();
    const response = await promise;

    expect(response.status).toBe(200);
    // 練習はルートでは消さない。users の削除トリガが、他のメンバーのログが付いた練習を残して消す
    // (ここで消すと、チーム削除で個人練習になった元チーム練習のメンバーのログが CASCADE で消える)
    expect(practicesDeleteMock).not.toHaveBeenCalled();
    expect(competitionsDeleteMock).toHaveBeenCalledTimes(1);
    expect(rpcMock).not.toHaveBeenCalled();
  });

  it("[V-RETIRE-01] ストレージ削除失敗でフェイルクローズするケースでも RPC は呼ばれない", async () => {
    functionsInvokeMock.mockResolvedValue({
      data: null,
      error: { message: "edge function down" },
    });

    const promise = DELETE(makeAuthedRequest());
    await vi.runAllTimersAsync();
    await promise;

    expect(rpcMock).not.toHaveBeenCalled();
  });
});

// QA追記 (PM依頼): isUserAlreadyDeletedError による deleteUser 冪等性の固定。
//
// 背景: ローカル GoTrue (supabase auth.admin.deleteUser) に対し実際に同一ユーザーを
// 2回削除する実測を行ったところ、2回目は必ず
//   { __isAuthError: true, name: "AuthApiError", status: 404, code: "user_not_found" }
// という形の AuthApiError インスタンスを返すことを確認した(文字列一致ではなく
// status/code の実物の形)。以下のモックはこの実測結果に基づく。
//
// 「広すぎる判定になっていないか」を証明するため、status のみ一致・code のみ一致・
// どちらも一致しない汎用エラーのケースでは従来通り500になることも併せて固定する。
describe("DELETE /api/account/delete - deleteUser 冪等性 (already-deleted は成功扱い)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    getUserMock.mockReset();
    practicesDeleteMock.mockReset().mockResolvedValue({ error: null });
    competitionsDeleteMock.mockReset().mockResolvedValue({ error: null });
    functionsInvokeMock.mockReset().mockResolvedValue({ data: { success: true }, error: null });
    deleteUserMock.mockReset();
    rpcMock.mockReset();
    getUserMock.mockResolvedValue({ data: { user: VALID_USER }, error: null });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("実測したGoTrueの形 (status:404, code:user_not_found) では200になり退会成功扱いになる", async () => {
    deleteUserMock.mockResolvedValue({
      error: {
        __isAuthError: true,
        name: "AuthApiError",
        status: 404,
        code: "user_not_found",
        message: "User not found",
      },
    });

    const promise = DELETE(makeAuthedRequest());
    await vi.runAllTimersAsync();
    const response = await promise;
    const body = (await response.json()) as { success: boolean };

    expect(response.status).toBe(200);
    expect(body.success).toBe(true);
  });

  it("status:500 (無関係なエラー) では従来通り500になる", async () => {
    deleteUserMock.mockResolvedValue({
      error: { status: 500, code: "unexpected_failure", message: "boom" },
    });

    const response = await DELETE(makeAuthedRequest());

    expect(response.status).toBe(500);
  });

  it("status:404だがcodeがuser_not_found以外なら500になる (codeも見ていることの証明)", async () => {
    deleteUserMock.mockResolvedValue({
      error: { status: 404, code: "some_other_not_found", message: "not found but different" },
    });

    const response = await DELETE(makeAuthedRequest());

    expect(response.status).toBe(500);
  });

  it("code:user_not_foundだがstatusが404以外なら500になる (statusも見ていることの証明)", async () => {
    deleteUserMock.mockResolvedValue({
      error: { status: 400, code: "user_not_found", message: "malformed" },
    });

    const response = await DELETE(makeAuthedRequest());

    expect(response.status).toBe(500);
  });

  it("status/codeを持たない汎用エラーでは500になる (すべてのエラーを成功扱いにしていないことの証明)", async () => {
    deleteUserMock.mockResolvedValue({ error: { message: "generic network error" } });

    const response = await DELETE(makeAuthedRequest());

    expect(response.status).toBe(500);
  });

  it("エラーがnull以外のプリミティブ(文字列)であっても成功扱いにせず500になる", async () => {
    // isUserAlreadyDeletedError の typeof チェック分岐 (object以外は false) を固定する。
    deleteUserMock.mockResolvedValue({ error: "some string error" as unknown as Error });

    const response = await DELETE(makeAuthedRequest());

    expect(response.status).toBe(500);
  });
});

describe("DELETE /api/account/delete - 保護者アカウント", () => {
  beforeEach(() => {
    getUserMock.mockReset();
    functionsInvokeMock.mockReset();
    deleteUserMock.mockReset().mockResolvedValue({ error: null });
    practicesDeleteMock.mockReset().mockResolvedValue({ error: null });
    competitionsDeleteMock.mockReset().mockResolvedValue({ error: null });
    getUserMock.mockResolvedValue({ data: { user: VALID_USER }, error: null });
  });

  afterEach(() => {
    vi.mocked(rejectIfGuardian).mockResolvedValue(null);
  });

  it("保護者アカウント (閲覧専用・共有) は退会できず 403、削除処理には一切進まない", async () => {
    const { NextResponse } = await import("next/server");
    vi.mocked(rejectIfGuardian).mockResolvedValue(
      NextResponse.json({ code: "GUARDIAN_READ_ONLY" }, { status: 403 }),
    );

    const response = await DELETE(makeAuthedRequest());

    expect(response.status).toBe(403);
    expect(rejectIfGuardian).toHaveBeenCalledWith(VALID_USER.id);
    expect(functionsInvokeMock).not.toHaveBeenCalled();
    expect(practicesDeleteMock).not.toHaveBeenCalled();
    expect(competitionsDeleteMock).not.toHaveBeenCalled();
    expect(deleteUserMock).not.toHaveBeenCalled();
  });
});

// =============================================================================
// Sprint Contract v2 D8 (2026-12-14): アカウント削除で有料契約を解約する
//   DELETE: App Store・Google Play の自動更新中は 409 (APP_STORE_ / GOOGLE_PLAY_SUBSCRIPTION_ACTIVE)。
//   Stripe は即時解約。確認・解約の失敗は 502 SUBSCRIPTION_CANCEL_FAILED で何も消さない。
//   契約の確認と解約は大会・ストレージの削除より前
//   GET /preview: { canDelete, cancelsOnDelete, appStoreAutoRenewing, appStoreManagementUrl,
//                   googlePlayAutoRenewing, googlePlayManagementUrl }
//   RevenueCat は API v2 で購読を読むだけ (v2 の解約は Web Billing 専用で、ストアの契約は解約できない)
// =============================================================================
describe("アカウント削除と有料契約 (v2 D8)", () => {
  const RC_SUBSCRIPTIONS_URL = `https://api.revenuecat.com/v2/projects/proje74dccf1/customers/${VALID_USER.id}/subscriptions?limit=100`;
  const rcGet = `GET ${RC_SUBSCRIPTIONS_URL}`;
  // v2 の Subscription (https://www.revenuecat.com/docs/api-v2/subscription-data-model) の使う項目
  const revenueCatSub = (store: string, extra: Record<string, unknown> = {}) => ({
    object: "subscription",
    id: `sub_${store}`,
    store,
    status: "active",
    auto_renewal_status: "will_renew",
    gives_access: true,
    environment: "sandbox",
    ...extra,
  });
  const listPage = (items: unknown[], nextPage?: string) =>
    new Response(
      JSON.stringify({ object: "list", items, ...(nextPage ? { next_page: nextPage } : {}), url: "/v2/..." }),
      { status: 200 },
    );
  const revenueCatAnswers = (subscriptions: Record<string, unknown>) => {
    billing.fetch.mockImplementation(async () => listPage(Object.values(subscriptions)));
  };
  const rcCalls = () => billing.fetch.mock.calls.map(([url, init]) => `${(init as { method?: string })?.method ?? "GET"} ${String(url)}`);

  async function runDelete() {
    const promise = DELETE(makeAuthedRequest());
    await vi.runAllTimersAsync();
    return promise;
  }
  async function runPreview() {
    const response = await PREVIEW(
      new NextRequest("http://localhost/api/account/delete/preview", {
        headers: { Authorization: "Bearer valid-access-token" },
      }),
    );
    return { status: response.status, body: (await response.json()) as Record<string, unknown> };
  }
  const nothingDeleted = () => {
    expect(competitionsDeleteMock).not.toHaveBeenCalled();
    expect(functionsInvokeMock).not.toHaveBeenCalled();
    expect(deleteUserMock).not.toHaveBeenCalled();
  };

  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubGlobal("fetch", billing.fetch);
    vi.stubEnv("REVENUECAT_SECRET_API_KEY", "sk_test_revenuecat");
    vi.mocked(rejectIfGuardian).mockResolvedValue(null);
    getUserMock.mockReset().mockResolvedValue({ data: { user: VALID_USER }, error: null });
    competitionsDeleteMock.mockReset().mockResolvedValue({ error: null });
    functionsInvokeMock.mockReset().mockResolvedValue({ data: { success: true }, error: null });
    deleteUserMock.mockReset().mockResolvedValue({ error: null });
    billing.subscriptionRow = null;
    billing.subscriptionRowError = null;
    billing.selectedColumns = [];
    billing.stripeList.mockReset().mockResolvedValue({ data: [] });
    billing.stripeCancel.mockReset().mockResolvedValue({ id: "sub_1", status: "canceled" });
    billing.stripeSearch.mockReset().mockResolvedValue({ data: [] });
    billing.fetch.mockReset();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("有料契約が無い人 (行が無い) は今までどおり削除でき、Stripe も RevenueCat も呼ばない", async () => {
    const response = await runDelete();
    expect(response.status).toBe(200);
    expect(deleteUserMock).toHaveBeenCalledTimes(1);
    expect(billing.stripeList).not.toHaveBeenCalled();
    expect(billing.fetch).not.toHaveBeenCalled();
  });

  it("Stripe の有効な契約は、大会・ストレージの削除より前に即時解約してから削除する (終わった契約は解約しない)", async () => {
    billing.subscriptionRow = { provider: "stripe", provider_environment: null, stripe_customer_id: "cus_x" };
    billing.stripeList.mockResolvedValue({
      data: [
        { id: "sub_1", status: "active" },
        { id: "sub_old", status: "canceled" },
        { id: "sub_exp", status: "incomplete_expired" },
        { id: "sub_due", status: "past_due" },
      ],
    });
    const order: string[] = [];
    billing.stripeCancel.mockImplementation(async (id: string) => {
      order.push(`cancel:${id}`);
      return { id, status: "canceled" };
    });
    competitionsDeleteMock.mockImplementation(async () => {
      order.push("competitions");
      return { error: null };
    });

    const response = await runDelete();

    expect(response.status).toBe(200);
    expect(billing.stripeList).toHaveBeenCalledWith(expect.objectContaining({ customer: "cus_x", status: "all" }));
    expect(billing.stripeCancel.mock.calls.map((c) => c[0]).sort()).toEqual(["sub_1", "sub_due"]);
    expect(order.indexOf("competitions")).toBeGreaterThan(order.indexOf("cancel:sub_1"));
    expect(deleteUserMock).toHaveBeenCalledTimes(1);
  });

  it("行に stripe_customer_id が無くても、Stripe 側を顧客の metadata で探して解約する", async () => {
    // Stripe の Search の query に埋め込むので、実装は UUID 形式の利用者だけ検索する
    getUserMock.mockResolvedValue({
      data: { user: { id: "6f1c2b3a-1111-4222-8333-944455556666", email: "b@example.com" } },
      error: null,
    });
    billing.subscriptionRow = { provider: "stripe", provider_environment: null, stripe_customer_id: null };
    billing.stripeSearch.mockResolvedValue({ data: [{ id: "cus_found" }] });
    billing.stripeList.mockResolvedValue({ data: [{ id: "sub_9", status: "active" }] });

    const response = await runDelete();

    expect(response.status).toBe(200);
    expect(billing.stripeList).toHaveBeenCalledWith(expect.objectContaining({ customer: "cus_found" }));
    expect(billing.stripeCancel).toHaveBeenCalledWith("sub_9");
  });

  it("Stripe の解約に失敗したら 502 SUBSCRIPTION_CANCEL_FAILED で中断し、何も消さない", async () => {
    billing.subscriptionRow = { provider: "stripe", provider_environment: null, stripe_customer_id: "cus_x" };
    billing.stripeList.mockResolvedValue({ data: [{ id: "sub_1", status: "active" }] });
    billing.stripeCancel.mockRejectedValue(new Error("stripe down"));

    const response = await runDelete();
    const body = (await response.json()) as { code?: string };

    expect(response.status).toBe(502);
    expect(body.code).toBe("SUBSCRIPTION_CANCEL_FAILED");
    nothingDeleted();
  });

  it.each([
    ["ストレージの削除", () => functionsInvokeMock.mockResolvedValue({ data: { success: false }, error: null })],
    ["利用者の削除", () => deleteUserMock.mockResolvedValue({ error: { status: 500, message: "boom" } })],
    ["想定外の例外 (利用者の削除が throw)", () => deleteUserMock.mockRejectedValue(new Error("boom"))],
  ])("Stripe を解約したあとに%sが失敗したら、解約済みと分かる code (DELETE_FAILED_AFTER_SUBSCRIPTION_CANCEL) を返す", async (_label, fail) => {
    billing.subscriptionRow = { provider: "stripe", provider_environment: null, stripe_customer_id: "cus_x" };
    billing.stripeList.mockResolvedValue({ data: [{ id: "sub_1", status: "active" }] });
    fail();

    const response = await runDelete();
    const body = (await response.json()) as { code?: string };

    expect(billing.stripeCancel).toHaveBeenCalledWith("sub_1");
    expect(response.status).toBe(500);
    expect(body.code).toBe("DELETE_FAILED_AFTER_SUBSCRIPTION_CANCEL");
  });

  it("解約する契約が無い人の削除の失敗には、解約済みの code を付けない", async () => {
    deleteUserMock.mockResolvedValue({ error: { status: 500, message: "boom" } });

    const response = await runDelete();
    const body = (await response.json()) as { code?: string };

    expect(response.status).toBe(500);
    expect(body.code).toBeUndefined();
  });

  it("Stripe の一覧の取得に失敗したときも中断し、何も消さない (解約の状況が分からないまま消さない)", async () => {
    billing.subscriptionRow = { provider: "stripe", provider_environment: null, stripe_customer_id: "cus_x" };
    billing.stripeList.mockRejectedValue(new Error("stripe down"));

    const response = await runDelete();
    expect(response.status).toBe(502);
    nothingDeleted();
  });

  it("Google Play の自動更新中の購読があれば 409 GOOGLE_PLAY_SUBSCRIPTION_ACTIVE で削除しない (GET だけで、解約は呼ばない)", async () => {
    billing.subscriptionRow = { provider: "revenuecat", provider_environment: "production", stripe_customer_id: null };
    revenueCatAnswers({ premium_monthly: revenueCatSub("play_store") });

    const response = await runDelete();
    const body = (await response.json()) as { code?: string };

    expect(response.status).toBe(409);
    expect(body.code).toBe("GOOGLE_PLAY_SUBSCRIPTION_ACTIVE");
    expect(rcCalls()).toEqual([rcGet]);
    nothingDeleted();
  });

  it("Google Play の自動更新が止まっている (will_not_renew) なら、期限内でも削除できる", async () => {
    billing.subscriptionRow = { provider: "revenuecat", provider_environment: "production", stripe_customer_id: null };
    revenueCatAnswers({
      premium_monthly: revenueCatSub("play_store", { auto_renewal_status: "will_not_renew" }),
    });

    const response = await runDelete();
    expect(response.status).toBe(200);
    expect(deleteUserMock).toHaveBeenCalledTimes(1);
  });

  it("Google Play の自動更新中で Stripe の契約もあるときは、Stripe も解約せずに 409 (片方だけ解約されて残るのを防ぐ)", async () => {
    billing.subscriptionRow = { provider: "stripe", provider_environment: "production", stripe_customer_id: "cus_x" };
    billing.stripeList.mockResolvedValue({ data: [{ id: "sub_1", status: "active" }] });
    revenueCatAnswers({ gp: revenueCatSub("play_store") });

    const response = await runDelete();
    expect(response.status).toBe(409);
    expect(billing.stripeCancel).not.toHaveBeenCalled();
    nothingDeleted();
  });

  it.each(["trialing", "in_grace_period", "in_billing_retry", "paused", "unknown", "incomplete", "まだ無い将来の値"])(
    "status が %s で will_renew の App Store の購読は、自動更新中とみなして 409 (expired 以外は削除を許す側に倒さない)",
    async (status) => {
      billing.subscriptionRow = { provider: "revenuecat", provider_environment: "production", stripe_customer_id: null };
      revenueCatAnswers({ ios: revenueCatSub("app_store", { status }) });

      const response = await runDelete();
      expect(response.status).toBe(409);
      nothingDeleted();
    },
  );

  it.each([
    ["will_pause (一時停止のあと再開で請求される)", "will_pause"],
    ["will_change_product", "will_change_product"],
    ["requires_price_increase_consent", "requires_price_increase_consent"],
    ["has_already_renewed", "has_already_renewed"],
  ])("自動更新の状態が %s の Google Play の購読は、自動更新中とみなして 409", async (_label, autoRenewalStatus) => {
    billing.subscriptionRow = { provider: "revenuecat", provider_environment: "production", stripe_customer_id: null };
    revenueCatAnswers({ gp: revenueCatSub("play_store", { auto_renewal_status: autoRenewalStatus }) });

    const response = await runDelete();
    expect(response.status).toBe(409);
    nothingDeleted();
  });

  it("App Store の自動更新中の購読があれば 409 APP_STORE_SUBSCRIPTION_ACTIVE で削除しない (解約も呼ばない)", async () => {
    billing.subscriptionRow = { provider: "revenuecat", provider_environment: "production", stripe_customer_id: null };
    revenueCatAnswers({ premium_monthly: revenueCatSub("app_store") });

    const response = await runDelete();
    const body = (await response.json()) as { code?: string };

    expect(response.status).toBe(409);
    expect(body.code).toBe("APP_STORE_SUBSCRIPTION_ACTIVE");
    expect(rcCalls()).toEqual([rcGet]);
    nothingDeleted();
  });

  it("App Store の購読が解約済み (will_not_renew) なら削除できる", async () => {
    billing.subscriptionRow = { provider: "revenuecat", provider_environment: "production", stripe_customer_id: null };
    revenueCatAnswers({
      premium_monthly: revenueCatSub("app_store", { auto_renewal_status: "will_not_renew" }),
    });

    const response = await runDelete();
    expect(response.status).toBe(200);
    expect(deleteUserMock).toHaveBeenCalledTimes(1);
  });

  it("期限切れ (expired) の App Store・Google Play の購読は自動更新中とみなさない (will_renew のまま残っていても)", async () => {
    billing.subscriptionRow = { provider: "revenuecat", provider_environment: "production", stripe_customer_id: null };
    revenueCatAnswers({
      ios: revenueCatSub("app_store", { status: "expired", gives_access: false }),
      gp: revenueCatSub("play_store", { status: "expired", gives_access: false }),
    });

    const response = await runDelete();
    expect(response.status).toBe(200);
  });

  it("Stripe・Web Billing など、ストア以外の購読は RevenueCat 側では止めない (Stripe は Stripe 側で解約する)", async () => {
    billing.subscriptionRow = { provider: "revenuecat", provider_environment: "production", stripe_customer_id: null };
    revenueCatAnswers({ web: revenueCatSub("stripe"), rc: revenueCatSub("rc_billing"), promo: revenueCatSub("promotional") });

    const response = await runDelete();
    expect(response.status).toBe(200);
  });

  it("RevenueCat に顧客がいない (404) なら、購読なしとして削除できる", async () => {
    billing.subscriptionRow = { provider: "revenuecat", provider_environment: "production", stripe_customer_id: null };
    billing.fetch.mockResolvedValue(new Response(JSON.stringify({ type: "resource_missing" }), { status: 404 }));

    const response = await runDelete();
    expect(response.status).toBe(200);
    expect(deleteUserMock).toHaveBeenCalledTimes(1);
  });

  it("v2 の Secret key を Bearer で送り、GET 以外は送らない", async () => {
    billing.subscriptionRow = { provider: "revenuecat", provider_environment: "production", stripe_customer_id: null };
    revenueCatAnswers({});

    await runDelete();
    expect(billing.fetch).toHaveBeenCalledTimes(1);
    const [, init] = billing.fetch.mock.calls[0] as [string, { method?: string; headers?: Record<string, string> }];
    expect(init.method).toBe("GET");
    expect(init.headers?.Authorization).toBe("Bearer sk_test_revenuecat");
  });

  it("購読一覧の next_page をたどり、2ページ目の App Store の自動更新も見つける", async () => {
    billing.subscriptionRow = { provider: "revenuecat", provider_environment: "production", stripe_customer_id: null };
    const nextPage = `/v2/projects/proje74dccf1/customers/${VALID_USER.id}/subscriptions?limit=100&starting_after=sub_1`;
    billing.fetch
      .mockResolvedValueOnce(listPage([revenueCatSub("play_store", { auto_renewal_status: "will_not_renew" })], nextPage))
      .mockResolvedValueOnce(listPage([revenueCatSub("app_store")]));

    const response = await runDelete();
    expect(response.status).toBe(409);
    expect(rcCalls()).toEqual([rcGet, `GET https://api.revenuecat.com${nextPage}`]);
    nothingDeleted();
  });

  it("next_page が別のホストを指していたら、たどらず (キーを外に送らない)、読み切れないので 502 で何も消さない", async () => {
    billing.subscriptionRow = { provider: "revenuecat", provider_environment: "production", stripe_customer_id: null };
    billing.fetch.mockResolvedValueOnce(listPage([], "https://evil.example.com/v2/steal"));

    const response = await runDelete();
    expect(response.status).toBe(502);
    expect(rcCalls()).toEqual([rcGet]);
    nothingDeleted();
  });

  it("2 ページ目が 404 なら、途中までの一覧で判定せず 502 で何も消さない (1 ページ目の 404 だけが「顧客なし」)", async () => {
    billing.subscriptionRow = { provider: "revenuecat", provider_environment: "production", stripe_customer_id: null };
    billing.fetch
      .mockResolvedValueOnce(listPage([], "/v2/projects/proje74dccf1/customers/x/subscriptions?starting_after=y"))
      .mockResolvedValueOnce(new Response(JSON.stringify({ type: "resource_missing" }), { status: 404 }));

    const response = await runDelete();
    expect(response.status).toBe(502);
    expect(billing.fetch).toHaveBeenCalledTimes(2);
    nothingDeleted();
  });

  it("200 でも items が無い応答は、購読なしとみなさず 502 で何も消さない", async () => {
    billing.subscriptionRow = { provider: "revenuecat", provider_environment: "production", stripe_customer_id: null };
    billing.fetch.mockResolvedValueOnce(new Response(JSON.stringify({ object: "list" }), { status: 200 }));

    const response = await runDelete();
    expect(response.status).toBe(502);
    nothingDeleted();
  });

  it("next_page が上限 (10 ページ) を超えて続くときは、取りこぼしたまま削除せず 502", async () => {
    billing.subscriptionRow = { provider: "revenuecat", provider_environment: "production", stripe_customer_id: null };
    billing.fetch.mockImplementation(async () => listPage([], "/v2/projects/proje74dccf1/customers/x/subscriptions?starting_after=y"));

    const response = await runDelete();
    expect(response.status).toBe(502);
    expect(billing.fetch).toHaveBeenCalledTimes(10);
    nothingDeleted();
  });

  it("RevenueCat の問い合わせに失敗したら 502 で中断する", async () => {
    billing.subscriptionRow = { provider: "revenuecat", provider_environment: "production", stripe_customer_id: null };
    billing.fetch.mockResolvedValue(new Response("err", { status: 500 }));

    const response = await runDelete();
    expect(response.status).toBe(502);
    nothingDeleted();
  });

  it("RevenueCat の秘密鍵が無いときは、有効かもしれない購読がある人の削除を中断する (黙って解約を飛ばさない)", async () => {
    vi.stubEnv("REVENUECAT_SECRET_API_KEY", "");
    billing.subscriptionRow = { provider: "revenuecat", provider_environment: "production", stripe_customer_id: null };

    const response = await runDelete();
    expect(response.status).toBe(502);
    nothingDeleted();
  });

  // ---------------------------------------------------------------------------
  // Reviewer 指摘 [Low] (2026-12-15): 行の status・provider だけで判断しない
  //   user_subscriptions は 3 アプリで 1 ユーザー 1 行。別アプリの契約の期限切れで status が expired に
  //   上書きされたり、後から Stripe で契約して provider が stripe に変わったりしても、
  //   App Store の自動更新が残っていることがある。
  //   RevenueCat に問い合わせる条件: 行があり、provider_environment が NULL でない、
  //   または provider が revenuecat (旧綴り revenucat)。status は読まない。
  // ---------------------------------------------------------------------------
  describe("RevenueCat に問い合わせるかどうか (行の status・provider に頼らない)", () => {
    it("user_subscriptions から status を読まない (provider・provider_environment・stripe_customer_id だけ)", async () => {
      billing.subscriptionRow = { provider: null, provider_environment: null, stripe_customer_id: null, status: "active" };
      await runDelete();
      expect(billing.selectedColumns.length).toBeGreaterThan(0);
      for (const columns of billing.selectedColumns) {
        const list = columns.split(",").map((c) => c.trim());
        expect(list).not.toContain("status");
        expect(list).not.toContain("*");
        expect(list).toEqual(expect.arrayContaining(["provider", "provider_environment", "stripe_customer_id"]));
      }
    });

    it("行が expired (別アプリの期限切れで上書き) でも、App Store の自動更新があれば DELETE は 409", async () => {
      billing.subscriptionRow = {
        provider: "revenuecat",
        provider_environment: "production",
        stripe_customer_id: null,
        status: "expired",
      };
      revenueCatAnswers({ ios: revenueCatSub("app_store") });

      const response = await runDelete();
      const body = (await response.json()) as { code?: string };
      expect(response.status).toBe(409);
      expect(body.code).toBe("APP_STORE_SUBSCRIPTION_ACTIVE");
      expect(rcCalls()).toContain(rcGet);
      nothingDeleted();
    });

    it("行が expired でも、App Store の自動更新があれば preview は canDelete = false", async () => {
      billing.subscriptionRow = {
        provider: "revenuecat",
        provider_environment: "production",
        stripe_customer_id: null,
        status: "expired",
      };
      revenueCatAnswers({ ios: revenueCatSub("app_store") });

      const { status, body } = await runPreview();
      expect(status).toBe(200);
      expect(body).toEqual(expect.objectContaining({ canDelete: false, appStoreAutoRenewing: true }));
    });

    it("後から Stripe で契約して provider = stripe になっても、App Store の自動更新があれば DELETE は 409 で、Stripe も解約しない", async () => {
      billing.subscriptionRow = {
        provider: "stripe",
        provider_environment: "production",
        stripe_customer_id: "cus_x",
        status: "active",
      };
      billing.stripeList.mockResolvedValue({ data: [{ id: "sub_1", status: "active" }] });
      revenueCatAnswers({ ios: revenueCatSub("app_store") });

      const response = await runDelete();
      const body = (await response.json()) as { code?: string };
      expect(response.status).toBe(409);
      expect(body.code).toBe("APP_STORE_SUBSCRIPTION_ACTIVE");
      expect(rcCalls()).toContain(rcGet);
      // 削除を断るときは、何も解約しない (Stripe の契約だけ解約されて残る、を防ぐ)
      expect(billing.stripeCancel).not.toHaveBeenCalled();
      nothingDeleted();
    });

    it("provider = stripe の行でも、preview は Stripe の契約と App Store の両方を見る (canDelete = false・cancelsOnDelete に stripe)", async () => {
      billing.subscriptionRow = {
        provider: "stripe",
        provider_environment: "production",
        stripe_customer_id: "cus_x",
        status: "active",
      };
      billing.stripeList.mockResolvedValue({ data: [{ id: "sub_1", status: "active" }] });
      revenueCatAnswers({ ios: revenueCatSub("app_store") });

      const { body } = await runPreview();
      expect(body).toEqual(
        expect.objectContaining({ canDelete: false, appStoreAutoRenewing: true, cancelsOnDelete: ["stripe"] }),
      );
      expect(billing.stripeList).toHaveBeenCalledWith(expect.objectContaining({ customer: "cus_x" }));
    });

    it.each([
      ["provider が null でも provider_environment = sandbox", { provider: null, provider_environment: "sandbox", stripe_customer_id: null }],
      ["provider_environment が null でも provider = revenuecat", { provider: "revenuecat", provider_environment: null, stripe_customer_id: null }],
      ["旧綴り provider = revenucat", { provider: "revenucat", provider_environment: null, stripe_customer_id: null }],
    ])("問い合わせる: %s → App Store の自動更新で 409", async (_label, row) => {
      billing.subscriptionRow = row;
      revenueCatAnswers({ ios: revenueCatSub("app_store") });

      const response = await runDelete();
      expect(response.status).toBe(409);
      expect(rcCalls()).toContain(rcGet);
      nothingDeleted();
    });

    it.each([
      ["行が無い", null],
      ["provider・provider_environment がどちらも null", { provider: null, provider_environment: null, stripe_customer_id: null }],
      ["Stripe だけの人 (provider = stripe・provider_environment = null)", { provider: "stripe", provider_environment: null, stripe_customer_id: "cus_x" }],
      ["status が active でも RevenueCat の跡が無い", { provider: null, provider_environment: null, stripe_customer_id: null, status: "active" }],
    ])("問い合わせない (課金の跡が無い人で外部 API を待たせない): %s", async (_label, row) => {
      billing.subscriptionRow = row;
      // 誤って問い合わせたら App Store の自動更新が見つかって 409 になるようにしておく
      revenueCatAnswers({ ios: revenueCatSub("app_store") });

      const response = await runDelete();
      expect(response.status).toBe(200);
      expect(billing.fetch).not.toHaveBeenCalled();
      expect(deleteUserMock).toHaveBeenCalledTimes(1);
    });
  });

  it("user_subscriptions の読み取りに失敗したら 502 で中断する", async () => {
    billing.subscriptionRowError = { message: "db down" };

    const response = await runDelete();
    expect(response.status).toBe(502);
    nothingDeleted();
  });

  describe("GET /api/account/delete/preview", () => {
    it("有料契約が無ければ canDelete = true、解約するものは無い", async () => {
      const { status, body } = await runPreview();
      expect(status).toBe(200);
      expect(body).toEqual({
        canDelete: true,
        cancelsOnDelete: [],
        appStoreAutoRenewing: false,
        appStoreManagementUrl: "https://apps.apple.com/account/subscriptions",
        googlePlayAutoRenewing: false,
        googlePlayManagementUrl: "https://play.google.com/store/account/subscriptions",
      });
    });

    it("Stripe は cancelsOnDelete に入り、削除はできる (preview では何も解約しない)", async () => {
      billing.subscriptionRow = { provider: "stripe", provider_environment: null, stripe_customer_id: "cus_x" };
      billing.stripeList.mockResolvedValue({ data: [{ id: "sub_1", status: "active" }] });

      const { body } = await runPreview();
      expect(body).toEqual(expect.objectContaining({ canDelete: true, cancelsOnDelete: ["stripe"] }));
      expect(billing.stripeCancel).not.toHaveBeenCalled();
    });

    it("Google Play の自動更新中は canDelete = false、googlePlayAutoRenewing = true (Stripe は cancelsOnDelete に残る)", async () => {
      billing.subscriptionRow = { provider: "revenuecat", provider_environment: "production", stripe_customer_id: "cus_x" };
      billing.stripeList.mockResolvedValue({ data: [{ id: "sub_1", status: "active" }] });
      revenueCatAnswers({ gp: revenueCatSub("play_store") });

      const { body } = await runPreview();
      expect(body).toEqual(
        expect.objectContaining({
          canDelete: false,
          cancelsOnDelete: ["stripe"],
          appStoreAutoRenewing: false,
          googlePlayAutoRenewing: true,
        }),
      );
      expect(rcCalls()).toEqual([rcGet]);
    });

    it("App Store の自動更新中は canDelete = false、appStoreAutoRenewing = true", async () => {
      billing.subscriptionRow = { provider: "revenuecat", provider_environment: "production", stripe_customer_id: null };
      revenueCatAnswers({ ios: revenueCatSub("app_store") });

      const { body } = await runPreview();
      expect(body).toEqual(
        expect.objectContaining({ canDelete: false, appStoreAutoRenewing: true, googlePlayAutoRenewing: false }),
      );
    });

    it("契約の確認に失敗したら 502 SUBSCRIPTION_CANCEL_FAILED", async () => {
      billing.subscriptionRow = { provider: "revenuecat", provider_environment: "production", stripe_customer_id: null };
      billing.fetch.mockResolvedValue(new Response("err", { status: 500 }));

      const { status, body } = await runPreview();
      expect(status).toBe(502);
      expect(body.code).toBe("SUBSCRIPTION_CANCEL_FAILED");
    });

    it("未認証なら 401 で、外部 API を呼ばない", async () => {
      const response = await PREVIEW(new NextRequest("http://localhost/api/account/delete/preview"));
      expect(response.status).toBe(401);
      expect(billing.stripeList).not.toHaveBeenCalled();
      expect(billing.fetch).not.toHaveBeenCalled();
    });
  });
});

import { AuthorizationError } from "@cloudflare/workers-oauth-provider";
import { verifyMcpBridgeCode } from "@swim-hub/shared/utils/mcpBridgeCode";

import { classifySessionError } from "./auth/session";
import type { Env, Props } from "./env";
import { errorPage } from "./authorize";
import { createSupabase } from "./supabase";

const INVALID = "接続の手続きが無効か、期限が切れています。AI アプリに戻って、もう一度つなぎ直してください。";
const UNAVAILABLE = "SwimHub に接続できませんでした。しばらくしてから、AI アプリからもう一度つなぎ直してください。";
const GUARDIAN = "保護者アカウントでは AI 連携を使えません。";

/**
 * ライブラリの AuthorizationError (state・grant が無効) は 400、それ以外 (KV の障害など) は一時的な障害として 503 の説明つきの画面にする。
 * ログに出すのは例外の name と code だけ (URL・トークンは出さない)。
 */
function failurePage(e: unknown, headers?: Headers): Response {
  const code = e instanceof AuthorizationError ? e.code : undefined;
  console.error("/callback が失敗しました", e instanceof Error ? e.name : "unknown", code);
  return e instanceof AuthorizationError ? errorPage(400, INVALID, headers) : errorPage(503, UNAVAILABLE, headers);
}

/**
 * web で本人確認した後の戻り先 (GET /callback)。
 * 受け渡しコードを検証し、Worker 自身が anon キーで verifyOtp して MCP 専用の Supabase セッションを作る
 * (ブラウザには Supabase の refresh token が流れない)。保護者アカウントは grant を作らずに断る。
 */
export async function callback(req: Request, env: Env): Promise<Response> {
  const oauth = env.OAUTH_PROVIDER;
  const url = new URL(req.url);
  const state = url.searchParams.get("state") ?? "";
  const code = url.searchParams.get("code") ?? "";

  let upstream;
  try {
    upstream = await oauth.finishUpstream(req);
  } catch (e) {
    return failurePage(e);
  }
  const { request: original, headers } = upstream;

  const verified = await verifyMcpBridgeCode(code, { state, now: new Date() }, env.BRIDGE_SECRET);
  if (!verified.ok) {
    console.error("受け渡しコードを拒否しました", verified.reason);
    return errorPage(400, INVALID, headers);
  }

  const supabase = createSupabase(env);
  const { data, error } = await supabase.auth.verifyOtp({ token_hash: verified.tokenHash, type: "magiclink" });
  if (error || !data.session || !data.user) {
    console.error("verifyOtp に失敗しました", error?.name, error?.status);
    return error && classifySessionError(error) === "reauth"
      ? errorPage(400, INVALID, headers)
      : errorPage(503, UNAVAILABLE, headers);
  }
  const session = data.session;

  // ここから先で grant を作れなかったら (保護者・失敗・例外のどれでも)、この連携のために作ったセッションだけを消す
  let granted = false;
  try {
    const { data: isGuardian, error: guardianError } = await createSupabase(env, session.access_token).rpc(
      "is_guardian_account",
    );
    if (guardianError) return errorPage(503, UNAVAILABLE, headers);
    if (isGuardian === true) return errorPage(403, GUARDIAN, headers);

    const clientName = (await oauth.lookupClient(original.clientId))?.clientName ?? "";
    const props: Props = {
      userId: data.user.id,
      clientName,
      sb: {
        access_token: session.access_token,
        refresh_token: session.refresh_token,
        expires_at: session.expires_at ?? 0,
      },
    };
    const { redirectTo } = await oauth.completeAuthorization({
      request: original,
      userId: data.user.id,
      metadata: {},
      scope: original.scope,
      props,
    });
    granted = true;
    headers.set("Location", redirectTo);
    return new Response(null, { status: 302, headers });
  } catch (e) {
    return failurePage(e, headers);
  } finally {
    if (!granted) {
      // 失敗しても拒否の画面は返す
      const { error: signOutError } = await supabase.auth.signOut({ scope: "local" });
      if (signOutError) console.error("セッションを消せませんでした", signOutError.name, signOutError.status);
    }
  }
}

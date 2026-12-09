import { AuthorizationError } from "@cloudflare/workers-oauth-provider";

import type { Env } from "./env";
import { escapeHtml, htmlPage } from "./html";

export function errorPage(status: number, message: string, headers?: Headers): Response {
  const res = new Response(htmlPage("AI 連携", `<h1>AI 連携</h1><p>${escapeHtml(message)}</p>`), { status });
  headers?.forEach((value, key) => {
    if (key.toLowerCase() === "set-cookie") res.headers.append(key, value);
  });
  res.headers.set("Content-Type", "text/html; charset=utf-8");
  res.headers.set("Cache-Control", "no-store");
  return res;
}

const INVALID_REQUEST = "接続の要求が正しくないか、期限が切れています。AI アプリに戻って、もう一度つなぎ直してください。";

/** 同意画面を出す (GET /authorize) */
async function showConsent(req: Request, env: Env): Promise<Response> {
  const oauth = env.OAUTH_PROVIDER;
  try {
    const authRequest = await oauth.parseAuthRequest(req);
    const details = await oauth.describeConsent(authRequest);
    const consent = await oauth.beginConsent(authRequest);
    const body = `<h1>AI アプリとの連携</h1>
<p>AI アプリ「<span class="host">${escapeHtml(details.clientName)}</span>」が、あなたの SwimHub につなごうとしています。</p>
<p>戻り先: <span class="host">${escapeHtml(details.redirectHost)}</span></p>
<p>許可すると、この AI アプリができること:</p>
<ul><li>読み取り: あなたの記録・練習・目標・大会を見る</li></ul>
<form method="post">
<input type="hidden" name="handle" value="${escapeHtml(consent.handle)}">
<div class="actions"><button type="submit" name="decision" value="deny">許可しない</button><button type="submit" name="decision" value="approve">許可する</button></div>
</form>`;
    const res = new Response(htmlPage("AI アプリとの連携", body), { headers: consent.headers });
    res.headers.set("Content-Type", "text/html; charset=utf-8");
    res.headers.set("Cache-Control", "no-store");
    return res;
  } catch (e) {
    console.error("同意画面を出せませんでした", e instanceof Error ? e.name : "unknown");
    return errorPage(400, INVALID_REQUEST);
  }
}

/** 同意の結果を受ける (POST /authorize)。許可したら web の本人確認へ送る */
async function receiveConsent(req: Request, env: Env): Promise<Response> {
  const oauth = env.OAUTH_PROVIDER;
  try {
    const form = await req.formData();
    const handle = String(form.get("handle") ?? "");
    if (form.get("decision") !== "approve") {
      const denied = await oauth.denyConsent(req, handle);
      denied.headers.set("Location", denied.redirectTo);
      return new Response(null, { status: 302, headers: denied.headers });
    }
    const approved = await oauth.approveConsent(req, handle);
    const { state, headers } = await oauth.beginUpstream(approved.request, { headers: approved.headers });
    const to = new URL(env.WEB_AUTHORIZE_URL);
    to.searchParams.set("state", state);
    headers.set("Location", to.toString());
    return new Response(null, { status: 302, headers });
  } catch (e) {
    if (!(e instanceof AuthorizationError)) throw e;
    return errorPage(400, INVALID_REQUEST);
  }
}

export function authorize(req: Request, env: Env): Promise<Response> {
  return req.method === "POST" ? receiveConsent(req, env) : showConsent(req, env);
}

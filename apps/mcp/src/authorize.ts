import { AuthorizationError } from "@cloudflare/workers-oauth-provider";

import type { Env } from "./env";
import { escapeHtml, htmlPage } from "./html";
import { langOf, MESSAGES, type Lang } from "./messages";

export function errorPage(status: number, message: string, lang: Lang, headers?: Headers): Response {
  const res = new Response(htmlPage(MESSAGES[lang].pageTitle, escapeHtml(message), "", lang), { status });
  headers?.forEach((value, key) => {
    if (key.toLowerCase() === "set-cookie") res.headers.append(key, value);
  });
  res.headers.set("Content-Type", "text/html; charset=utf-8");
  res.headers.set("Cache-Control", "no-store");
  return res;
}

/** 同意画面を出す (GET /authorize) */
async function showConsent(req: Request, env: Env): Promise<Response> {
  const oauth = env.OAUTH_PROVIDER;
  const lang = langOf(req);
  const m = MESSAGES[lang];
  try {
    const authRequest = await oauth.parseAuthRequest(req);
    const details = await oauth.describeConsent(authRequest);
    const consent = await oauth.beginConsent(authRequest);
    const lead = m.consentLead(escapeHtml(details.clientName));
    const body = `<div class="perm"><h2>${m.permHeading}</h2><ul>
<li><span class="check" aria-hidden="true">✓</span><span>${m.permRead}</span></li>
<li><span class="check" aria-hidden="true">✓</span><span>${m.permCreate}</span></li>
<li><span class="check" aria-hidden="true">✓</span><span>${m.permUpdate}</span></li>
<li><span class="check" aria-hidden="true">✓</span><span>${m.permDelete}</span></li>
</ul></div>
<form method="post" class="actions">
<input type="hidden" name="handle" value="${escapeHtml(consent.handle)}">
<button type="submit" name="decision" value="approve" class="primary">${m.approve}</button>
<button type="submit" name="decision" value="deny" class="ghost">${m.deny}</button>
</form>
<p class="meta">${m.consentMeta(escapeHtml(details.redirectHost))}</p>`;
    const res = new Response(htmlPage(m.consentTitle, lead, body, lang), { headers: consent.headers });
    res.headers.set("Content-Type", "text/html; charset=utf-8");
    res.headers.set("Cache-Control", "no-store");
    return res;
  } catch (e) {
    console.error("同意画面を出せませんでした", e instanceof Error ? e.name : "unknown");
    return errorPage(400, m.invalidRequest, lang);
  }
}

/** 同意の結果を受ける (POST /authorize)。許可したら web の本人確認へ送る */
async function receiveConsent(req: Request, env: Env): Promise<Response> {
  const oauth = env.OAUTH_PROVIDER;
  const lang = langOf(req);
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
    return errorPage(400, MESSAGES[lang].invalidRequest, lang);
  }
}

export function authorize(req: Request, env: Env): Promise<Response> {
  return req.method === "POST" ? receiveConsent(req, env) : showConsent(req, env);
}

// スパイクの E2E。web の同意処理 (B1) の代役 (web-sim) もここで起動する。本実装ではない。
// 使い方: node scripts/spike.mjs <step>   step = all | setup | flow | cleanup
import http from "node:http";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { createClient } from "@supabase/supabase-js";

const W = "http://localhost:8799";
const SB = "http://127.0.0.1:54321";
const env = Object.fromEntries(
  execFileSync("supabase", ["status", "-o", "env"], { encoding: "utf8" }).split("\n").filter((l) => l.includes("=")).map((l) => { const i = l.indexOf("="); return [l.slice(0, i), l.slice(i + 1).replace(/^"|"$/g, "")]; }),
);
const ANON = env.ANON_KEY, SERVICE = env.SERVICE_ROLE_KEY;
const BRIDGE = fs.readFileSync(new URL("../.dev.vars", import.meta.url), "utf8").match(/BRIDGE_SECRET=(.*)/)[1];
const PSQL = (sql) => execFileSync("psql", ["postgresql://postgres:postgres@127.0.0.1:54322/postgres", "-At", "-c", sql], { encoding: "utf8" }).trim();
const admin = createClient(SB, SERVICE, { auth: { persistSession: false, autoRefreshToken: false } });
const mk = () => createClient(SB, ANON, { auth: { persistSession: false, autoRefreshToken: false } });
const log = (...a) => console.log(...a);
const b64u = (b) => Buffer.from(b).toString("base64url");
const PW = "spike-Pass-12345";
const USERS = { a: "mcp-spike-a@example.test", b: "mcp-spike-b@example.test" };
const idsFile = new URL("../.spike-ids.json", import.meta.url);

// ---------- web-sim: web の /mcp/authorize の代役。ログイン済みユーザーは loggedInAs で固定 ----------
let loggedInAs = USERS.a;
let genLinkMs = 0;
const webSim = http.createServer(async (req, res) => {
  const u = new URL(req.url, "http://localhost:8798");
  if (u.pathname !== "/mcp/authorize") { res.writeHead(404).end(); return; }
  const state = u.searchParams.get("state");
  const t0 = performance.now();
  // B1: service_role で magiclink の token_hash だけ作る (メールは送られない)。verifyOtp は Worker がやる
  const { data, error } = await admin.auth.admin.generateLink({ type: "magiclink", email: loggedInAs });
  genLinkMs = performance.now() - t0;
  if (error) { res.writeHead(500).end(error.message); return; }
  const payload = b64u(JSON.stringify({ th: data.properties.hashed_token, email: loggedInAs, state, exp: Math.floor(Date.now() / 1000) + 300 }));
  const sig = b64u(crypto.createHmac("sha256", BRIDGE).update(payload).digest());
  res.writeHead(302, { Location: `${W}/callback?state=${encodeURIComponent(state)}&code=${payload}.${sig}` }).end();
});

// ---------- 簡易ブラウザ (cookie jar + 手動リダイレクト) ----------
function jar() {
  const c = new Map();
  return {
    async fetch(url, init = {}) {
      const r = await fetch(url, { ...init, redirect: "manual", headers: { ...(init.headers ?? {}), cookie: [...c].map(([k, v]) => `${k}=${v}`).join("; ") } });
      for (const sc of r.headers.getSetCookie()) { const [kv] = sc.split(";"); const i = kv.indexOf("="); c.set(kv.slice(0, i), kv.slice(i + 1)); }
      return r;
    },
  };
}

async function dcr() {
  const r = await fetch(`${W}/register`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ client_name: "spike-client", redirect_uris: ["http://127.0.0.1:9999/cb"], grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], token_endpoint_auth_method: "none" }) });
  return { status: r.status, body: await r.json() };
}

async function connect(email, { quiet = false } = {}) {
  loggedInAs = email;
  const client = (await dcr()).body;
  const verifier = b64u(crypto.randomBytes(32));
  const challenge = b64u(crypto.createHash("sha256").update(verifier).digest());
  const b = jar();
  const q = new URLSearchParams({ response_type: "code", client_id: client.client_id, redirect_uri: "http://127.0.0.1:9999/cb", code_challenge: challenge, code_challenge_method: "S256", scope: "mcp:read", state: "st123", resource: `${W}/mcp` });
  const t0 = performance.now();
  let r = await b.fetch(`${W}/authorize?${q}`);
  const html = await r.text();
  const handle = html.match(/name="handle" value="([^"]+)"/)?.[1];
  if (!quiet) log("  /authorize GET", r.status, "consent page has handle:", !!handle, "| text:", html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").slice(0, 120));
  r = await b.fetch(`${W}/authorize`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ handle, decision: "approve" }) });
  const toWeb = r.headers.get("location");
  if (!quiet) log("  /authorize POST", r.status, "->", toWeb.replace(/state=[^&]+/, "state=…"));
  r = await fetch(toWeb, { redirect: "manual" }); // ブラウザが web に行く (cookie は別オリジン)
  const toCb = r.headers.get("location");
  if (!quiet) log("  web-sim", r.status, "-> callback (code length", new URL(toCb).searchParams.get("code").length + ")");
  r = await b.fetch(toCb);
  const toClient = r.headers.get("location");
  if (!quiet) log("  /callback", r.status, "->", toClient?.replace(/code=[^&]+/, "code=…"));
  const code = new URL(toClient).searchParams.get("code");
  const t = await tokenReq({ grant_type: "authorization_code", code, redirect_uri: "http://127.0.0.1:9999/cb", client_id: client.client_id, code_verifier: verifier, resource: `${W}/mcp` });
  return { client, ...t.body, tokenStatus: t.status, ms: performance.now() - t0, toCb };
}
async function tokenReq(params) {
  const r = await fetch(`${W}/token`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(params) });
  return { status: r.status, body: await r.json() };
}
let rpcId = 1;
async function mcp(access, method, params = {}) {
  const r = await fetch(`${W}/mcp`, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${access}` }, body: JSON.stringify({ jsonrpc: "2.0", id: rpcId++, method, params }) });
  const txt = await r.text();
  let json; try { json = JSON.parse(txt); } catch { json = txt.slice(0, 300); }
  return { status: r.status, www: r.headers.get("www-authenticate"), json };
}
const call = (access, name, args = {}) => mcp(access, "tools/call", { name, arguments: args });
const sc = (r) => r.json?.result?.structuredContent ?? r.json?.result?.content?.[0]?.text ?? r.json;
const uid = async (email) => (await admin.auth.admin.listUsers({ perPage: 1000 })).data.users.find((u) => u.email === email)?.id;

async function setup() {
  const ids = {};
  for (const [k, email] of Object.entries(USERS)) {
    const { data, error } = await admin.auth.admin.createUser({ email, password: PW, email_confirm: true });
    if (error) throw error;
    ids[k] = data.user.id;
  }
  PSQL(`insert into records (user_id, style_id, time, pool_type) values ('${ids.a}',1,30.12,0),('${ids.a}',2,65.43,0),('${ids.b}',1,29.99,0)`);
  fs.writeFileSync(idsFile, JSON.stringify(ids));
  log("created", ids);
}

async function cleanup() {
  const ids = JSON.parse(fs.readFileSync(idsFile, "utf8"));
  for (const id of Object.values(ids)) {
    PSQL(`delete from practice_times where user_id='${id}'; delete from practice_log_time_limit_exemptions where practice_log_id in (select id from practice_logs where user_id='${id}'); delete from practice_logs where user_id='${id}'; delete from practices where user_id='${id}'; delete from records where user_id='${id}'`);
    const { error } = await admin.auth.admin.deleteUser(id);
    log("deleted", id, error?.message ?? "ok");
  }
  log("remaining mcp-spike users:", PSQL(`select count(*) from auth.users where email like 'mcp-spike-%'`));
}

async function flow() {
  const ids = JSON.parse(fs.readFileSync(idsFile, "utf8"));
  const sessCount = (id) => Number(PSQL(`select count(*) from auth.sessions where user_id='${id}'`));
  log("\n=== S2 DCR → authorize → web-sim → callback → token ===");
  log("DCR:", (await dcr()).status);
  const before = sessCount(ids.a);
  const c = await connect(USERS.a);
  log("  /token status", c.tokenStatus, "keys:", Object.keys(c).filter((k) => ["access_token", "refresh_token", "expires_in", "token_type", "scope"].includes(k)).join(","), "expires_in", c.expires_in, "| total ms", Math.round(c.ms), "| generateLink ms", Math.round(genLinkMs));
  log("  MCP access token shape:", c.access_token.replace(/[A-Za-z0-9]{6,}/g, "…"), "| contains JWT 'eyJ'?", c.access_token.includes("eyJ"));
  log("  auth.sessions for A before/after connect:", before, "→", sessCount(ids.a));

  log("\n=== S1 tools/list・list_my_records ===");
  const tl = await mcp(c.access_token, "tools/list");
  log("  tools/list", tl.status, tl.json?.result?.tools?.map((t) => `${t.name}[ro=${t.annotations?.readOnlyHint},destr=${t.annotations?.destructiveHint}]`).join(", ") ?? JSON.stringify(tl.json));
  const lr = await call(c.access_token, "list_my_records", { limit: 5 });
  log("  list_my_records", lr.status, JSON.stringify(sc(lr)));
  const unauth = await mcp("bogus", "tools/list");
  log("  bogus token →", unauth.status, unauth.www);

  log("\n=== S3 セッション情報 (JWT の非秘匿クレーム) ===");
  const info1 = sc(await call(c.access_token, "spike_session_info"));
  log("  ", JSON.stringify(info1), "| expected sub", ids.a);

  log("\n=== S4 RLS・無料上限 ===");
  const unf = sc(await call(c.access_token, "list_my_records", { limit: 50, unfiltered: true }));
  log("  unfiltered (RLS のみ) の件数:", unf.records?.length, "(A=2 件, B=1 件を DB に入れてある。他人 B の user_id が混ざるか:", "user_id は返さないので件数で判定)");
  log("  DB 上の records 総数 (mcp-spike 2人):", PSQL(`select count(*) from records where user_id in ('${ids.a}','${ids.b}')`));
  const foreign = sc(await call(c.access_token, "create_practice_log", { date: "2026-12-09", as_user_id: ids.b }));
  log("  他人 (B) の user_id で INSERT →", JSON.stringify(foreign));
  const ok18 = sc(await call(c.access_token, "create_practice_log", { date: "2026-12-09", time_count: 18 }));
  log("  18 件 (上限ちょうど) →", JSON.stringify(ok18));
  const bad19 = sc(await call(c.access_token, "create_practice_log", { date: "2026-12-09", time_count: 19 }));
  log("  19 件 (1 文の INSERT) →", JSON.stringify(bad19));
  log("  → その後の DB: practice_times of that log =", PSQL(`select count(*) from practice_times where practice_log_id='${bad19.log_id}'`), "| 親の practice/log は残る:", PSQL(`select (select count(*) from practices where id='${bad19.practice_id}')||'/'||(select count(*) from practice_logs where id='${bad19.log_id}')`));
  const one19 = sc(await call(c.access_token, "create_practice_log", { date: "2026-12-09", time_count: 19, one_by_one: true }));
  log("  19 件 (1 行ずつ INSERT) →", JSON.stringify(one19), "| DB の保存済み件数:", PSQL(`select count(*) from practice_times where practice_log_id='${one19.log_id}'`));

  log("\n=== S7 MCP トークンで PostgREST を直接 ===");
  for (const [label, tok] of [["MCP access", c.access_token], ["MCP refresh", c.refresh_token]]) {
    const r = await fetch(`${SB}/rest/v1/records?select=id&limit=1`, { headers: { apikey: ANON, authorization: `Bearer ${tok}` } });
    log(`  ${label} →`, r.status, (await r.text()).slice(0, 160));
  }
  const rr = await fetch(`${SB}/auth/v1/user`, { headers: { apikey: ANON, authorization: `Bearer ${c.access_token}` } });
  log("  MCP access → /auth/v1/user", rr.status, (await rr.text()).slice(0, 120));
  const tokenLeak = JSON.stringify({ c: { ...c, client: undefined }, lr: lr.json, info1 });
  log("  応答に Supabase の refresh token / access JWT が混入していないか: eyJ =", tokenLeak.includes("eyJ"));

  log("\n=== S3 リプレイ・改ざん ===");
  // 使用済みコードの再利用: toCb は既に使った (token_hash は 1 回限り)
  const b2 = jar();
  const c2 = await dcr();
  log("  (使用済みの callback URL を別の state で再利用 → state_mismatch / cookie 無し で拒否されるはず)");
  const rr2 = await b2.fetch(c.toCb);
  log("  replay /callback →", rr2.status, (await rr2.text()).slice(0, 120));

  log("\n=== S6 ログアウトの影響 ===");
  // 別セッション (ブラウザ相当): 同じユーザーでパスワードログイン
  const mkBrowser = async () => { const s = mk(); const { error } = await s.auth.signInWithPassword({ email: USERS.a, password: PW }); if (error) throw error; return s; };
  let br = await mkBrowser();
  log("  A の auth.sessions:", sessCount(ids.a));
  await br.auth.signOut({ scope: "local" });
  log("  browser signOut(local) → MCP:", (await call(c.access_token, "list_my_records", { limit: 1 })).status, "| sessions:", sessCount(ids.a));
  br = await mkBrowser();
  await br.auth.signOut({ scope: "others" });
  const afterOthers = await call(c.access_token, "list_my_records", { limit: 1 });
  log("  別ブラウザが signOut(others) → MCP:", afterOthers.status, afterOthers.www, "| sessions:", sessCount(ids.a));
  await br.auth.signOut({ scope: "global" });

  // 新しい MCP セッションで global を試す
  const c3 = await connect(USERS.a, { quiet: true });
  log("  再接続 → MCP", (await call(c3.access_token, "list_my_records", { limit: 1 })).status);
  const br2 = await mkBrowser();
  const { error: soErr } = await br2.auth.signOut(); // 既定 = global
  log("  browser signOut() 既定(global):", soErr?.message ?? "ok", "| sessions:", sessCount(ids.a));
  const after = await call(c3.access_token, "list_my_records", { limit: 1 });
  log("  → MCP 呼び出し (CHECK_SESSION=1):", after.status, "www:", after.www, JSON.stringify(after.json).slice(0, 160));
  const ref = await tokenReq({ grant_type: "refresh_token", refresh_token: c3.refresh_token, client_id: c3.client.client_id });
  log("  → /token refresh:", ref.status, JSON.stringify(ref.body));
  const ref2 = await tokenReq({ grant_type: "refresh_token", refresh_token: c3.refresh_token, client_id: c3.client.client_id });
  log("  → もう一度 refresh (grant は revoke 済みか):", ref2.status, JSON.stringify(ref2.body));

  log("\n  [GoTrue 単体の挙動] global signOut 後、別セッション Y の access JWT は PostgREST で通るか");
  const sx = mk(), sy = mk();
  await sx.auth.signInWithPassword({ email: USERS.a, password: PW });
  const { data: dy } = await sy.auth.signInWithPassword({ email: USERS.a, password: PW });
  await sx.auth.signOut();
  const rest = await fetch(`${SB}/rest/v1/records?select=id&limit=1`, { headers: { apikey: ANON, authorization: `Bearer ${dy.session.access_token}` } });
  const gu = await fetch(`${SB}/auth/v1/user`, { headers: { apikey: ANON, authorization: `Bearer ${dy.session.access_token}` } });
  log("   Y の access JWT: /rest/v1 →", rest.status, "| /auth/v1/user →", gu.status, (await gu.text()).slice(0, 100));
  const { error: ry } = await sy.auth.refreshSession({ refresh_token: dy.session.refresh_token });
  log("   Y の refresh →", ry?.status, ry?.code ?? ry?.message);

  // ---- S5 ----
  log("\n=== S5 期限切れ後の更新 (ACCESS_TTL_SECONDS=60 で起動している前提) ===");
  const c5 = await connect(USERS.a, { quiet: true });
  log("  expires_in =", c5.expires_in);
  const i5a = sc(await call(c5.access_token, "spike_session_info"));
  log("  before:", JSON.stringify(i5a));
  const waitS = c5.expires_in + 3;
  log(`  ${waitS}s 待つ…`);
  await new Promise((r) => setTimeout(r, waitS * 1000));
  const expired = await call(c5.access_token, "list_my_records", { limit: 1 });
  log("  期限切れの access →", expired.status, expired.www);
  const rf = await tokenReq({ grant_type: "refresh_token", refresh_token: c5.refresh_token, client_id: c5.client.client_id });
  log("  /token refresh →", rf.status, "expires_in", rf.body.expires_in, "new refresh token differs:", rf.body.refresh_token !== c5.refresh_token);
  const afterRef = await call(rf.body.access_token, "spike_session_info");
  const i5b = sc(afterRef);
  log("  after:", JSON.stringify(i5b));
  log("  session_id 同じ:", i5a.session_id === i5b.session_id, "| supabase refresh token ローテート:", i5a.refresh_hash !== i5b.refresh_hash, "| JWT exp 進んだ:", i5b.exp > i5a.exp);
  log("  更新後 list_my_records →", (await call(rf.body.access_token, "list_my_records", { limit: 1 })).status);
  // 同じ MCP refresh token を 2 回使う (応答を取りこぼした再送)
  const rf2 = await tokenReq({ grant_type: "refresh_token", refresh_token: c5.refresh_token, client_id: c5.client.client_id });
  log("  旧 MCP refresh token の再使用 (直後・10s 以内) →", rf2.status, rf2.body.error ?? "ok");
  await new Promise((r) => setTimeout(r, 12000));
  const rf3 = await tokenReq({ grant_type: "refresh_token", refresh_token: c5.refresh_token, client_id: c5.client.client_id });
  log("  旧 MCP refresh token の再使用 (12s 後) →", rf3.status, JSON.stringify(rf3.body).slice(0, 140));
  const latest = rf3.status === 200 ? rf3.body : rf2.status === 200 ? rf2.body : rf.body;
  log("  その後 最新の refresh token でさらに更新 →", (await tokenReq({ grant_type: "refresh_token", refresh_token: latest.refresh_token, client_id: c5.client.client_id })).status);
  // 並行 refresh
  const c6 = await connect(USERS.a, { quiet: true });
  const par = await Promise.all([1, 2].map(() => tokenReq({ grant_type: "refresh_token", refresh_token: c6.refresh_token, client_id: c6.client.client_id })));
  log("  同じ refresh token を並行で 2 回 →", par.map((p) => p.status + (p.body.error ? ":" + p.body.error : "")).join(" , "));
}

async function extra() {
  const ids = JSON.parse(fs.readFileSync(idsFile, "utf8"));
  log("=== 補足1 漏えい確認 (callback の code を除く) ===");
  const c = await connect(USERS.a, { quiet: true });
  const outs = [c.access_token, c.refresh_token, JSON.stringify(c.scope), JSON.stringify((await mcp(c.access_token, "tools/list")).json), JSON.stringify((await call(c.access_token, "list_my_records")).json), JSON.stringify((await call(c.access_token, "spike_session_info")).json), JSON.stringify((await call(c.access_token, "create_practice_log", { date: "2026-12-09", as_user_id: ids.b })).json)];
  log("  eyJ を含む応答:", outs.filter((o) => o.includes("eyJ")).length, "/", outs.length);
  log("=== 補足2 token_hash は 1 回限りか ===");
  const { data } = await admin.auth.admin.generateLink({ type: "magiclink", email: USERS.a });
  const r1 = await mk().auth.verifyOtp({ token_hash: data.properties.hashed_token, type: "magiclink" });
  const r2 = await mk().auth.verifyOtp({ token_hash: data.properties.hashed_token, type: "magiclink" });
  log("  1回目:", r1.error?.message ?? "session 発行", "| 2回目:", r2.error?.message ?? "session 発行(!)", r2.error?.status);
  log("=== 補足3 getUser の往復時間 (CHECK_SESSION の費用) ===");
  const s = r1.data.session; const t0 = performance.now();
  for (let i = 0; i < 20; i++) await mk().auth.getUser(s.access_token);
  log("  getUser 平均 ms:", ((performance.now() - t0) / 20).toFixed(1));
  log("=== 補足4 generateLink 後のユーザー・監査 ===");
  log("  ", PSQL(`select email_confirmed_at is not null, last_sign_in_at is not null from auth.users where id='${ids.a}'`));
  log("  audit actions:", PSQL(`select string_agg(distinct payload->>'action', ',') from auth.audit_log_entries where payload->>'actor_id'='${ids.a}'`));
}

const step = process.argv[2] ?? "all";
webSim.listen(8798);
try {
  if (step === "all" || step === "setup") await setup();
  if (step === "all" || step === "flow") await flow();
  if (step === "extra") await extra();
  if (step === "cleanup") await cleanup();
  // 実クライアント (Claude Code) から接続を試す間、web の代役だけを起動しておく。Ctrl-C か kill で止める
  if (step === "serve") { log(`web-sim: http://localhost:8798/mcp/authorize (ログイン済みとして扱うユーザー: ${loggedInAs})`); await new Promise(() => {}); }
} finally { webSim.close(); }
process.exit(0);

/**
 * apps/mcp の設定と依存 — 完了条件 A15 (設定の部分) と 3章の決定事項
 *
 * 仕様: docs/specs/mcp-server.md
 *   2章「DB への書き込み: Worker は利用者本人の権限で書く。service_role は Worker に置かない」
 *   3章「Worker の env は SUPABASE_URL・SUPABASE_ANON_KEY・BRIDGE_SECRET だけ。service_role は web にだけ置く」
 *       「トークンの保存は KV (OAUTH_KV、本番と preview で別)」
 *       「依存: @cloudflare/workers-oauth-provider 1.3.0・@modelcontextprotocol/sdk 1.32.2」
 *   A15「Worker の env に service_role が無い」— 本番の secret 一覧 (wrangler secret list) は Phase B で手で見る
 *   スパイクのデバッグ機能 (as_user_id・one_by_one・unfiltered・spike_session_info) は本実装に無い
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import url from "node:url";

import { describe, expect, it } from "vitest";

const APP = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), "..");

function listFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = path.join(dir, name);
    return statSync(p).isDirectory() ? listFiles(p) : [p];
  });
}

/** JSONC のコメントと末尾のカンマを、文字列の中を壊さずに取り除く */
function parseJsonc(text: string): unknown {
  let out = "";
  let inString = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const next = text[i + 1];
    if (inString) {
      out += ch;
      if (ch === "\\") {
        out += next ?? "";
        i++;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
      out += ch;
    } else if (ch === "/" && next === "/") {
      while (i < text.length && text[i] !== "\n") i++;
      out += "\n";
    } else if (ch === "/" && next === "*") {
      i += 2;
      while (i < text.length && !(text[i] === "*" && text[i + 1] === "/")) i++;
      i++;
    } else {
      out += ch;
    }
  }
  return JSON.parse(out.replace(/,(\s*[}\]])/g, "$1"));
}

type WranglerEnv = { vars?: Record<string, unknown>; kv_namespaces?: Array<{ binding: string; id?: string; preview_id?: string }> };
type Wrangler = WranglerEnv & { name?: string; main?: string; env?: Record<string, WranglerEnv> };

function wrangler(): Wrangler {
  return parseJsonc(readFileSync(path.join(APP, "wrangler.jsonc"), "utf8")) as Wrangler;
}

function allEnvs(w: Wrangler): Array<[string, WranglerEnv]> {
  return [["(top)", w], ...Object.entries(w.env ?? {})];
}

describe("wrangler.jsonc", () => {
  it("Worker の名前は swim-hub-mcp、入口は src/index.ts", () => {
    const w = wrangler();
    expect(w.name).toBe("swim-hub-mcp");
    expect(w.main).toBe("src/index.ts");
  });

  it("どの環境にも service_role の設定が無い", () => {
    const raw = readFileSync(path.join(APP, "wrangler.jsonc"), "utf8");
    expect(raw).not.toMatch(/service[_-]?role/i);
  });

  it("BRIDGE_SECRET・SUPABASE_ANON_KEY を vars (リポジトリに入る平文) に置かない (secret にする)", () => {
    for (const [name, e] of allEnvs(wrangler())) {
      const keys = Object.keys(e.vars ?? {});
      expect({ env: name, keys: keys.filter((k) => k === "BRIDGE_SECRET" || k === "SUPABASE_ANON_KEY") }).toEqual({ env: name, keys: [] });
    }
  });

  it("vars に秘密らしい名前 (SECRET・KEY・TOKEN・PASSWORD) を置かない", () => {
    for (const [name, e] of allEnvs(wrangler())) {
      const keys = Object.keys(e.vars ?? {}).filter((k) => /SECRET|_KEY$|TOKEN|PASSWORD/i.test(k));
      expect({ env: name, keys }).toEqual({ env: name, keys: [] });
    }
  });

  it("OAUTH_KV があり、本番と preview で別の namespace を使う", () => {
    const ids = allEnvs(wrangler())
      .flatMap(([, e]) => e.kv_namespaces ?? [])
      .filter((k) => k.binding === "OAUTH_KV")
      .map((k) => k.id)
      .filter((id): id is string => typeof id === "string" && id.length > 0);
    expect(ids.length).toBeGreaterThanOrEqual(2);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe("ソースコード", () => {
  const sources = () => listFiles(path.join(APP, "src")).filter((f) => /\.(ts|js|mjs)$/.test(f));

  it("service_role を参照しない", () => {
    for (const f of sources()) {
      expect({ file: path.relative(APP, f), hit: /service[_-]?role|SERVICE_ROLE/i.test(readFileSync(f, "utf8")) }).toEqual({
        file: path.relative(APP, f),
        hit: false,
      });
    }
  });

  it("スパイクのデバッグ機能を残さない", () => {
    for (const f of sources()) {
      const text = readFileSync(f, "utf8");
      for (const word of ["as_user_id", "one_by_one", "unfiltered", "spike_session_info", "CHECK_SESSION"]) {
        expect({ file: path.relative(APP, f), word, hit: text.includes(word) }).toEqual({ file: path.relative(APP, f), word, hit: false });
      }
    }
  });
});

describe("package.json", () => {
  it("OAuth と MCP SDK は Contract の版に固定する", () => {
    const pkg = JSON.parse(readFileSync(path.join(APP, "package.json"), "utf8")) as { dependencies?: Record<string, string> };
    expect(pkg.dependencies?.["@cloudflare/workers-oauth-provider"]).toBe("1.3.0");
    expect(pkg.dependencies?.["@modelcontextprotocol/sdk"]).toBe("1.32.2");
  });
});

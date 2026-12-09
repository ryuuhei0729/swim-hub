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
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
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

// =============================================================================
// R7 (Contract 12章): CI の KV id の判定は、デプロイ先の環境の id だけを見る
//   KV の id が仮の値の間はデプロイを飛ばして緑にする (PM 受け入れ済み)。ただし本番と preview を区別しないと、
//   片方だけ本物の id にしたときに本番のデプロイが黙って飛ぶ。
//   .github/workflows/ci.yml の deploy-mcp / deploy-mcp-preview の「Check KV namespace id」の run を取り出し、
//   id を差し替えた wrangler.jsonc の写しの上で実際に bash で走らせて、skip の出力を見る
// =============================================================================
const CI_YML = path.resolve(APP, "../../.github/workflows/ci.yml");
const PLACEHOLDER = { production: "00000000000000000000000000000001", preview: "00000000000000000000000000000002" };
const REAL = { production: "3f9c2b7e8d1a4c6b9e0f1a2b3c4d5e6f", preview: "7a6b5c4d3e2f1a0b9c8d7e6f5a4b3c2d" };

/** job の中の、名前が stepName の step の run (複数行) を取り出す */
function extractRun(job: string, stepName: string): string {
  const lines = readFileSync(CI_YML, "utf8").split("\n");
  const start = lines.findIndex((l) => l === `${" ".repeat(2)}${job}:`);
  if (start < 0) throw new Error(`ci.yml に job ${job} が無い`);
  const end = lines.findIndex((l, i) => i > start && /^ {2}[A-Za-z0-9_-]+:\s*$/.test(l));
  const jobLines = lines.slice(start, end < 0 ? undefined : end);
  const step = jobLines.findIndex((l) => l.trim() === `- name: ${stepName}`);
  if (step < 0) throw new Error(`job ${job} に step「${stepName}」が無い`);
  const runAt = jobLines.findIndex((l, i) => i > step && /^\s+run: \|\s*$/.test(l));
  if (runAt < 0) throw new Error(`step「${stepName}」に run: | が無い`);
  const indent = (jobLines[runAt + 1] ?? "").match(/^\s*/)?.[0].length ?? 0;
  const body: string[] = [];
  for (const l of jobLines.slice(runAt + 1)) {
    if (l.trim() !== "" && (l.match(/^\s*/)?.[0].length ?? 0) < indent) break;
    body.push(l.slice(indent));
  }
  return body.join("\n");
}

/** wrangler.jsonc の本番・preview の KV id を差し替えた写しの上で、job の判定を走らせ、デプロイを飛ばすかを返す */
function skipsDeploy(job: "deploy-mcp" | "deploy-mcp-preview", ids: { production: string; preview: string }): boolean {
  const original = readFileSync(path.join(APP, "wrangler.jsonc"), "utf8");
  // 実際の wrangler.jsonc の id が仮の値か本物かによらず、本番 (先に現れる top-level) と preview (env.preview) の順に差し替える
  const kvId = /("binding": "OAUTH_KV", "id": ")([0-9a-f]{32})(")/g;
  expect(original.match(kvId)).toHaveLength(2);
  const replaced = [ids.production, ids.preview];
  let n = 0;
  const dir = mkdtempSync(path.join(os.tmpdir(), "qa-mcp-kv-"));
  try {
    writeFileSync(path.join(dir, "wrangler.jsonc"), original.replace(kvId, (_m, head: string, _id: string, tail: string) => `${head}${replaced[n++]}${tail}`));
    const output = path.join(dir, "github_output");
    writeFileSync(output, "");
    execFileSync("bash", ["-e", "-c", extractRun(job, "Check KV namespace id")], {
      cwd: dir,
      env: { PATH: process.env.PATH ?? "", GITHUB_OUTPUT: output },
      stdio: ["ignore", "pipe", "pipe"],
    });
    return /^skip=true$/m.test(readFileSync(output, "utf8"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("R7 — CI の KV id の判定 (デプロイ先の環境の id だけを見る)", () => {
  it.each([
    ["本番・preview とも仮の値 → どちらも飛ばす", { production: PLACEHOLDER.production, preview: PLACEHOLDER.preview }, true, true],
    ["本番だけ本物 → 本番はデプロイし、preview は飛ばす", { production: REAL.production, preview: PLACEHOLDER.preview }, false, true],
    ["preview だけ本物 → 本番は飛ばし、preview はデプロイする", { production: PLACEHOLDER.production, preview: REAL.preview }, true, false],
    ["本番・preview とも本物 → どちらもデプロイする", { production: REAL.production, preview: REAL.preview }, false, false],
  ] as Array<[string, { production: string; preview: string }, boolean, boolean]>)(
    "%s",
    (_label, ids, prodSkips, previewSkips) => {
      expect({ production: skipsDeploy("deploy-mcp", ids), preview: skipsDeploy("deploy-mcp-preview", ids) }).toEqual({
        production: prodSkips,
        preview: previewSkips,
      });
    },
  );
});

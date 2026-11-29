#!/usr/bin/env node
/**
 * 新しく足した supabase の migration の番号が、基準のブランチ (既定: origin/main) にある
 * migration の最大の番号より後かを確かめる。
 *
 *   node scripts/check-migration-order.mjs [基準の ref]
 *
 * migration は番号順に当てられ、`supabase db push` は「適用済みの最大より前にある未適用の
 * migration」があると止まる。番号に未来の日付 (20261201*・20261202*) を使ったものがあるので、
 * その日付より前に `supabase migration new` で作ると、既存より前に並んでしまう。
 * 番号の付け方は supabase/README.md。
 *
 * あわせて、ファイル名の形式 (14 桁の番号_名前.sql)・番号の重複・基準のブランチにある
 * migration を消したり名前を変えたりしていないことも確かめる。
 */
import { execFileSync } from "node:child_process";
import { readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const MIGRATIONS_DIR = "supabase/migrations";
const FILE_PATTERN = /^(\d{14})_[a-z0-9_]+\.sql$/;

const versionOf = (file) => FILE_PATTERN.exec(file)?.[1];

/** 14 桁の番号に 1 を足す (秒の繰り上がりは気にしない。番号は並び順にだけ使われる) */
export function nextVersion(version) {
  return (BigInt(version) + 1n).toString().padStart(14, "0");
}

/**
 * @param {string[]} baseFiles 基準のブランチにある migration のファイル名
 * @param {string[]} headFiles 今の作業ツリーにある migration のファイル名
 * @returns {string[]} 問題の一覧 (空なら OK)
 */
export function checkMigrationOrder(baseFiles, headFiles) {
  const errors = [];
  const sqlFiles = headFiles.filter((file) => file.endsWith(".sql"));

  for (const file of sqlFiles) {
    if (!versionOf(file)) {
      errors.push(`${file}: ファイル名は「14 桁の番号_英小文字と数字と_.sql」にしてください`);
    }
  }

  const seen = new Map();
  for (const file of sqlFiles) {
    const version = versionOf(file);
    if (!version) continue;
    if (seen.has(version)) {
      errors.push(`${file}: 番号 ${version} が ${seen.get(version)} と重複しています`);
    } else {
      seen.set(version, file);
    }
  }

  const head = new Set(sqlFiles);
  for (const file of baseFiles) {
    if (file.endsWith(".sql") && !head.has(file)) {
      errors.push(
        `${file}: 基準のブランチにある migration が消えたか名前が変わっています (適用済みの migration は変えず、新しい migration で直してください)`,
      );
    }
  }

  const baseVersions = baseFiles.map(versionOf).filter(Boolean).sort();
  const maxBase = baseVersions.at(-1);
  const base = new Set(baseFiles);
  const added = sqlFiles.filter((file) => !base.has(file) && versionOf(file)).sort();
  if (maxBase) {
    let suggestion = maxBase;
    for (const file of added) {
      suggestion = nextVersion(suggestion);
      if (versionOf(file) <= maxBase) {
        errors.push(
          `${file}: 番号が既存の最大 (${maxBase}) 以前です。${suggestion}${file.slice(14)} のように、既存の最大より後の番号に付け直してください`,
        );
      }
    }
  }
  return errors;
}

function listBaseFiles(baseRef) {
  const output = execFileSync("git", ["ls-tree", "--name-only", `${baseRef}:${MIGRATIONS_DIR}`], {
    encoding: "utf8",
  });
  return output.split("\n").filter(Boolean);
}

function main() {
  const baseRef = process.argv[2] ?? "origin/main";
  let baseFiles;
  try {
    baseFiles = listBaseFiles(baseRef);
  } catch (error) {
    console.error(`${baseRef} の ${MIGRATIONS_DIR} を読めませんでした (git fetch していますか?): ${error.message}`);
    process.exit(2);
  }
  const headFiles = readdirSync(MIGRATIONS_DIR);
  const errors = checkMigrationOrder(baseFiles, headFiles);
  if (errors.length > 0) {
    console.error(`migration の番号に問題があります (基準: ${baseRef}):`);
    for (const message of errors) console.error(`- ${message}`);
    process.exit(1);
  }
  const added = headFiles.filter((file) => !baseFiles.includes(file));
  console.log(
    `migration の番号は問題ありません (基準: ${baseRef}、追加: ${added.length > 0 ? added.join(", ") : "なし"})`,
  );
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}

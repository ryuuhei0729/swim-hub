/**
 * EAS Update (OTA) を、同じ名前のビルドプロファイルと同じ設定・環境変数で公開する。
 *
 *   pnpm ota:production --message "記録一覧の表示崩れを直す"
 *   pnpm ota:production --message "..." --rollout-percentage 10   (段階配信)
 *   pnpm ota:production --platform android --message "..."        (片方だけ公開し直すとき)
 *   pnpm ota:production --source-ref origin/hotfix/1.11.1 --message "..."  (hotfix)
 *
 * eas update は次の点でビルドと違うので、ここで揃える。
 * - EAS_BUILD_PLATFORM を設定せずに app.config.js を評価する。Android だけ version を
 *   変えているため、そのままでは Android の OTA の manifest に iOS の version が入る
 *   (OTA 起動時の Constants.expoConfig.version が変わる)。プラットフォームごとに
 *   EAS_BUILD_PLATFORM を設定して別々に公開する。
 * - eas.json の build.<profile>.env を読まない。OTA の JS はこのマシンでバンドルされ、
 *   EXPO_PUBLIC_* はその時点の環境変数から埋め込まれるので、ここで渡す。シェルにある
 *   EXPO_PUBLIC_* はビルドには入らないので外す。
 *   --environment を付けると eas update が EAS の環境変数 (Plain text・Sensitive) を取得し、
 *   EXPO_NO_DOTENV=1 で .env* の読み込みを止める (.env.local のローカル接続先が混ざらない)。
 * - ビルドは EAS のワーカーが lockfile から依存を入れ直すが、OTA はこのマシンの node_modules で
 *   バンドルする。node_modules が lockfile と合っているかを確かめる。
 *
 * production では、公開前に次を確かめ、満たさなければ何も公開せずに止める。
 * - 作業ツリーに未コミットの変更が無い
 * - HEAD が origin/main (hotfix では --source-ref で指定したリモートのブランチ) と同じ
 * - OTA のコード署名の証明書 (certs/certificate.pem) と秘密鍵 (環境変数 OTA_PRIVATE_KEY_PATH) がある
 * iOS と Android の公開の間に HEAD が変わったら、残りは公開せずに止める。
 *
 * プロファイルの解決 (extends と ios/android 配下の上書き) と environment の決め方は
 * eas-cli 18.7.0 に合わせている (@expo/eas-json の build/build/resolver.js と
 * build/build/evaluateConfigWithEnvVarsAsync.js): environment 指定があればそれ、無ければ
 * distribution が store (省略時の既定) なら production、developmentClient なら development、
 * それ以外は preview。
 * ビルドは eas.json の env を EAS の環境変数より優先するが、eas update は逆になる。
 * 同じ名前の変数を両方に置かないこと。
 */
const { spawnSync } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");

const PLATFORMS = ["ios", "android"];
const MOBILE_ROOT = path.resolve(__dirname, "..");
/** 公開前のチェック (クリーンな作業ツリー・HEAD の一致・コード署名) を必須にするプロファイル */
const STRICT_PROFILES = ["production"];
const DEFAULT_SOURCE_REF = "origin/main";
/** OTA のコード署名の秘密鍵の場所を渡す環境変数 (秘密鍵はリポジトリの外に置く) */
const PRIVATE_KEY_ENV = "OTA_PRIVATE_KEY_PATH";
/** app.config.js の updates.codeSigningCertificate と同じファイル (mobile のルートから) */
const CODE_SIGNING_CERTIFICATE = path.join("certs", "certificate.pem");

const USAGE = [
  "使い方: node scripts/eas-update.js <build profile> --message <内容> [--platform ios|android]",
  "        [--rollout-percentage <1-100>] [--source-ref origin/<branch>] [eas update の引数...]",
].join("\n");

/** このスクリプトが決める値・前提を崩すので受け付けない eas update の引数 */
const REJECTED_FLAGS = new Map([
  ["--channel", "channel は eas.json のビルドプロファイルから決めます"],
  ["--branch", "公開先は eas.json のビルドプロファイルの channel から決めます"],
  ["--environment", "environment は eas.json のビルドプロファイルから決めます"],
  ["--auto", "--auto は environment の確認を飛ばし、.env.local をバンドルに入れることがあります"],
  [
    "--skip-bundler",
    "このスクリプトの環境変数で作っていない古い dist を公開してしまうので使えません",
  ],
  [
    "--input-dir",
    "このスクリプトの環境変数で作っていない dist を公開してしまうので使えません",
  ],
  [
    "--private-key-path",
    `秘密鍵の場所は環境変数 ${PRIVATE_KEY_ENV} で渡してください (両方のプラットフォームに同じものを渡します)`,
  ],
]);
/**
 * 値を取る引数 (次の引数を値として読み飛ばす)。eas (oclif) も、次の引数が `-` で始まっていても
 * 値として読む (それがコマンドの引数名そのものなら「値が無い」エラーで止まる)。
 */
const VALUE_FLAGS = new Set([
  "--message",
  "-m",
  "--rollout-percentage",
  "--platform",
  "-p",
  "--source-ref",
  "--channel",
  "--branch",
  "--environment",
  "--input-dir",
  "--private-key-path",
]);

function mergeProfiles(base, update) {
  const result = { ...base, ...update };
  if (base.env && update.env) {
    result.env = { ...base.env, ...update.env };
  }
  for (const platform of PLATFORMS) {
    if (base[platform] && update[platform]) {
      result[platform] = mergeProfiles(base[platform], update[platform]);
    }
  }
  return result;
}

function resolveProfile(build, name) {
  const profile = build[name];
  if (!profile) {
    throw new Error(`eas.json に build.${name} がありません`);
  }
  const { extends: baseName, ...rest } = profile;
  return baseName ? mergeProfiles(resolveProfile(build, baseName), rest) : rest;
}

function resolveEnvironment(profile) {
  if (profile.environment) {
    return profile.environment;
  }
  if ((profile.distribution ?? "store") === "store") {
    return "production";
  }
  return profile.developmentClient ? "development" : "preview";
}

function resolveUpdateTarget(easJson, profileName, platform) {
  const { ios, android, ...base } = resolveProfile(easJson.build, profileName);
  const profile = mergeProfiles(base, { ios, android }[platform] ?? {});
  if (!profile.channel) {
    throw new Error(`build.${profileName} に channel がありません (${platform})`);
  }
  return {
    channel: profile.channel,
    environment: resolveEnvironment(profile),
    env: profile.env ?? {},
  };
}

function buildUpdateCommand(target, platform, baseEnv, easArgs, privateKeyPath) {
  const env = Object.fromEntries(
    Object.entries(baseEnv).filter(([key]) => !key.startsWith("EXPO_PUBLIC_")),
  );
  return {
    args: [
      "update",
      "--platform",
      platform,
      "--channel",
      target.channel,
      "--environment",
      target.environment,
      ...(privateKeyPath ? ["--private-key-path", privateKeyPath] : []),
      ...easArgs,
    ],
    env: { ...env, ...target.env, EAS_BUILD_PLATFORM: platform },
  };
}

/**
 * `--name=value`・`-pvalue`・`-p=value` を [名前, 値] に分ける。値が無ければ [名前, undefined]。
 */
function splitFlag(arg) {
  if (arg.startsWith("--")) {
    const eq = arg.indexOf("=");
    return eq === -1 ? [arg, undefined] : [arg.slice(0, eq), arg.slice(eq + 1)];
  }
  const short = /^-([pm])(.+)$/.exec(arg);
  if (short) {
    return [`-${short[1]}`, short[2].replace(/^=/, "")];
  }
  return [arg, undefined];
}

function parseRolloutPercentage(value) {
  if (!/^\d+$/.test(value) || Number(value) < 1 || Number(value) > 100) {
    throw new Error(`--rollout-percentage は 1〜100 の整数で指定してください (${value})`);
  }
  return Number(value);
}

function parseArgs(argv) {
  // pnpm は `pnpm ota:production -- --message m` の `--` をそのまま渡すので取り除く
  const [profileName, ...rest] = argv.filter((arg) => arg !== "--");
  let platform;
  let message;
  let rolloutPercentage;
  let sourceRef;
  const easArgs = [];

  for (let i = 0; i < rest.length; i++) {
    const [name, inlineValue] = splitFlag(rest[i]);
    const reason = REJECTED_FLAGS.get(name);
    if (reason) {
      throw new Error(`${name} は使えません: ${reason}`);
    }
    if (name === "--source-maps") {
      // 値を省略できる (eas-cli の preprocessSourceMapsArg は、次の引数が無いか `-` で始まれば
      // true を補う)。eas と同じ読み方をしないと、`--source-maps --auto` の --auto を値として
      // 読み飛ばし、拒否すべき引数が eas に届いてしまう
      const next = rest[i + 1];
      if (inlineValue === undefined && next !== undefined && !next.startsWith("-")) {
        easArgs.push(name, next);
        i++;
      } else {
        easArgs.push(rest[i]);
      }
      continue;
    }
    if (!VALUE_FLAGS.has(name)) {
      easArgs.push(rest[i]);
      continue;
    }
    let value = inlineValue;
    if (value === undefined) {
      value = rest[i + 1];
      i++;
    }
    if (value === undefined) {
      throw new Error(`${name} に値がありません`);
    }

    if (name === "--platform" || name === "-p") {
      if (platform !== undefined) {
        throw new Error("--platform は1回だけ指定してください");
      }
      if (!PLATFORMS.includes(value)) {
        throw new Error(`--platform は ${PLATFORMS.join(" か ")} を指定してください`);
      }
      platform = value;
    } else if (name === "--source-ref") {
      sourceRef = value;
    } else if (name === "--rollout-percentage") {
      rolloutPercentage = parseRolloutPercentage(value);
      easArgs.push("--rollout-percentage", value);
    } else if (name === "--message" || name === "-m") {
      message = value;
      easArgs.push("--message", value);
    } else {
      easArgs.push(name, value);
    }
  }

  return {
    profileName,
    platforms: platform ? [platform] : PLATFORMS,
    easArgs,
    message,
    rolloutPercentage,
    sourceRef,
  };
}

class PreflightError extends Error {}

/** git を実行して標準出力 (前後の空白を除く) を返す。失敗したら PreflightError */
function gitOutput(deps, args, failureMessage) {
  const result = deps.git(args);
  if (result.error || result.status !== 0) {
    const detail = (result.stderr || result.error?.message || "").trim();
    throw new PreflightError(`${failureMessage}${detail ? ` (${detail})` : ""}`);
  }
  return (result.stdout ?? "").trim();
}

function assertCleanWorkingTree(deps) {
  const status = gitOutput(deps, ["status", "--porcelain"], "git status を実行できませんでした");
  if (status) {
    const lines = status.split("\n");
    const shown = lines.slice(0, 10).join("\n");
    const more = lines.length > 10 ? `\n... ほか ${lines.length - 10} 件` : "";
    throw new PreflightError(
      `未コミットの変更があります。production にはコミット済み・push 済みのコードだけを公開します:\n${shown}${more}`,
    );
  }
}

function assertHeadMatchesSourceRef(deps, sourceRef) {
  const match = /^origin\/(.+)$/.exec(sourceRef);
  if (!match) {
    throw new PreflightError(
      `--source-ref は origin/<ブランチ> の形で指定してください (${sourceRef})。push してレビューできる状態のコードだけを公開します`,
    );
  }
  gitOutput(deps, ["fetch", "--quiet", "origin", match[1]], `git fetch origin ${match[1]} に失敗しました`);
  const head = gitOutput(deps, ["rev-parse", "HEAD"], "HEAD を取得できませんでした");
  const source = gitOutput(deps, ["rev-parse", sourceRef], `${sourceRef} を取得できませんでした`);
  if (head !== source) {
    throw new PreflightError(
      `HEAD (${head.slice(0, 12)}) が ${sourceRef} (${source.slice(0, 12)}) と違います。` +
        `${sourceRef} を checkout してから公開してください` +
        (sourceRef === DEFAULT_SOURCE_REF
          ? " (ストアに出したコミットから hotfix を出すときは --source-ref origin/<hotfix のブランチ>)"
          : ""),
    );
  }
  return head;
}

/** node_modules が lockfile どおりに入っているか (pnpm install を実行し忘れていないか) */
function assertNodeModulesMatchLockfile(deps, repoRoot, mobileRoot) {
  const wanted = deps.readFile(path.join(repoRoot, "pnpm-lock.yaml"));
  // pnpm install は入れた内容を node_modules/.pnpm/lock.yaml に書く。lockfile と同じなら一致している
  const installed = deps.readFile(path.join(repoRoot, "node_modules", ".pnpm", "lock.yaml"));
  if (wanted === undefined) {
    throw new PreflightError("pnpm-lock.yaml がありません");
  }
  if (installed === undefined || !wanted.equals(installed)) {
    throw new PreflightError(
      "node_modules が pnpm-lock.yaml と一致しません。リポジトリのルートで `pnpm install --frozen-lockfile` を実行してから公開してください (OTA はこのマシンの node_modules でバンドルします)",
    );
  }
  if (!deps.resolveModule("expo-updates/package.json", mobileRoot)) {
    throw new PreflightError("expo-updates が node_modules にありません。`pnpm install` を実行してください");
  }
}

/** 公開に使う秘密鍵の場所を決める。署名しないなら undefined */
function resolvePrivateKeyPath({ deps, env, strict, profileName, repoRoot, mobileRoot }) {
  const certificateExists = deps.exists(path.join(mobileRoot, CODE_SIGNING_CERTIFICATE));
  const keyPath = env[PRIVATE_KEY_ENV];
  if (!certificateExists) {
    if (strict) {
      throw new PreflightError(
        `${profileName} の公開には OTA のコード署名が必須ですが、apps/mobile/${CODE_SIGNING_CERTIFICATE} がありません (README の「OTA のコード署名」参照)`,
      );
    }
    return undefined;
  }
  if (!keyPath) {
    throw new PreflightError(
      `コード署名の証明書があるので、署名しない update は端末に拒否されます。環境変数 ${PRIVATE_KEY_ENV} に秘密鍵 (private-key.pem) の場所を設定してください`,
    );
  }
  // export OTA_PRIVATE_KEY_PATH="~/..." のように引用符で囲むと ~ が展開されないので、ここで展開する
  const expanded = keyPath.startsWith("~/") ? path.join(os.homedir(), keyPath.slice(2)) : keyPath;
  const absoluteKeyPath = path.resolve(expanded);
  if (!deps.exists(absoluteKeyPath)) {
    throw new PreflightError(`${PRIVATE_KEY_ENV} の秘密鍵がありません: ${absoluteKeyPath}`);
  }
  const relative = path.relative(repoRoot, absoluteKeyPath);
  if (!relative.startsWith("..") && !path.isAbsolute(relative)) {
    throw new PreflightError(
      `秘密鍵がリポジトリの中にあります (${relative})。誤ってコミットしないよう、リポジトリの外に移してください`,
    );
  }
  return absoluteKeyPath;
}

/**
 * 公開前の確認。問題をまとめて表示できるよう、確認は全部行ってから PreflightError を投げる。
 */
function runPreflightChecks({ deps, env, strict, profileName, sourceRef, mobileRoot }) {
  const repoRoot = path.resolve(mobileRoot, "..", "..");
  const problems = [];
  const check = (fn) => {
    try {
      return fn();
    } catch (e) {
      if (!(e instanceof PreflightError)) throw e;
      problems.push(e.message);
      return undefined;
    }
  };
  check(() => assertNodeModulesMatchLockfile(deps, repoRoot, mobileRoot));
  const privateKeyPath = check(() =>
    resolvePrivateKeyPath({ deps, env, strict, profileName, repoRoot, mobileRoot }),
  );
  let headSha;
  if (strict) {
    check(() => assertCleanWorkingTree(deps));
    headSha = check(() => assertHeadMatchesSourceRef(deps, sourceRef));
  }
  if (problems.length > 0) {
    throw new PreflightError(problems.map((problem) => `- ${problem}`).join("\n"));
  }
  return { privateKeyPath, headSha };
}

/** iOS を公開した後で HEAD が進んだ・作業ツリーが変わったら、残りを公開しない */
function assertHeadUnchanged(deps, headSha) {
  const head = gitOutput(deps, ["rev-parse", "HEAD"], "HEAD を取得できませんでした");
  if (head !== headSha) {
    throw new PreflightError(`公開の途中で HEAD が ${headSha.slice(0, 12)} から ${head.slice(0, 12)} に変わりました`);
  }
  assertCleanWorkingTree(deps);
}

const defaultDeps = {
  spawn: (command, args, options) => spawnSync(command, args, options),
  git: (args) => spawnSync("git", args, { cwd: MOBILE_ROOT, encoding: "utf8" }),
  readFile: (file) => {
    try {
      return fs.readFileSync(file);
    } catch {
      return undefined;
    }
  },
  exists: (file) => fs.existsSync(file),
  resolveModule: (request, from) => {
    try {
      return require.resolve(request, { paths: [from] });
    } catch {
      return undefined;
    }
  },
  readEasJson: (mobileRoot) => JSON.parse(fs.readFileSync(path.join(mobileRoot, "eas.json"), "utf8")),
};

/** まだ公開していない (かもしれない) プラットフォームを公開し直すコマンド (同じ引数を引き継ぐ) */
function retryHint({ profileName, message, sourceRef, rolloutPercentage }, remaining) {
  const base = [
    `pnpm ota:${profileName} --message ${JSON.stringify(message ?? "...")}`,
    sourceRef !== DEFAULT_SOURCE_REF ? ` --source-ref ${sourceRef}` : "",
    rolloutPercentage !== undefined ? ` --rollout-percentage ${rolloutPercentage}` : "",
  ].join("");
  if (remaining.length === PLATFORMS.length) {
    const [first, ...rest] = remaining;
    return `\`${base}\` (${first} が公開済みだったときは \`${base} --platform ${rest.join(" ")}\` で残りだけ)`;
  }
  return `\`${base} --platform ${remaining.join(" ")}\``;
}

/**
 * 公開する。終了コードを返す (0 = 全部公開した)。
 * deps は外部とのやりとり (eas・git・ファイル) で、テストで差し替える。
 */
function run({ argv, env, deps = defaultDeps, mobileRoot = MOBILE_ROOT, log = console.log, error = console.error }) {
  let parsed;
  try {
    parsed = parseArgs(argv);
    if (!parsed.profileName || parsed.profileName.startsWith("-")) {
      throw new Error("ビルドプロファイルを指定してください");
    }
    if (!parsed.message) {
      throw new Error("--message で変更内容を指定してください (プラットフォームごとに同じものを渡します)");
    }
  } catch (e) {
    error(e.message);
    error(USAGE);
    return 1;
  }
  const { profileName, platforms, easArgs, message, rolloutPercentage } = parsed;
  const strict = STRICT_PROFILES.includes(profileName);
  const sourceRef = parsed.sourceRef ?? DEFAULT_SOURCE_REF;

  let targets;
  let preflight;
  try {
    // 公開を始める前に、全プラットフォームの設定が解決できることを確かめる
    const easJson = deps.readEasJson(mobileRoot);
    targets = platforms.map((platform) => [platform, resolveUpdateTarget(easJson, profileName, platform)]);
    preflight = runPreflightChecks({ deps, env, strict, profileName, sourceRef, mobileRoot });
  } catch (e) {
    error(`公開前の確認で止めました。何も公開していません。\n${e.message}`);
    return 1;
  }

  log(
    [
      `profile=${profileName} platforms=${platforms.join(",")}`,
      preflight.headSha ? `commit=${preflight.headSha.slice(0, 12)} (${sourceRef})` : "commit=未確認 (production 以外)",
      `rollout=${rolloutPercentage ?? 100}%`,
      `コード署名=${preflight.privateKeyPath ? "あり" : "なし"}`,
    ].join(" / "),
  );

  const published = [];
  for (const [platform, target] of targets) {
    const remaining = platforms.slice(platforms.indexOf(platform));
    const publishedNote = published.length > 0 ? `${published.join(", ")} は公開済みです。` : "";
    if (preflight.headSha) {
      try {
        assertHeadUnchanged(deps, preflight.headSha);
      } catch (e) {
        error(
          `[${platform}] 公開する前に止めました。${e.message}\n${publishedNote}` +
            `${published.length > 0 ? `${published.join(", ")} と同じコミットに戻してから ` : ""}` +
            `${retryHint({ profileName, message, sourceRef, rolloutPercentage }, remaining)} で残りを公開してください。`,
        );
        return 1;
      }
    }
    log(
      `[${platform}] channel=${target.channel} environment=${target.environment} で公開します (eas.json の env: ${Object.keys(target.env).join(", ")})`,
    );
    const { args, env: childEnv } = buildUpdateCommand(target, platform, env, easArgs, preflight.privateKeyPath);
    const result = deps.spawn("eas", args, { cwd: mobileRoot, stdio: "inherit", env: childEnv });
    if (result.error) {
      error(`[${platform}] eas を起動できませんでした (${result.error.message})。${platform} は公開していません。${publishedNote}`);
      return 1;
    }
    if (result.status !== 0) {
      // アップロードや公開の後で失敗することもあるので、公開されていないとは言い切れない
      error(
        [
          `[${platform}] eas update が終了コード ${result.status ?? "なし"} で失敗しました。${publishedNote}`,
          `${platform} が公開されたかどうかは上の eas の出力か \`eas update:list --branch ${target.channel}\` で確かめてください。`,
          `公開されていなければ ${retryHint({ profileName, message, sourceRef, rolloutPercentage }, remaining)} で公開し直してください (公開済みのものを再実行すると同じ内容が二重に配られます)。`,
        ].join("\n"),
      );
      return result.status ?? 1;
    }
    published.push(platform);
  }

  if (rolloutPercentage !== undefined && rolloutPercentage < 100) {
    log(
      `${rolloutPercentage}% に段階配信しました。広げる・止めるときは README の「段階配信」の手順で eas update:edit / eas update:revert-update-rollout を使ってください。`,
    );
  }
  return 0;
}

if (require.main === module) {
  process.exit(run({ argv: process.argv.slice(2), env: process.env }));
}

module.exports = {
  resolveUpdateTarget,
  buildUpdateCommand,
  parseArgs,
  run,
  PRIVATE_KEY_ENV,
  CODE_SIGNING_CERTIFICATE,
};

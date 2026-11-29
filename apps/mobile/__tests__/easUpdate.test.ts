// =============================================================================
// easUpdate.test.ts
// =============================================================================
//
// EAS Update (OTA) の設定と公開スクリプトを検証する。
// - app.config.js / fingerprint.config.js: runtimeVersion は fingerprint。ローカルの eas-cli
//   (EAS_BUILD_PLATFORM なし)・EAS のワーカー (あり)・scripts/eas-update.js (あり) で計算が
//   一致すること。一致しないと、ビルドがワーカーで失敗するか、OTA が届かない。
//   コード署名は certs/certificate.pem があるときだけ有効で、production のビルドでは必須。
// - scripts/eas-update.js: プラットフォームごとに EAS_BUILD_PLATFORM を設定して公開し、
//   OTA の manifest の version がビルドと一致すること。公開先の channel・EAS の environment・
//   eas.json の env の決め方。引数の解釈。production の公開前チェック (クリーンな作業ツリー・
//   HEAD の一致・lockfile・コード署名)、iOS と Android の間の HEAD のずれ、失敗時の案内。
//
// ミューテーション確認方法 (どれも赤になることを確かめた):
// - fingerprint.config.js から SourceSkips.ExpoConfigVersions を外す
//   → 「fingerprint の expoConfig が EAS_BUILD_PLATFORM で変わらない」の android が赤
// - buildUpdateCommand の env から EAS_BUILD_PLATFORM を消す
//   → version の android の1件と buildUpdateCommand の2件が赤
// - run() の公開前の assertHeadUnchanged を消す → 「iOS の公開後に HEAD が変わったら」が赤
// - parseArgs の `--` の除去を消す → 「pnpm が渡す -- を取り除く」が赤

import { SourceSkips } from "expo/fingerprint";
import { normalizeOptionsAsync } from "@expo/fingerprint/build/Options";
import { getExpoConfigSourcesAsync } from "@expo/fingerprint/build/sourcer/Expo";
import type { ExpoConfig } from "expo/config";
import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, describe, expect, it, vi } from "vitest";

import createConfig from "../app.config.js";
import appJson from "../app.json";
import easJson from "../eas.json";
import fingerprintConfig from "../fingerprint.config.js";
import {
  CODE_SIGNING_CERTIFICATE,
  PRIVATE_KEY_ENV,
  buildUpdateCommand,
  parseArgs,
  resolveUpdateTarget,
  run,
} from "../scripts/eas-update.js";

const APP_ROOT = path.resolve(__dirname, "..");
const REPO_ROOT = path.resolve(APP_ROOT, "..", "..");
const CERT_PATH = path.join(APP_ROOT, CODE_SIGNING_CERTIFICATE);
const PLATFORMS = ["ios", "android"] as const;

function configWithBuildPlatform(platform: string | undefined): ExpoConfig {
  vi.stubEnv("EAS_BUILD_PLATFORM", platform);
  const config: ExpoConfig = createConfig({ config: structuredClone(appJson.expo) });
  return config;
}

/** @expo/fingerprint が runtimeVersion の計算に使う、app 設定の部分 (正規化後) */
async function expoConfigFingerprintSource(platform: (typeof PLATFORMS)[number], buildPlatform: string | undefined) {
  const options = await normalizeOptionsAsync(APP_ROOT, { platforms: [platform], silent: true });
  const config = configWithBuildPlatform(buildPlatform);
  const sources = await getExpoConfigSourcesAsync(APP_ROOT, { exp: config } as never, [], options);
  return sources.find((source) => "id" in source && source.id === "expoConfig");
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("app.config.js の EAS Update 設定", () => {
  it.each([undefined, ...PLATFORMS])(
    "EAS_BUILD_PLATFORM=%s: runtimeVersion はどちらのプラットフォームも fingerprint (手書きの版を残さない)",
    (buildPlatform) => {
      const config = configWithBuildPlatform(buildPlatform);
      expect(config.runtimeVersion).toEqual({ policy: "fingerprint" });
      expect(config.ios?.runtimeVersion).toBeUndefined();
      expect(config.android?.runtimeVersion).toBeUndefined();
    },
  );

  it.each(PLATFORMS)(
    "%s: fingerprint の expoConfig が EAS_BUILD_PLATFORM の有無・値で変わらない (ローカルの eas-cli・ワーカー・OTA で一致する)",
    async (platform) => {
      const withoutPlatform = await expoConfigFingerprintSource(platform, undefined);
      const withPlatform = await expoConfigFingerprintSource(platform, platform);
      const otherPlatform = await expoConfigFingerprintSource(platform, platform === "ios" ? "android" : "ios");

      expect(withoutPlatform).toBeDefined();
      expect(withPlatform).toEqual(withoutPlatform);
      expect(otherPlatform).toEqual(withoutPlatform);
    },
  );

  it("fingerprint から外すのは version・package.json の scripts・.gitignore だけ", () => {
    expect(fingerprintConfig.sourceSkips).toBe(
      SourceSkips.ExpoConfigVersions | SourceSkips.PackageJsonScriptsAll | SourceSkips.GitIgnore,
    );
  });

  it.each(PLATFORMS)(
    "%s: スクリプト経由の OTA の manifest の version がビルドの version と一致する",
    (platform) => {
      const target = resolveUpdateTarget(easJson, "production", platform);
      const { env } = buildUpdateCommand(target, platform, {}, []);
      expect(configWithBuildPlatform(env.EAS_BUILD_PLATFORM).version).toBe(
        configWithBuildPlatform(platform).version,
      );
    },
  );

  it("アップデートの取得先が EAS プロジェクトの URL になっている", () => {
    const config = configWithBuildPlatform(undefined);
    expect(config.updates?.url).toBe(
      `https://u.expo.dev/${appJson.expo.extra.eas.projectId}`,
    );
  });
});

describe("app.config.js の OTA のコード署名", () => {
  function stubCertificate(exists: boolean) {
    const real = fs.existsSync;
    vi.spyOn(fs, "existsSync").mockImplementation((file) =>
      path.resolve(String(file)) === CERT_PATH ? exists : real(file),
    );
  }

  it("証明書があれば、その証明書と metadata で署名した update だけを受け付ける", () => {
    stubCertificate(true);
    const config = configWithBuildPlatform("ios");
    expect(config.updates).toMatchObject({
      codeSigningCertificate: "./certs/certificate.pem",
      codeSigningMetadata: { keyid: "main", alg: "rsa-v1_5-sha256" },
    });
  });

  it("証明書が無ければ署名の設定を入れない (開発中・preview のビルドは作れる)", () => {
    stubCertificate(false);
    vi.stubEnv("EAS_BUILD_PROFILE", "preview");
    const config = configWithBuildPlatform("ios");
    expect(config.updates).not.toHaveProperty("codeSigningCertificate");
    expect(config.updates).not.toHaveProperty("codeSigningMetadata");
  });

  it("証明書が無いまま production をビルドしようとすると止める (EAS のワーカーで)", () => {
    stubCertificate(false);
    vi.stubEnv("EAS_BUILD_PROFILE", "production");
    expect(() => configWithBuildPlatform("android")).toThrow("OTA のコード署名が必須です");
  });
});

describe("resolveUpdateTarget", () => {
  it.each(PLATFORMS)("production (%s): 本番ビルドと同じ channel・environment・env", (platform) => {
    expect(resolveUpdateTarget(easJson, "production", platform)).toEqual({
      channel: "production",
      environment: "production",
      env: easJson.build.production.env,
    });
  });

  it("screenshot: production を継承するが、production の OTA を受け取らないよう別の channel にする", () => {
    expect(resolveUpdateTarget(easJson, "screenshot", "ios").channel).toBe("screenshot");
  });

  it("preview: distribution を省略しているので、ビルドと同じく production の environment を使う", () => {
    expect(resolveUpdateTarget(easJson, "preview", "ios")).toEqual({
      channel: "preview",
      environment: "production",
      env: easJson.build.preview.env,
    });
  });

  it("extends 先の env を引き継ぎ、同じ名前は自分の値で上書きする", () => {
    const eas = {
      build: {
        base: { channel: "base", env: { A: "base", B: "base" } },
        child: { extends: "base", env: { B: "child" } },
      },
    };
    expect(resolveUpdateTarget(eas, "child", "ios")).toEqual({
      channel: "base",
      environment: "production",
      env: { A: "base", B: "child" },
    });
  });

  it("ios / android 配下の設定をそのプラットフォームだけに上書きする", () => {
    const eas = {
      build: {
        p: {
          channel: "c",
          distribution: "internal",
          env: { A: "1", B: "1" },
          ios: { distribution: "store", env: { A: "ios" } },
          android: { channel: "c-android" },
        },
      },
    };
    expect(resolveUpdateTarget(eas, "p", "ios")).toEqual({
      channel: "c",
      environment: "production",
      env: { A: "ios", B: "1" },
    });
    expect(resolveUpdateTarget(eas, "p", "android")).toEqual({
      channel: "c-android",
      environment: "preview",
      env: { A: "1", B: "1" },
    });
  });

  it.each([
    [{ channel: "c" }, "production"],
    [{ channel: "c", distribution: "store" }, "production"],
    [{ channel: "c", distribution: "internal" }, "preview"],
    [{ channel: "c", distribution: "internal", developmentClient: true }, "development"],
    [{ channel: "c", distribution: "internal", environment: "production" }, "production"],
  ])("environment をビルドと同じ規則で決める: %o → %s", (profile, environment) => {
    expect(resolveUpdateTarget({ build: { p: profile } }, "p", "ios").environment).toBe(environment);
  });

  it("channel の無いプロファイルや存在しないプロファイルは公開せずにエラーにする", () => {
    expect(() => resolveUpdateTarget(easJson, "development", "ios")).toThrow("channel がありません");
    expect(() => resolveUpdateTarget(easJson, "nope", "ios")).toThrow("build.nope がありません");
  });
});

describe("buildUpdateCommand", () => {
  const target = { channel: "production", environment: "production", env: { EXPO_PUBLIC_A: "eas.json" } };

  it("プラットフォームを指定して公開し、EAS_BUILD_PLATFORM をそのプラットフォームにする", () => {
    expect(buildUpdateCommand(target, "android", {}, ["--message", "m"])).toEqual({
      args: [
        "update",
        "--platform",
        "android",
        "--channel",
        "production",
        "--environment",
        "production",
        "--message",
        "m",
      ],
      env: { EXPO_PUBLIC_A: "eas.json", EAS_BUILD_PLATFORM: "android" },
    });
  });

  it("秘密鍵があれば --private-key-path で渡す", () => {
    const { args } = buildUpdateCommand(target, "ios", {}, ["--message", "m"], "/secure/private-key.pem");
    expect(args).toEqual(expect.arrayContaining(["--private-key-path", "/secure/private-key.pem"]));
    expect(args[args.indexOf("--private-key-path") + 1]).toBe("/secure/private-key.pem");
  });

  it("シェルの EXPO_PUBLIC_* はビルドに入らないので外し、それ以外の環境変数は残す", () => {
    const { env } = buildUpdateCommand(
      target,
      "ios",
      { PATH: "/bin", EXPO_PUBLIC_A: "shell", EXPO_PUBLIC_ONLY_IN_SHELL: "shell" },
      [],
    );
    expect(env).toEqual({ PATH: "/bin", EXPO_PUBLIC_A: "eas.json", EAS_BUILD_PLATFORM: "ios" });
  });
});

describe("parseArgs", () => {
  it("--platform が無ければ両方を公開し、残りの引数は eas update に渡す", () => {
    expect(parseArgs(["production", "--message", "m"])).toMatchObject({
      profileName: "production",
      platforms: ["ios", "android"],
      easArgs: ["--message", "m"],
      message: "m",
    });
  });

  it.each([
    [["--platform", "android"]],
    [["--platform=android"]],
    [["-p", "android"]],
    [["-pandroid"]],
    [["-p=android"]],
  ])("%j でそのプラットフォームだけを公開し、eas には渡さない (スクリプトが付ける)", (platformArgs) => {
    expect(parseArgs(["production", "--message", "m", ...platformArgs])).toMatchObject({
      platforms: ["android"],
      easArgs: ["--message", "m"],
    });
  });

  it("pnpm が渡す -- を取り除く", () => {
    expect(parseArgs(["production", "--", "--message", "m", "--platform", "ios"])).toMatchObject({
      profileName: "production",
      platforms: ["ios"],
      easArgs: ["--message", "m"],
    });
  });

  it("--message の値が - で始まっても引数として解釈しない", () => {
    expect(parseArgs(["production", "--message", "--auto を直す"])).toMatchObject({
      message: "--auto を直す",
      easArgs: ["--message", "--auto を直す"],
    });
    expect(parseArgs(["production", "-m", "x"]).message).toBe("x");
    expect(parseArgs(["production", "--message=y"]).message).toBe("y");
  });

  it.each([
    "--skip-bundler",
    "--input-dir",
    "--channel",
    "--branch",
    "--environment",
    "--auto",
    "--private-key-path",
  ])("%s はスクリプトの前提を崩すので拒否する (=値の形も)", (flag) => {
    expect(() => parseArgs(["production", "--message", "m", flag, "x"])).toThrow(`${flag} は使えません`);
    expect(() => parseArgs(["production", "--message", "m", `${flag}=x`])).toThrow(`${flag} は使えません`);
  });

  describe("--source-maps (値を省略できる。eas と同じく、次が - で始まらないときだけ値として読む)", () => {
    it.each([
      [["--source-maps", "--auto"], "--auto は使えません"],
      [["--source-maps", "--skip-bundler"], "--skip-bundler は使えません"],
      [["--source-maps", "--channel", "staging"], "--channel は使えません"],
    ])("%j: 後ろの引数を値として読み飛ばさずに拒否する", (args, message) => {
      expect(() => parseArgs(["production", "--message", "m", ...args])).toThrow(message);
    });

    it("後ろの --rollout-percentage・--platform を値として読み飛ばさずに解釈する", () => {
      expect(
        parseArgs(["production", "--message", "m", "--source-maps", "--rollout-percentage", "10", "--platform", "ios"]),
      ).toMatchObject({
        rolloutPercentage: 10,
        platforms: ["ios"],
        easArgs: ["--message", "m", "--source-maps", "--rollout-percentage", "10"],
      });
    });

    it("値があれば一緒に渡し、末尾で値が無くても通す", () => {
      expect(parseArgs(["production", "--message", "m", "--source-maps", "inline"]).easArgs).toEqual([
        "--message",
        "m",
        "--source-maps",
        "inline",
      ]);
      expect(parseArgs(["production", "--message", "m", "--source-maps=false"]).easArgs).toEqual([
        "--message",
        "m",
        "--source-maps=false",
      ]);
      expect(parseArgs(["production", "--message", "m", "--source-maps"]).easArgs).toEqual([
        "--message",
        "m",
        "--source-maps",
      ]);
    });
  });

  it("--rollout-percentage は 1〜100 の整数だけ受け付け、eas に渡す", () => {
    expect(parseArgs(["production", "--message", "m", "--rollout-percentage", "10"])).toMatchObject({
      rolloutPercentage: 10,
      easArgs: ["--message", "m", "--rollout-percentage", "10"],
    });
    expect(parseArgs(["production", "--rollout-percentage=100"]).rolloutPercentage).toBe(100);
    for (const value of ["0", "101", "10%", "1.5", "abc"]) {
      expect(() => parseArgs(["production", "--rollout-percentage", value])).toThrow("1〜100 の整数");
    }
  });

  it("--source-ref は eas には渡さない", () => {
    expect(parseArgs(["production", "--message", "m", "--source-ref", "origin/hotfix/1.11.1"])).toMatchObject({
      sourceRef: "origin/hotfix/1.11.1",
      easArgs: ["--message", "m"],
    });
  });

  it("--platform に ios / android 以外を渡す・2回渡す・値が無いとエラーにする", () => {
    expect(() => parseArgs(["production", "--platform", "all"])).toThrow("--platform");
    expect(() => parseArgs(["production", "-p", "ios", "--platform=android"])).toThrow("1回だけ");
    expect(() => parseArgs(["production", "--message"])).toThrow("値がありません");
  });
});

// -----------------------------------------------------------------------------
// run(): 公開前のチェックと公開の流れ。eas・git・ファイルは偽物に差し替える
// -----------------------------------------------------------------------------

const SHA_A = "a".repeat(40);
const SHA_B = "b".repeat(40);
const KEY_OUTSIDE_REPO = "/secure/swimhub-ota/private-key.pem";

interface FakeState {
  head: string;
  refs: Record<string, string>;
  status: string;
  lockfile: Buffer | undefined;
  installedLockfile: Buffer | undefined;
  expoUpdatesInstalled: boolean;
  files: Set<string>;
  spawnResults: Array<{ status: number | null; error?: Error }>;
  /** eas を実行するたびに呼ぶ (公開の途中で HEAD を変えるなど) */
  onSpawn?: (platform: string) => void;
}

function createHarness(overrides: Partial<FakeState> = {}) {
  const state: FakeState = {
    head: SHA_A,
    refs: { "origin/main": SHA_A },
    status: "",
    lockfile: Buffer.from("lockfileVersion: '9.0'\n"),
    installedLockfile: Buffer.from("lockfileVersion: '9.0'\n"),
    expoUpdatesInstalled: true,
    files: new Set([CERT_PATH, KEY_OUTSIDE_REPO]),
    spawnResults: [],
    ...overrides,
  };
  const spawned: Array<{ command: string; args: string[]; env: Record<string, string> }> = [];
  const gitCalls: string[][] = [];
  const logs: string[] = [];
  const errors: string[] = [];

  const deps = {
    spawn: (command: string, args: string[], options: { env: Record<string, string> }) => {
      spawned.push({ command, args, env: options.env });
      state.onSpawn?.(args[args.indexOf("--platform") + 1] ?? "");
      return state.spawnResults.shift() ?? { status: 0 };
    },
    git: (args: string[]) => {
      gitCalls.push(args);
      if (args[0] === "status") return { status: 0, stdout: state.status };
      if (args[0] === "fetch") return { status: 0, stdout: "" };
      if (args[0] === "rev-parse") {
        const sha = args[1] === "HEAD" ? state.head : state.refs[args[1] ?? ""];
        return sha ? { status: 0, stdout: `${sha}\n` } : { status: 128, stdout: "", stderr: "unknown revision" };
      }
      throw new Error(`想定外の git: ${args.join(" ")}`);
    },
    readFile: (file: string) => {
      if (file === path.join(REPO_ROOT, "pnpm-lock.yaml")) return state.lockfile;
      if (file === path.join(REPO_ROOT, "node_modules", ".pnpm", "lock.yaml")) return state.installedLockfile;
      return undefined;
    },
    exists: (file: string) => state.files.has(file),
    resolveModule: () => (state.expoUpdatesInstalled ? "/node_modules/expo-updates/package.json" : undefined),
    readEasJson: () => easJson,
  };

  const exec = (argv: string[], env: Record<string, string> = { [PRIVATE_KEY_ENV]: KEY_OUTSIDE_REPO }) =>
    run({
      argv,
      env,
      // 偽物は spawnSync の戻り値の一部しか返さない (スクリプトが使うのは status・error・stdout だけ)
      deps: deps as unknown as NonNullable<Parameters<typeof run>[0]["deps"]>,
      mobileRoot: APP_ROOT,
      log: (message: string) => logs.push(message),
      error: (message: string) => errors.push(message),
    });

  return { state, spawned, gitCalls, logs, errors, exec, output: () => errors.join("\n") };
}

const publishedPlatforms = (spawned: Array<{ args: string[] }>) =>
  spawned.map(({ args }) => args[args.indexOf("--platform") + 1]);

describe("run: production の公開", () => {
  it("確認がすべて通れば iOS → Android の順に、署名して公開する", () => {
    const h = createHarness();
    expect(h.exec(["production", "--message", "m"])).toBe(0);

    expect(publishedPlatforms(h.spawned)).toEqual(["ios", "android"]);
    for (const { command, args, env } of h.spawned) {
      expect(command).toBe("eas");
      expect(args.slice(0, 1)).toEqual(["update"]);
      expect(args).toEqual(expect.arrayContaining(["--channel", "production", "--environment", "production"]));
      expect(args[args.indexOf("--private-key-path") + 1]).toBe(KEY_OUTSIDE_REPO);
      expect(env.EAS_BUILD_PLATFORM).toBe(args[args.indexOf("--platform") + 1]);
    }
    expect(h.gitCalls).toContainEqual(["fetch", "--quiet", "origin", "main"]);
  });

  it("未コミットの変更があれば何も公開しない", () => {
    const h = createHarness({ status: " M apps/mobile/App.tsx\n?? tmp.txt" });
    expect(h.exec(["production", "--message", "m"])).toBe(1);
    expect(h.spawned).toEqual([]);
    expect(h.output()).toContain("何も公開していません");
    expect(h.output()).toContain("未コミットの変更があります");
    expect(h.output()).toContain("apps/mobile/App.tsx");
  });

  it("HEAD が origin/main と違えば (fetch した後で比べる) 何も公開しない", () => {
    const h = createHarness({ refs: { "origin/main": SHA_B } });
    expect(h.exec(["production", "--message", "m"])).toBe(1);
    expect(h.spawned).toEqual([]);
    expect(h.output()).toContain("origin/main");
    const fetchIndex = h.gitCalls.findIndex((args) => args[0] === "fetch");
    const compareIndex = h.gitCalls.findIndex((args) => args[0] === "rev-parse" && args[1] === "origin/main");
    expect(fetchIndex).toBeGreaterThanOrEqual(0);
    expect(fetchIndex).toBeLessThan(compareIndex);
  });

  it("hotfix: --source-ref で指定したリモートのブランチと HEAD が同じなら公開する", () => {
    const h = createHarness({ refs: { "origin/main": SHA_B, "origin/hotfix/1.11.1": SHA_A } });
    expect(h.exec(["production", "--message", "m", "--source-ref", "origin/hotfix/1.11.1"])).toBe(0);
    expect(h.gitCalls).toContainEqual(["fetch", "--quiet", "origin", "hotfix/1.11.1"]);
    expect(h.spawned).toHaveLength(2);
  });

  it("--source-ref はリモート (origin/...) のブランチだけ受け付ける", () => {
    const h = createHarness({ refs: { "origin/main": SHA_A, "my-local": SHA_A } });
    expect(h.exec(["production", "--message", "m", "--source-ref", "my-local"])).toBe(1);
    expect(h.spawned).toEqual([]);
  });

  it("問題が複数あれば、最初の1件で止めずにまとめて表示する", () => {
    const h = createHarness({
      status: " M apps/mobile/App.tsx",
      refs: { "origin/main": SHA_B },
      installedLockfile: Buffer.from("old"),
      files: new Set(),
    });
    expect(h.exec(["production", "--message", "m"], {})).toBe(1);
    expect(h.spawned).toEqual([]);
    for (const expected of ["pnpm install --frozen-lockfile", "コード署名が必須", "未コミットの変更", "origin/main"]) {
      expect(h.output()).toContain(expected);
    }
  });

  it("証明書が無ければ (コード署名なしでは) 公開しない", () => {
    const h = createHarness({ files: new Set([KEY_OUTSIDE_REPO]) });
    expect(h.exec(["production", "--message", "m"])).toBe(1);
    expect(h.spawned).toEqual([]);
    expect(h.output()).toContain("コード署名が必須");
  });

  it("秘密鍵の場所 (環境変数) が無ければ公開しない", () => {
    const h = createHarness();
    expect(h.exec(["production", "--message", "m"], {})).toBe(1);
    expect(h.spawned).toEqual([]);
    expect(h.output()).toContain(PRIVATE_KEY_ENV);
  });

  it("秘密鍵のファイルが無い・リポジトリの中にあるときは公開しない (~/ は展開する)", () => {
    const missing = createHarness();
    expect(missing.exec(["production", "--message", "m"], { [PRIVATE_KEY_ENV]: "/nowhere/key.pem" })).toBe(1);
    expect(missing.output()).toContain("秘密鍵がありません");

    const home = createHarness({ files: new Set([CERT_PATH, path.join(os.homedir(), ".swimhub-ota-keys", "private-key.pem")]) });
    expect(home.exec(["production", "--message", "m"], { [PRIVATE_KEY_ENV]: "~/.swimhub-ota-keys/private-key.pem" })).toBe(0);
    expect(home.spawned[0]?.args).toContain(path.join(os.homedir(), ".swimhub-ota-keys", "private-key.pem"));

    const inRepo = path.join(APP_ROOT, "certs", "private-key.pem");
    const inside = createHarness({ files: new Set([CERT_PATH, inRepo]) });
    expect(inside.exec(["production", "--message", "m"], { [PRIVATE_KEY_ENV]: inRepo })).toBe(1);
    expect(inside.output()).toContain("リポジトリの中にあります");
    expect([...missing.spawned, ...inside.spawned]).toEqual([]);
  });

  it("iOS の公開後に HEAD が変わったら、Android は公開せずに止める", () => {
    const h = createHarness({
      onSpawn: (platform) => {
        if (platform === "ios") h.state.head = SHA_B;
      },
    });
    expect(h.exec(["production", "--message", "m"])).toBe(1);
    expect(publishedPlatforms(h.spawned)).toEqual(["ios"]);
    expect(h.output()).toContain("HEAD が");
    expect(h.output()).toContain("ios は公開済みです");
    expect(h.output()).toContain("--platform android");
  });

  it("iOS の公開後に作業ツリーが変わったら、Android は公開せずに止める", () => {
    const h = createHarness({
      onSpawn: () => {
        h.state.status = " M apps/mobile/App.tsx";
      },
    });
    expect(h.exec(["production", "--message", "m"])).toBe(1);
    expect(publishedPlatforms(h.spawned)).toEqual(["ios"]);
  });

  it("段階配信の割合を eas に渡し、広げ方を案内する", () => {
    const h = createHarness();
    expect(h.exec(["production", "--message", "m", "--rollout-percentage", "10"])).toBe(0);
    for (const { args } of h.spawned) {
      expect(args[args.indexOf("--rollout-percentage") + 1]).toBe("10");
    }
    expect(h.logs.join("\n")).toContain("10% に段階配信しました");
  });
});

describe("run: 全プロファイル共通の確認", () => {
  it("node_modules が lockfile と合っていなければ何も公開しない", () => {
    for (const profile of ["production", "preview"]) {
      const h = createHarness({ installedLockfile: Buffer.from("old") });
      expect(h.exec([profile, "--message", "m"])).toBe(1);
      expect(h.spawned).toEqual([]);
      expect(h.output()).toContain("pnpm install --frozen-lockfile");
    }
    const notInstalled = createHarness({ installedLockfile: undefined });
    expect(notInstalled.exec(["preview", "--message", "m"])).toBe(1);
  });

  it("expo-updates が node_modules に無ければ公開しない", () => {
    const h = createHarness({ expoUpdatesInstalled: false });
    expect(h.exec(["preview", "--message", "m"])).toBe(1);
    expect(h.spawned).toEqual([]);
  });

  it("--message が無ければ公開しない (プラットフォームごとに聞かれないように)", () => {
    const h = createHarness();
    expect(h.exec(["production"])).toBe(1);
    expect(h.spawned).toEqual([]);
    expect(h.output()).toContain("--message");
  });

  it("preview: git の確認はせず、証明書が無ければ署名せずに公開する", () => {
    const h = createHarness({ status: " M x", refs: {}, files: new Set() });
    expect(h.exec(["preview", "--message", "m"], {})).toBe(0);
    expect(h.gitCalls).toEqual([]);
    expect(publishedPlatforms(h.spawned)).toEqual(["ios", "android"]);
    expect(h.spawned[0]?.args).not.toContain("--private-key-path");
    expect(h.spawned[0]?.args).toEqual(expect.arrayContaining(["--channel", "preview"]));
  });

  it("preview でも、証明書があれば署名しない update は端末に拒否されるので秘密鍵を求める", () => {
    const h = createHarness();
    expect(h.exec(["preview", "--message", "m"], {})).toBe(1);
    expect(h.spawned).toEqual([]);
  });
});

describe("run: eas が失敗したとき", () => {
  it("1つ目で失敗しても「何も公開していません」とは言わず、確かめ方と再実行の仕方を案内する", () => {
    const h = createHarness({ spawnResults: [{ status: 1 }] });
    expect(h.exec(["production", "--message", "m"])).toBe(1);
    expect(publishedPlatforms(h.spawned)).toEqual(["ios"]);
    expect(h.output()).not.toContain("何も公開していません");
    expect(h.output()).toContain("ios が公開されたかどうか");
    expect(h.output()).toContain("eas update:list --branch production");
    // 両方を公開し直すコマンドと、ios が公開済みだったときに残りだけを公開するコマンド
    expect(h.output()).toContain('`pnpm ota:production --message "m"`');
    expect(h.output()).toContain('ios が公開済みだったときは `pnpm ota:production --message "m" --platform android`');
  });

  it("公開し直すコマンドは、--source-ref と --rollout-percentage を引き継ぐ", () => {
    const h = createHarness({
      refs: { "origin/hotfix/1.11.1": SHA_A },
      spawnResults: [{ status: 0 }, { status: 1 }],
    });
    const argv = ["production", "--message", "m", "--source-ref", "origin/hotfix/1.11.1", "--rollout-percentage", "5"];
    expect(h.exec(argv)).toBe(1);
    expect(h.output()).toContain(
      '`pnpm ota:production --message "m" --source-ref origin/hotfix/1.11.1 --rollout-percentage 5 --platform android`',
    );
  });

  it("2つ目で失敗したら、1つ目は公開済みと案内し、eas の終了コードで終わる", () => {
    const h = createHarness({ spawnResults: [{ status: 0 }, { status: 3 }] });
    expect(h.exec(["production", "--message", "m"])).toBe(3);
    expect(h.output()).toContain("ios は公開済みです");
    expect(h.output()).toContain("--platform android");
  });

  it("eas を起動できなかったときは、そのプラットフォームは公開していないと案内する", () => {
    const h = createHarness({ spawnResults: [{ status: null, error: new Error("spawn eas ENOENT") }] });
    expect(h.exec(["production", "--message", "m"])).toBe(1);
    expect(h.output()).toContain("eas を起動できませんでした");
    expect(h.output()).toContain("ios は公開していません");
  });
});

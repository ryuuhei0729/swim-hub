/**
 * `expo start --ios` の代わりに、Metro を起動して dev client を決まった iOS シミュレータで開く。
 *
 *   node scripts/start-ios.js --dev-client [--clear] [--port 8082]   (expo start の引数をそのまま渡す)
 *   IOS_SIMULATOR="iPad Pro 13-inch (M5)" pnpm ios                    (別の機種で開くとき)
 *
 * `expo start --ios` には機種を選ぶ手段が無く、起動中のシミュレータのうち `simctl list` の先頭
 * (iOS の版が古い順) で開く。iPhone 17 Pro (iOS 26.5) と iPhone 18 Pro Max (iOS 27.2) が両方
 * 起動していると 17 Pro に出ていた。3アプリの iOS の確認は iPhone 18 Pro Max に揃えている。
 */
const { execFileSync, spawn } = require("child_process");
const net = require("net");

const SCHEME = "swimhub";
const DEVICE = process.env.IOS_SIMULATOR || "iPhone 18 Pro Max";

const args = process.argv.slice(2);
const portIndex = args.findIndex((a) => a === "--port" || a === "-p");
const port = Number(portIndex >= 0 ? args[portIndex + 1] : 8081);

const simctl = (...a) => execFileSync("xcrun", ["simctl", ...a], { encoding: "utf8" });

function fail(message) {
  console.error(`start-ios: ${message}`);
  process.exit(1);
}

// 同じ名前が複数の iOS にあるときは新しい方を採る
function findDevice(name) {
  const { devices } = JSON.parse(simctl("list", "devices", "available", "-j"));
  const version = (runtime) => (runtime.match(/iOS-(\d+)-(\d+)/) || [0, 0, 0]).slice(1).map(Number);
  return Object.entries(devices)
    .filter(([runtime]) => runtime.includes(".iOS-"))
    .flatMap(([runtime, list]) => list.filter((d) => d.name === name).map((d) => ({ ...d, v: version(runtime) })))
    .sort((a, b) => b.v[0] - a.v[0] || b.v[1] - a.v[1])[0];
}

function portInUse(p) {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.once("error", () => resolve(true));
    server.once("listening", () => server.close(() => resolve(false)));
    server.listen(p);
  });
}

async function waitForMetro(child) {
  for (let i = 0; i < 120 && child.exitCode === null; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/status`);
      if ((await res.text()).includes("packager-status:running")) return true;
    } catch {
      // まだ起動していない
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  return false;
}

async function main() {
  const device = findDevice(DEVICE);
  if (!device) fail(`シミュレータ "${DEVICE}" が見つからない (xcrun simctl list devices available で確かめる)`);
  // 別の Metro が使っているポートで待つと、そちらにつないでしまう
  if (await portInUse(port)) {
    let free = port + 1;
    while (await portInUse(free)) free++;
    fail(`ポート ${port} は使用中。--port ${free} を付けて起動する`);
  }

  if (device.state !== "Booted") {
    simctl("boot", device.udid);
    simctl("bootstatus", device.udid);
  }

  // PATH の expo はグローバルの古い expo-cli のことがあるので、プロジェクトの expo の CLI を直接起動する
  const child = spawn(process.execPath, [require.resolve("expo/bin/cli", { paths: [process.cwd()] }), "start", ...args], { stdio: "inherit" });
  process.on("SIGINT", () => {}); // Ctrl-C は expo が受けて終わる。終わるのを待ってから抜ける
  child.on("exit", (code) => process.exit(code ?? 0));

  if (!(await waitForMetro(child))) return;
  const url = `${SCHEME}://expo-development-client/?url=${encodeURIComponent(`http://127.0.0.1:${port}`)}`;
  try {
    simctl("openurl", device.udid, url);
    console.log(`start-ios: ${device.name} (${device.udid}) で開いた`);
  } catch {
    console.error(`start-ios: ${device.name} に dev client が入っていない。pnpm ios:run でビルドして入れる`);
  }
}

main();

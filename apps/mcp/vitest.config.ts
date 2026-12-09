import path from "path";
import url from "url";
import { defineConfig } from "vitest/config";

const __dirname = path.dirname(url.fileURLToPath(import.meta.url));

// apps/mcp (Cloudflare Worker) の単体・統合テスト。
// Worker を Node の中で動かす: @cloudflare/workers-oauth-provider は `cloudflare:workers` の WorkerEntrypoint を
// import するので、テスト用の代役 (__tests__/fixtures/cloudflareWorkers.ts) に差し替える。
// 差し替えを依存パッケージの中にも効かせるため、そのパッケージは inline にする (外部化すると Node が直接読み、alias が効かない)。
export default defineConfig({
  test: {
    globals: true,
    environment: "node",
    clearMocks: true,
    include: ["**/*.{test,spec}.ts"],
    exclude: ["node_modules", "dist", ".wrangler"],
    // Worker は UTC で動く。開発機の JST のままだと「今日」のずれを見逃す (.claude/rules/typescript.md)
    env: { TZ: "UTC" },
    server: {
      deps: {
        inline: ["@cloudflare/workers-oauth-provider"],
      },
    },
  },
  resolve: {
    alias: {
      "cloudflare:workers": path.resolve(__dirname, "__tests__/fixtures/cloudflareWorkers.ts"),
      "@swim-hub/shared": path.resolve(__dirname, "../../packages/shared"),
      "@apps/shared": path.resolve(__dirname, "../../packages/shared"),
    },
  },
});

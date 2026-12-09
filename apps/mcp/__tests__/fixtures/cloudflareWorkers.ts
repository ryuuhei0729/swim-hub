// `cloudflare:workers` のテスト用の代役 (vitest.config.ts の alias で差し替える)。
// @cloudflare/workers-oauth-provider は WorkerEntrypoint を「handler がこのクラスを継承しているか」の判定にだけ使う。
// apps/mcp の handler は ExportedHandler ({ fetch }) なので、空のクラスで足りる。
export class WorkerEntrypoint<Env = unknown> {
  protected ctx: unknown;
  protected env: Env;
  constructor(ctx: unknown, env: Env) {
    this.ctx = ctx;
    this.env = env;
  }
}

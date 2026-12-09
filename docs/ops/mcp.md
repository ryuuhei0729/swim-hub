# MCP サーバ (apps/mcp) の運用

仕様は `docs/specs/mcp-server.md`。AI アプリ (Claude・ChatGPT) から利用者本人の SwimHub のデータを読む Cloudflare Worker (`swim-hub-mcp`、`mcp.swim-hub.app`)。PR1 の範囲は読み取りツール 7 本。

## 構成

| もの | 置き場所 |
|---|---|
| Worker | `apps/mcp` (web の Worker とは別) |
| OAuth のトークン・同意の状態 | Workers KV `OAUTH_KV` (本番と preview で別の namespace) |
| 本人確認 | Worker の `/authorize` (同意) → web の `/{locale}/mcp/authorize` (ログイン済みページ) → Worker の `/callback` |
| 受け渡しコード | `packages/shared/utils/mcpBridgeCode.ts`。`BRIDGE_SECRET` から HKDF で導いた鍵の AES-GCM で暗号化 (token_hash は URL に平文で出ず、Worker だけが取り出せる)・state に束縛・300 秒。1 回限りの保証は Worker の KV ではなく、(1) ライブラリの upstream トランザクション (state。`finishUpstream` が消費する) と (2) GoTrue の token_hash (`verifyOtp` で消費される) の2つ |
| ツール呼び出しログ | `mcp_tool_calls` (本文は保存しない。90 日で pg_cron が消す) |
| レート制限 | RPC `reserve_mcp_tool_call()` (1 分 30 回・1 日 500 回。日は日本時間の暦日) |

## Worker の secret (3 つだけ)

`wrangler secret put <名前>` で、本番は `--env` なし、preview は `--env preview` を付けて入れる。`service_role` は置かない。

| 名前 | 値 |
|---|---|
| `SUPABASE_URL` | Supabase プロジェクトの URL (本番は本番、preview は dev の DB) |
| `SUPABASE_ANON_KEY` | anon キー |
| `BRIDGE_SECRET` | web と共有する署名鍵。32 バイト以上のランダム値 (`openssl rand -base64 48`) |

vars (`wrangler.jsonc` に平文): `PUBLIC_ORIGIN`・`WEB_AUTHORIZE_URL`・`ACCESS_TTL_SECONDS`。

## web 側の設定

web の Worker に、同じ `BRIDGE_SECRET` を `MCP_BRIDGE_SECRET` として secret に入れる (暗号化の鍵の元なので、web と Worker で必ず同じ値)。`/mcp/authorize` は GET では確認画面 (「{メール} で AI 連携しますか？」) を出すだけで、「連携する」を押したときの Server Action だけが `generateLink` を呼ぶ。`MCP_CALLBACK_URL` は `apps/web/wrangler.jsonc` の vars (本番 `https://mcp.swim-hub.app/callback`、preview `https://mcp-dev.swim-hub.app/callback`)。`/mcp/authorize` が `SUPABASE_SERVICE_ROLE_KEY` で `auth.admin.generateLink` を呼ぶ (既存の secret)。

preview の `WEB_AUTHORIZE_URL` (`https://dev.swim-hub.app/mcp/authorize`) と `PUBLIC_ORIGIN` (`https://mcp-dev.swim-hub.app`) は仮の値。preview の web と MCP の実際のドメインに合わせて直す。

## KV namespace の作成とデプロイの有効化

本番は 2026-12-09 に作成済み (KV namespace `swim-hub-mcp-oauth`、カスタムドメイン `mcp.swim-hub.app` は `wrangler.jsonc` の `routes` でデプロイ時に割り当てる)。preview は使っておらず、id は仮の値 (`0000…0002`) のまま。preview を使うときは次の手順で作る。

1. namespace を作る

   ```bash
   cd apps/mcp
   pnpm exec wrangler kv namespace create swim-hub-mcp-oauth-preview   # preview。出た id を控える (「OAUTH_KV」という名前の別プロジェクトの namespace があるので、その名前は使わない)
   ```

2. `wrangler.jsonc` の `kv_namespaces` の id を、控えた値に差し替えてコミットする
3. secret を入れる (上の表)
4. カスタムドメインは `wrangler.jsonc` の `routes` (`custom_domain: true`) に書く (本番は `mcp.swim-hub.app`。preview は `routes: []` なので、使うときに足す)
5. CI の `deploy-mcp` (main への push) と `deploy-mcp-preview` (feature ブランチの手動実行) は、それぞれ対象の環境 (本番は top-level の `kv_namespaces`、preview は `env.preview` の `kv_namespaces`) の id だけを見る。その id が仮の値のあいだは、警告を出してデプロイを飛ばす。差し替えた後の最初の実行から実際にデプロイされる

## 手元で動かす

```bash
cd apps/mcp
pnpm test        # vitest。Node 20.19.5 か 22.16.0 (Node 22 が要る: supabase-js が WebSocket を使う)
pnpm dev         # wrangler dev (Node 22.12 以上)。.dev.vars に上の 3 つの secret と、ローカル用の vars を置く。
                 # --local-upstream を付けているのは、routes のカスタムドメイン (mcp.swim-hub.app) にホストが書き換えられて PUBLIC_ORIGIN と合わなくなるのを防ぐため
```

## 既知の挙動

- web・mobile のログアウト (既定の global) で、MCP の連携は切れる。次のツール呼び出しが 401 になり、AI アプリが再接続を求める
- 保護者アカウントは MCP を使えない。`/callback` で断り、その連携のために作った Supabase セッションを消す
- ツールを呼ぶたびに `getUser` で Supabase のセッションを確かめる。通信の一時失敗は 503 (再認可を求めない)
- レート制限の上限に達したツール呼び出しは、HTTP 200 のまま `isError: true`・`code: "rate_limited"`・`retry_at` を返す。予約の RPC に届かないときは 503 で、制限を通さない

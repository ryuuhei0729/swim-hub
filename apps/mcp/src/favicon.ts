import { SWIMHUB_ICON_DATA_URI } from "./brandIcon";

// ディレクトリ (Claude・ChatGPT など) はサーバーの URL のファビコンを表示に使う。
// 同意画面に埋め込んでいるアイコンを、そのまま PNG で返す
const PNG_BYTES = Uint8Array.from(atob(SWIMHUB_ICON_DATA_URI.slice(SWIMHUB_ICON_DATA_URI.indexOf(",") + 1)), (c) =>
  c.charCodeAt(0),
);

export const FAVICON_PATHS = new Set(["/favicon.ico", "/favicon.png", "/apple-touch-icon.png"]);

export function favicon(req: Request): Response {
  const headers = { "Content-Type": "image/png", "Cache-Control": "public, max-age=86400" };
  return new Response(req.method === "HEAD" ? null : PNG_BYTES, { headers });
}

/** トップ (/) は、ファビコンの在りかと説明ページへのリンクだけを持つ小さなページ */
export function home(): Response {
  const html =
    '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>SwimHub MCP server</title>' +
    '<link rel="icon" type="image/png" href="/favicon.png"></head>' +
    '<body><p>SwimHub MCP server. See <a href="https://swim-hub.app/en/ai">https://swim-hub.app/en/ai</a>.</p></body></html>';
  return new Response(html, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "public, max-age=3600" } });
}

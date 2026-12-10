import { SWIMHUB_ICON_DATA_URI } from "./brandIcon";
import type { Lang } from "./messages";

const ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (c) => ESCAPES[c] ?? c);
}

/**
 * Worker が出す画面 (同意画面・エラー画面) の枠。web のログイン画面と同じ見た目
 * (淡い青の背景・白い角丸のカード・SwimHub のアイコン・blue-600 のボタン) に揃える。
 * body はカードの中身 (見出し・説明の後に続く部分)。
 */
export function htmlPage(title: string, lead: string, body = "", lang: Lang = "ja"): string {
  return `<!doctype html>
<html lang="${lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)} | SwimHub</title>
<style>
*{box-sizing:border-box}
body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:48px 16px;background:oklch(97% 0.014 254.604);color:#111827;font-family:Inter,"Noto Sans JP","Hiragino Sans","Hiragino Kaku Gothic ProN",system-ui,-apple-system,sans-serif;line-height:1.6}
main{width:100%;max-width:28rem;background:#fff;border-radius:1rem;box-shadow:0 20px 25px -5px rgba(0,0,0,.1),0 8px 10px -6px rgba(0,0,0,.1);padding:2rem 1.75rem;display:flex;flex-direction:column;gap:1.25rem}
.brand{display:flex;flex-direction:column;align-items:center;gap:.75rem;text-align:center}
.brand img{width:56px;height:56px;border-radius:14px}
h1{margin:0;font-size:1.375rem;font-weight:800;letter-spacing:-.01em;text-wrap:balance}
.lead{margin:0;font-size:.875rem;color:#4b5563;overflow-wrap:anywhere}
.lead b{color:#111827;font-weight:600}
.perm{background:#f9fafb;border:1px solid #e5e7eb;border-radius:.75rem;padding:.875rem 1rem;display:flex;flex-direction:column;gap:.625rem}
.perm h2{margin:0;font-size:.75rem;letter-spacing:.04em;color:#6b7280;font-weight:600}
.perm ul{margin:0;padding:0;list-style:none;display:flex;flex-direction:column;gap:.5rem}
.perm li{display:flex;gap:.625rem;align-items:flex-start;font-size:.875rem}
.check{flex:none;width:18px;height:18px;margin-top:2px;border-radius:50%;background:oklch(93.2% 0.032 255.585);color:oklch(42.4% 0.199 265.638);display:grid;place-items:center;font-size:11px;font-weight:800}
.actions{display:flex;flex-direction:column;gap:.625rem}
button{width:100%;padding:.75rem 1rem;border-radius:.75rem;font:inherit;font-size:.9rem;font-weight:600;cursor:pointer;border:1px solid transparent;transition:background-color .15s}
button:focus-visible{outline:2px solid #3b82f6;outline-offset:2px}
.primary{background:oklch(54.6% 0.245 262.881);color:#fff;box-shadow:0 1px 2px rgba(0,0,0,.05)}
.primary:hover{background:oklch(48.8% 0.243 264.376)}
.ghost{background:transparent;border-color:#d1d5db;color:#6b7280;font-weight:500}
.ghost:hover{background:#f9fafb}
.meta{margin:0;font-size:.75rem;color:#6b7280;text-align:center}
.meta b{color:#4b5563;font-weight:600;overflow-wrap:anywhere}
</style>
</head>
<body><main>
<div class="brand"><img src="${SWIMHUB_ICON_DATA_URI}" alt="SwimHub" width="56" height="56"><h1>${escapeHtml(title)}</h1><p class="lead">${lead}</p></div>
${body}
</main></body>
</html>`;
}

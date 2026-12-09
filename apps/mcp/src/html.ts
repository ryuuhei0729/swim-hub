const ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (c) => ESCAPES[c] ?? c);
}

export function htmlPage(title: string, body: string): string {
  return `<!doctype html>
<html lang="ja">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)} | SwimHub</title>
<style>
body{font-family:system-ui,-apple-system,"Hiragino Sans",sans-serif;background:#f3f4f6;color:#1f2937;margin:0;padding:24px}
main{max-width:480px;margin:40px auto;background:#fff;border-radius:12px;padding:24px;box-shadow:0 1px 3px rgba(0,0,0,.1)}
h1{font-size:1.25rem;margin:0 0 16px}
ul{padding-left:1.25rem}
.host{font-weight:bold}
.actions{display:flex;gap:12px;margin-top:24px}
button{flex:1;padding:12px;border-radius:8px;border:1px solid #d1d5db;background:#fff;font-size:1rem;cursor:pointer}
button[value="approve"]{background:#2563eb;border-color:#2563eb;color:#fff}
</style>
</head>
<body><main>${body}</main></body>
</html>`;
}

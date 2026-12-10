/**
 * /ai (AI 連携の説明ページ) の本文。ja は日本語、それ以外の locale は英語 (規約・ポリシーと同じ方針)。
 * ツールの名前・種類は apps/mcp/src/tools/definitions.ts と揃える。
 */
export const MCP_URL = "https://mcp.swim-hub.app/mcp";

export type ToolKind = "read" | "write";

type Tool = { name: string; summary: string; kind: ToolKind };

export type AiPageCopy = {
  intro: string;
  canDoTitle: string;
  canDo: string[];
  connectTitle: string;
  connectIntro: string;
  claudeTitle: string;
  claudeSteps: string[];
  chatgptTitle: string;
  chatgptSteps: string[];
  otherTitle: string;
  otherLead: string;
  otherPrompt: string;
  connectNote: string;
  toolsTitle: string;
  toolsIntro: string;
  toolHeaders: { name: string; summary: string; kind: string };
  kindLabels: Record<ToolKind, string>;
  tools: Tool[];
  examplesTitle: string;
  examples: { title: string; prompt: string }[];
  dataTitle: string;
  dataItems: string[];
  privacyLinkPrefix: string;
  privacyLinkLabel: string;
  privacyLinkMiddle: string;
  termsLinkLabel: string;
  privacyLinkSuffix: string;
  limitsTitle: string;
  limits: string[];
  disconnectTitle: string;
  disconnectItems: string[];
  contactPrefix: string;
  contactLinkLabel: string;
  contactMiddle: string;
  supportLinkLabel: string;
  contactSuffix: string;
};

const JA: AiPageCopy = {
  intro:
    "SwimHub の AI 連携を使うと、Claude や ChatGPT などの AI アプリから、あなたの SwimHub の記録を読んだり、登録・修正・削除したりできます。連携はあなたが許可したときだけ始まります。",
  canDoTitle: "できること",
  canDo: [
    "ベストタイム、大会記録、練習、目標を AI に聞く（例: 100m Fr の推移を教えて）",
    "ホワイトボードの写真や大会の結果表から、練習や記録を登録する",
    "登録した記録や練習を、あとから直す・消す",
  ],
  connectTitle: "つなぎ方",
  connectIntro: `AI アプリには、次の接続先（MCP サーバ）を登録します: ${MCP_URL}`,
  claudeTitle: "Claude",
  claudeSteps: [
    "Claude の設定から、カスタムコネクタを追加する画面を開きます。",
    `接続先の URL に ${MCP_URL} を入れて追加します。`,
    "SwimHub のログイン画面が開くので、ログインして連携を許可します。",
  ],
  chatgptTitle: "ChatGPT",
  chatgptSteps: [
    "ChatGPT の設定から、アプリやコネクタを追加する画面を開きます（画面の名前は ChatGPT の更新で変わることがあります）。",
    `MCP サーバの URL に ${MCP_URL} を入れて追加します。`,
    "SwimHub のログイン画面が開くので、ログインして連携を許可します。",
  ],
  otherTitle: "そのほかの AI アプリ",
  otherLead:
    "お使いの AI アプリに次の文をそのまま入力すると、そのアプリでのつなぎ方を聞けます（AI の案内が誤っていることや、MCP サーバを追加できない AI アプリもあります）。",
  otherPrompt: `SwimHub の MCP サーバ ${MCP_URL} を、このアプリと連携させたいです。連携のしかたを教えてください。`,
  connectNote:
    "画面の名前や場所は、各 AI アプリの更新で変わることがあります。詳しくは各 AI アプリのヘルプをご覧ください。",
  toolsTitle: "使えるツール",
  toolsIntro:
    "AI アプリは、次のツールを使って SwimHub を操作します。AI アプリによっては、書き込みのツールを使う前にあなたへの確認が出ます。",
  toolHeaders: { name: "ツール", summary: "できること", kind: "種類" },
  kindLabels: { read: "読み取り", write: "書き込み" },
  tools: [
    { name: "list_my_records", summary: "大会記録を新しい順に一覧する（種目・水路・期間で絞れる）", kind: "read" },
    { name: "get_my_best_times", summary: "種目と水路ごとの自己ベストと、その達成日・大会名を見る", kind: "read" },
    { name: "get_event_progress", summary: "1つの種目のタイムの推移と、直近との差を見る", kind: "read" },
    { name: "list_my_practices", summary: "期間内の練習を一覧する", kind: "read" },
    { name: "get_my_practice", summary: "練習1件のメニューと各タイムを見る", kind: "read" },
    { name: "list_my_goals", summary: "目標の種目・目標タイム・現在のベスト・達成率を見る", kind: "read" },
    { name: "list_my_competitions", summary: "大会を、出場種目と結果つきで一覧する", kind: "read" },
    { name: "create_practice_log", summary: "練習1日分とそのメニューを登録する", kind: "write" },
    { name: "create_competition_result", summary: "大会の結果（種目ごとのタイムとラップ）を登録する", kind: "write" },
    { name: "update_my_record", summary: "大会の記録を直す", kind: "write" },
    { name: "update_my_competition", summary: "大会の名前・日付・場所・水路を直す", kind: "write" },
    { name: "update_my_practice", summary: "練習の日付・タイトル・場所・メモを直す", kind: "write" },
    { name: "update_my_practice_log", summary: "練習のメニュー1行を直す", kind: "write" },
    { name: "delete_my_record", summary: "大会の記録を1件削除する（元には戻せない）", kind: "write" },
    { name: "delete_my_practice", summary: "練習を1件、メニューとタイムも含めて削除する（元には戻せない）", kind: "write" },
  ],
  examplesTitle: "使い方の例",
  examples: [
    {
      title: "ホワイトボードの写真から練習を登録する",
      prompt: "「この写真の今日の練習メニューを、SwimHub に登録して。」",
    },
    {
      title: "大会の結果から記録を登録する",
      prompt: "「昨日の大会で、100m Fr が 55.12、200m Fr が 2:01.34 だった。SwimHub に登録して。」",
    },
    {
      title: "記録の一覧や推移を聞く",
      prompt: "「今年の 100m Fr の記録を一覧にして、推移を教えて。」",
    },
    {
      title: "登録した内容を直す・消す",
      prompt: "「さっき登録した 100m Fr のタイムを 55.21 に直して。」",
    },
  ],
  dataTitle: "データの扱い",
  dataItems: [
    "AI アプリに渡すのは、あなたの練習・大会の記録、ベストタイム、目標です。",
    "メールアドレス、生年月日、性別、チームの他のメンバーの記録やプロフィール、パスワードは渡しません。",
    "AI アプリの運営会社が受け取った情報の扱いは、各社の規約とプライバシーポリシーに従います。SwimHub は管理できません。",
    "連携のために暗号化した認証情報を保存します。アカウント設定の「AI と連携」から解除するとすぐに削除し、AI アプリの側で解除してそのアプリが SwimHub に知らせなかった場合は、最後に使ってから 30 日で失効します。",
    "ツール呼び出しの記録（利用者 ID・ツール名・連携先のアプリ名・成否とエラーの種類・処理時間・日時）を保存し、90 日で削除します。タイムやメモなどの内容は保存しません。",
  ],
  privacyLinkPrefix: "詳しくは",
  privacyLinkLabel: "プライバシーポリシー",
  privacyLinkMiddle: "と",
  termsLinkLabel: "利用規約",
  privacyLinkSuffix: "をご覧ください。",
  limitsTitle: "制限",
  limits: [
    "無料プランの上限は、アプリでの操作と同じです。",
    "呼び出しは 1 分あたり 30 回、1 日あたり 500 回までです。",
    "保護者アカウントと、生年月日から 13 歳未満と分かる利用者は、連携できません。",
    "登録・修正・削除の対象は、あなたの個人の練習・大会・記録です。チームの練習・大会・記録は、AI からは修正・削除できません。読み取りでは、あなたの記録があるチームの練習・大会も対象になりますが、他のメンバーの記録やプロフィールは返しません。",
    "Google カレンダーと連携している練習・大会そのもの（日付・タイトル・場所・水路など）は、AI からは修正できません。連携している練習の削除もできません。練習のメニューや、その大会の記録は直せます。変更は SwimHub のアプリから行ってください。",
    "AI はタイムや種目を読み違えることがあります。登録・修正・削除した内容は、SwimHub で確かめてください。",
  ],
  disconnectTitle: "連携の解除",
  disconnectItems: [
    "AI アプリの側で、SwimHub のコネクタを削除する（または接続を解除する）。SwimHub に知らせなかった場合は、最後に使ってから 30 日で失効します。",
    "SwimHub のアカウント設定の「AI と連携」から解除する（すぐに解除されます）。",
  ],
  contactPrefix: "ご不明な点は、",
  contactLinkLabel: "お問い合わせ",
  contactMiddle: "または",
  supportLinkLabel: "サポート",
  contactSuffix: "のページからご連絡ください。",
};

const EN: AiPageCopy = {
  intro:
    "With the SwimHub AI integration, AI apps such as Claude and ChatGPT can read your SwimHub records and add, change, or delete them for you. The integration starts only when you allow it.",
  canDoTitle: "What you can do",
  canDo: [
    "Ask the AI about your best times, competition records, practices, and goals (for example: show my 100m Fr progress)",
    "Add practices and records from a photo of a whiteboard or a competition results sheet",
    "Fix or delete records and practices you added earlier",
  ],
  connectTitle: "How to connect",
  connectIntro: `Register the following server address (MCP server) in your AI app: ${MCP_URL}`,
  claudeTitle: "Claude",
  claudeSteps: [
    "Open the screen for adding a custom connector in Claude's settings.",
    `Enter ${MCP_URL} as the server URL and add it.`,
    "A SwimHub sign-in screen opens. Sign in and allow the connection.",
  ],
  chatgptTitle: "ChatGPT",
  chatgptSteps: [
    "Open the screen for adding an app or connector in ChatGPT's settings (the name of this screen may change as ChatGPT is updated).",
    `Enter ${MCP_URL} as the MCP server URL and add it.`,
    "A SwimHub sign-in screen opens. Sign in and allow the connection.",
  ],
  otherTitle: "Other AI apps",
  otherLead:
    "Enter the following text in your AI app exactly as written to ask how to connect SwimHub in that app (the AI's answer may be inaccurate, and some AI apps cannot add MCP servers).",
  otherPrompt: `I want to connect the SwimHub MCP server ${MCP_URL} to this app. Please tell me how to connect it.`,
  connectNote:
    "Screen names and locations may change as each AI app is updated. See the help of each AI app for details.",
  toolsTitle: "Available tools",
  toolsIntro:
    "AI apps use the following tools to work with SwimHub. Depending on the AI app, you may be asked to confirm before a write tool is used.",
  toolHeaders: { name: "Tool", summary: "What it does", kind: "Type" },
  kindLabels: { read: "Read", write: "Write" },
  tools: [
    { name: "list_my_records", summary: "List your competition records, newest first (filter by event, pool, and period)", kind: "read" },
    { name: "get_my_best_times", summary: "See your best time for each event and pool, with the date and competition", kind: "read" },
    { name: "get_event_progress", summary: "See your times for one event over time, and the change from the previous one", kind: "read" },
    { name: "list_my_practices", summary: "List your practices in a period", kind: "read" },
    { name: "get_my_practice", summary: "See the sets and times of one practice", kind: "read" },
    { name: "list_my_goals", summary: "See your goals with target time, current best, and progress", kind: "read" },
    { name: "list_my_competitions", summary: "List your competitions with entered events and results", kind: "read" },
    { name: "create_practice_log", summary: "Add one day of practice with its sets", kind: "write" },
    { name: "create_competition_result", summary: "Add competition results (times and splits for each event)", kind: "write" },
    { name: "update_my_record", summary: "Edit a competition record", kind: "write" },
    { name: "update_my_competition", summary: "Edit a competition's name, date, place, and pool", kind: "write" },
    { name: "update_my_practice", summary: "Edit a practice's date, title, place, and note", kind: "write" },
    { name: "update_my_practice_log", summary: "Edit one line of a practice's sets", kind: "write" },
    { name: "delete_my_record", summary: "Delete one competition record (cannot be undone)", kind: "write" },
    { name: "delete_my_practice", summary: "Delete one practice including its sets and times (cannot be undone)", kind: "write" },
  ],
  examplesTitle: "Examples",
  examples: [
    {
      title: "Add a practice from a whiteboard photo",
      prompt: "“Add today's practice from this photo to SwimHub.”",
    },
    {
      title: "Add records from competition results",
      prompt: "“At yesterday's meet I swam 55.12 in the 100m Fr and 2:01.34 in the 200m Fr. Add them to SwimHub.”",
    },
    {
      title: "Ask for a list or progress of your records",
      prompt: "“List my 100m Fr records this year and show how they have progressed.”",
    },
    {
      title: "Fix or delete something you added",
      prompt: "“Change the 100m Fr time I just added to 55.21.”",
    },
  ],
  dataTitle: "How your data is handled",
  dataItems: [
    "What we pass to the AI app is your own practice and competition records, best times, and goals.",
    "We do not pass your email address, date of birth, gender, the records or profiles of other team members, or your password.",
    "How the company that operates the AI app handles the information it receives is governed by that company's terms and privacy policy. SwimHub cannot control it.",
    "We store encrypted credentials to keep the connection working. If you disconnect from \"AI connections\" in your SwimHub account settings, they are deleted immediately. If you disconnect from the AI app side and the app does not notify SwimHub, they expire 30 days after you last used the integration.",
    "We keep a log of tool calls (user ID, tool name, name of the AI app, success or failure and the type of error, processing time, and date and time) and delete it after 90 days. The content of your data, such as times and notes, is not stored in it.",
  ],
  privacyLinkPrefix: "See the ",
  privacyLinkLabel: "Privacy Policy",
  privacyLinkMiddle: " and the ",
  termsLinkLabel: "Terms of Service",
  privacyLinkSuffix: " for details.",
  limitsTitle: "Limits",
  limits: [
    "The limits of the free plan are the same as when you use the app.",
    "Calls are limited to 30 per minute and 500 per day.",
    "Guardian accounts, and users whose date of birth shows they are under 13, cannot connect.",
    "Adding, editing, and deleting apply to your own personal practices, competitions, and records. Team practices, competitions, and records cannot be edited or deleted through AI. For reading, team practices and competitions in which you have your own records are included, but the records and profiles of other members are not returned.",
    "Practices and competitions linked to Google Calendar cannot themselves be edited through AI (date, title, place, pool, and so on), and a linked practice cannot be deleted. The sets of a practice and the records of such a competition can still be edited. Please make those changes in the SwimHub app.",
    "AI may misread times and events. Please check in SwimHub anything that was added, changed, or deleted.",
  ],
  disconnectTitle: "Disconnecting",
  disconnectItems: [
    "In the AI app, remove the SwimHub connector (or disconnect it). If the app does not notify SwimHub, the connection expires 30 days after you last used it.",
    "In SwimHub, disconnect from \"AI connections\" in your account settings (it takes effect immediately).",
  ],
  contactPrefix: "If you have any questions, please reach out through the ",
  contactLinkLabel: "contact page",
  contactMiddle: " or the ",
  supportLinkLabel: "support page",
  contactSuffix: ".",
};

export function getAiPageCopy(locale: string): AiPageCopy {
  return locale === "ja" ? JA : EN;
}

/** Worker が返す画面 (同意画面・エラー画面) の言語。ツールの title・description・返す文は日本語のまま (対象外) */
export type Lang = "ja" | "en";

/** `Accept-Language` の一番目の言語が `ja` で始まれば ja、それ以外は en、ヘッダが無ければ ja */
export function langOf(req: Request): Lang {
  const header = req.headers.get("Accept-Language");
  const first = (header ?? "").split(",")[0]?.split(";")[0]?.trim().toLowerCase() ?? "";
  // ヘッダが無い・空なら ja。一番目の言語の主タグが ja (ja・ja-JP) なら ja、それ以外は en
  if (first === "") return "ja";
  return first === "ja" || first.startsWith("ja-") ? "ja" : "en";
}

type Messages = {
  pageTitle: string;
  consentTitle: string;
  invalidRequest: string;
  invalidCallback: string;
  unavailable: string;
  guardian: string;
  underage: string;
  consentLead: (clientName: string) => string;
  permHeading: string;
  permRead: string;
  permCreate: string;
  permUpdate: string;
  permDelete: string;
  approve: string;
  deny: string;
  consentMeta: (redirectHost: string) => string;
};

export const MESSAGES: Record<Lang, Messages> = {
  ja: {
    pageTitle: "AI との連携",
    consentTitle: "AI アプリとの連携",
    invalidRequest: "接続の要求が正しくないか、期限が切れています。AI アプリに戻って、もう一度つなぎ直してください。",
    invalidCallback: "接続の手続きが無効か、期限が切れています。AI アプリに戻って、もう一度つなぎ直してください。",
    unavailable: "SwimHub に接続できませんでした。しばらくしてから、AI アプリからもう一度つなぎ直してください。",
    guardian: "保護者アカウントでは AI 連携を使えません。",
    underage: "13歳未満の方は AI 連携を使えません。13歳の誕生日から使えるようになります。",
    consentLead: (name) => `<b>${name}</b> が、あなたの SwimHub のデータを使えるようにしようとしています。`,
    permHeading: "許可すると、できること",
    permRead: "読み取り: 記録・ベストタイム・練習・目標・大会を見る",
    permCreate: "作成: 練習ログ・大会の記録を登録する",
    permUpdate: "修正: 登録済みの記録・練習を直す",
    permDelete: "削除: 登録済みの記録・練習を消す",
    approve: "許可する",
    deny: "許可しない",
    consentMeta: (host) =>
      `許可したあとは <b>${host}</b> に戻ります。<br>連携の解除は、SwimHub のアカウント設定の「AI と連携」か、AI アプリの設定からできます。`,
  },
  en: {
    pageTitle: "AI connection",
    consentTitle: "Connect an AI app",
    invalidRequest: "The connection request is invalid or has expired. Go back to the AI app and connect again.",
    invalidCallback: "The connection step is invalid or has expired. Go back to the AI app and connect again.",
    unavailable: "Could not reach SwimHub. Please wait a moment, then connect again from the AI app.",
    guardian: "Guardian accounts cannot use the AI connection.",
    underage: "The AI connection is not available for users under 13. You can use it from your 13th birthday.",
    consentLead: (name) => `<b>${name}</b> is asking to access your SwimHub data.`,
    permHeading: "If you allow, it can",
    permRead: "Read: view your records, best times, practices, goals and competitions",
    permCreate: "Create: add practice logs and competition results",
    permUpdate: "Edit: change records and practices you have already saved",
    permDelete: "Delete: remove records and practices you have already saved",
    approve: "Allow",
    deny: "Don't allow",
    consentMeta: (host) =>
      `After you allow, you will be sent back to <b>${host}</b>.<br>You can disconnect at any time from "AI connections" in your SwimHub account settings, or from the AI app's settings.`,
  },
};

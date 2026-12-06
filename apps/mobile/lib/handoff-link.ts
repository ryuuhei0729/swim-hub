/** 他のアプリ (SwimHub Timer・スキャナー) から本体を開くリンクの種類 */
export type HandoffLinkKind = "timer-result" | "scanner-result";

export interface HandoffLink {
  kind: HandoffLinkKind;
  /** handoff の ID (小文字の UUID) */
  id: string;
}

const HANDOFF_LINK_PATTERN =
  /^swimhub:\/\/(timer-result|scanner-result)\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:[?#].*)?$/i;

/**
 * `swimhub://{kind}/{uuid}` の完全一致だけを受け付ける (クエリ・フラグメントは無視、UUID は小文字にする)。
 * `swimhub://auth/callback?...` や未知の kind は null。
 */
export function parseHandoffLink(url: string): HandoffLink | null {
  const match = HANDOFF_LINK_PATTERN.exec(url);
  if (!match) return null;
  return { kind: match[1] as HandoffLinkKind, id: match[2]!.toLowerCase() };
}

import { isValid, parseISO } from "date-fns";

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * トライアルの残り日数 (web のプラン画面と mobile の Paywall で共通)。
 *
 * 端数は切り上げる。最終日 (残り24時間未満) は「残り1日」で、期限を過ぎたら 0。
 * 以前は切り捨てだったため、まだトライアル中なのに最終日に「残り0日」と出ていた。
 * trialEnd が無い・読めないときは null。
 */
export function getTrialDaysRemaining(
  trialEnd: string | null | undefined,
  now: Date = new Date(),
): number | null {
  if (!trialEnd) return null;
  const end = parseISO(trialEnd);
  if (!isValid(end)) return null;
  const diff = end.getTime() - now.getTime();
  if (diff <= 0) return 0;
  return Math.ceil(diff / DAY_MS);
}

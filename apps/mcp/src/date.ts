import { format } from "date-fns";
import { toZonedTime } from "date-fns-tz";

/** 日本時間の今日 (yyyy-MM-dd)。Worker は UTC で動くので、`toISOString()` から切り出さない */
export function todayInTokyo(now: Date): string {
  return format(toZonedTime(now, "Asia/Tokyo"), "yyyy-MM-dd");
}

/**
 * 生年月日 (yyyy-MM-dd) から、日本時間の今日の時点で 13歳未満か。13歳の誕生日の当日から 13歳。
 * 2/29 生まれは、平年は 3/1 に歳を取る。読めない値は false (未入力と同じ扱いで通す)。
 */
export function isUnder13InTokyo(birthday: string, now: Date): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(birthday);
  if (!match) return false;
  const year = Number(match[1]) + 13;
  const [month, day] = [match[2], match[3]];
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  const thirteenth = month === "02" && day === "29" && !leap ? `${year}-03-01` : `${year}-${month}-${day}`;
  return todayInTokyo(now) < thirteenth;
}

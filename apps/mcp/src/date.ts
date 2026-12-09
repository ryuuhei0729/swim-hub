import { format } from "date-fns";
import { toZonedTime } from "date-fns-tz";

/** 日本時間の今日 (yyyy-MM-dd)。Worker は UTC で動くので、`toISOString()` から切り出さない */
export function todayInTokyo(now: Date): string {
  return format(toZonedTime(now, "Asia/Tokyo"), "yyyy-MM-dd");
}

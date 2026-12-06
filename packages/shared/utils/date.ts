// =============================================================================
// 日付計算ユーティリティ - Swim Hub共通パッケージ
// =============================================================================

import { addMonths, endOfMonth, format, isValid, parseISO, startOfMonth } from "date-fns";
import { de, enUS, ja, ko, zhCN } from "date-fns/locale";
import type { Locale } from "date-fns";

// =============================================================================
// ロケール
// =============================================================================

/** サポートロケール (i18next の言語コードと一致) */
export type SupportedLocale = "ja" | "en" | "zh" | "ko" | "de";

/** date-fns Locale オブジェクトのマップ。zh は簡体字 (zh-CN) を採用。 */
const DATE_FNS_LOCALES: Record<SupportedLocale, Locale> = {
  ja,
  en: enUS,
  zh: zhCN,
  ko,
  de,
};

// =============================================================================
// 日付フォーマット共通関数
// =============================================================================

/** フォーマットスタイル */
export type DateStyle =
  | "iso"
  | "short"
  | "shortWithWeekday"
  /** 日と曜日だけ (月の見出しの下に並べる一覧など) */
  | "dayWithWeekday"
  | "long"
  | "longWithWeekday"
  | "longPadded"
  | "numeric"
  | "yearMonth"
  /** 日の数字だけ (日付ブロックの大きな数字。例: 12) */
  | "dayNumber"
  /** 曜日の短い表記だけ (日付ブロックの数字の下。例: 木 / Thu) */
  | "weekdayShort"
  /** 月日を数字だけで短く (年をまたいで並ぶ一覧の日付ブロック。例: 12/2) */
  | "monthDayNumeric";

const DATE_PATTERNS: Record<DateStyle, Record<SupportedLocale, string>> = {
  iso: { ja: "yyyy-MM-dd", en: "yyyy-MM-dd", zh: "yyyy-MM-dd", ko: "yyyy-MM-dd", de: "yyyy-MM-dd" },
  short: { ja: "M月d日", en: "MMM d", zh: "M月d日", ko: "M월 d일", de: "d. MMM" },
  shortWithWeekday: {
    ja: "M月d日(E)",
    en: "EEE, MMM d",
    zh: "M月d日(E)",
    ko: "M월 d일 (E)",
    de: "EEE, d. MMM",
  },
  dayWithWeekday: { ja: "d日(E)", en: "EEE d", zh: "d日(E)", ko: "d일 (E)", de: "EEE, d." },
  long: {
    ja: "yyyy年M月d日",
    en: "MMM d, yyyy",
    zh: "yyyy年M月d日",
    ko: "yyyy년 M월 d일",
    de: "d. MMMM yyyy",
  },
  longWithWeekday: {
    ja: "yyyy年M月d日(E)",
    en: "EEE, MMM d, yyyy",
    zh: "yyyy年M月d日(E)",
    ko: "yyyy년 M월 d일 (E)",
    de: "EEE, d. MMMM yyyy",
  },
  longPadded: {
    ja: "yyyy年MM月dd日",
    en: "MMMM d, yyyy",
    zh: "yyyy年MM月dd日",
    ko: "yyyy년 MM월 dd일",
    de: "dd. MMMM yyyy",
  },
  numeric: { ja: "yyyy/MM/dd", en: "yyyy/MM/dd", zh: "yyyy/MM/dd", ko: "yyyy/MM/dd", de: "dd.MM.yyyy" },
  yearMonth: { ja: "yyyy年M月", en: "MMMM yyyy", zh: "yyyy年M月", ko: "yyyy년 M월", de: "MMMM yyyy" },
  dayNumber: { ja: "d", en: "d", zh: "d", ko: "d", de: "d" },
  weekdayShort: { ja: "E", en: "EEE", zh: "EEE", ko: "EEE", de: "EEE" },
  monthDayNumeric: { ja: "M/d", en: "M/d", zh: "M/d", ko: "M/d", de: "d.M." },
};

/**
 * 日付を指定されたスタイルでフォーマット
 * @param date 日付（文字列またはDate）
 * @param style フォーマットスタイル（デフォルト: 'short'）
 * @param locale ロケール（デフォルト: 'ja'）
 * @returns フォーマットされた日付文字列、無効な場合は '-'
 */
export function formatDate(
  date: string | Date | null | undefined,
  style: DateStyle = "short",
  locale: SupportedLocale = "ja",
): string {
  if (!date) return "-";

  const d = typeof date === "string" ? parseISO(date) : date;
  if (!isValid(d)) return "-";

  return format(d, DATE_PATTERNS[style][locale], { locale: DATE_FNS_LOCALES[locale] });
}

/**
 * 日付をISO形式（yyyy-MM-dd）に変換
 * @param date 日付
 * @returns ISO形式の日付文字列、無効な場合は空文字
 */
export function toISODateString(date: Date): string {
  if (!isValid(date)) return "";
  return format(date, "yyyy-MM-dd");
}

/**
 * 月を加算した新しいDateを返す（ミューテーションなし）
 */
export function addMonthsImmutable(date: Date, months: number): Date {
  return addMonths(date, months);
}

/** 日時フォーマットスタイル */
export type DateTimeStyle = "long" | "short" | "shortDate";

const DATETIME_PATTERNS: Record<DateTimeStyle, Record<SupportedLocale, string>> = {
  long: {
    ja: "yyyy年M月d日 HH:mm",
    en: "MMM d, yyyy HH:mm",
    zh: "yyyy年M月d日 HH:mm",
    ko: "yyyy년 M월 d일 HH:mm",
    de: "d. MMMM yyyy HH:mm",
  },
  short: { ja: "M/d HH:mm", en: "M/d HH:mm", zh: "M/d HH:mm", ko: "M/d HH:mm", de: "d.M. HH:mm" },
  shortDate: {
    ja: "M月d日 HH:mm",
    en: "MMM d HH:mm",
    zh: "M月d日 HH:mm",
    ko: "M월 d일 HH:mm",
    de: "d. MMM HH:mm",
  },
};

/**
 * 日時を指定されたスタイルでフォーマット（時刻含む）
 * @param date 日付（文字列またはDate）
 * @param style フォーマットスタイル（デフォルト: 'long'）
 * @param locale ロケール（デフォルト: 'ja'）
 * @returns フォーマットされた日時文字列、無効な場合は '-'
 */
export function formatDateTime(
  date: string | Date | null | undefined,
  style: DateTimeStyle = "long",
  locale: SupportedLocale = "ja",
): string {
  if (!date) return "-";

  const d = typeof date === "string" ? parseISO(date) : date;
  if (!isValid(d)) return "-";

  return format(d, DATETIME_PATTERNS[style][locale], { locale: DATE_FNS_LOCALES[locale] });
}

// =============================================================================
// isCompetitionDateInPast — 大会日の過去判定
// =============================================================================

/**
 * 大会日が過去かどうかを判定する純粋関数。
 *
 * - 過去 (date < today) → true
 * - 今日・未来・null・undefined・空文字・無効な日付 → false (今日はガードしない)
 *
 * 既存の `isEntryTabVisible` (未来のみ true) / `isDateTodayOrPast` (今日以前を
 * 過去扱い) はいずれも「今日は可・過去のみ不可」という要件を満たせないため、
 * 個別に新設する。
 *
 * @param date - ISO 8601 形式の日付文字列 (YYYY-MM-DD) または null/undefined
 */
export function isCompetitionDateInPast(date: string | null | undefined): boolean {
  if (!date) return false;
  const parsed = parseISO(date);
  if (!isValid(parsed)) return false;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  parsed.setHours(0, 0, 0, 0);
  return parsed < today;
}

/**
 * 大会が終わっているか (最終日が今日より前か)。目標一覧から外す判定に使う。
 * 複数日開催は終了日で判定する (開催中の2日目以降は false)。日付が無い・無効なら false。
 *
 * @param date - 大会開始日 (YYYY-MM-DD)
 * @param endDate - 大会終了日 (YYYY-MM-DD)。単日開催は null/undefined
 * @param today - 基準日 (YYYY-MM-DD)。省略時は端末の今日。サーバー描画とブラウザで
 *   今日がずれる画面では、ブラウザで決めた今日を渡す
 */
export function isCompetitionOver(
  date: string | null | undefined,
  endDate: string | null | undefined,
  today: string = toISODateString(new Date()),
): boolean {
  const lastDay = endDate || date;
  if (!lastDay) return false;
  const parsedLastDay = parseISO(lastDay);
  const parsedToday = parseISO(today);
  if (!isValid(parsedLastDay) || !isValid(parsedToday)) return false;
  return parsedLastDay < parsedToday;
}

/**
 * 日本の年度 (4/1 〜 翌3/31) を返す。1〜3月は前年の年度に属する。
 *
 * 4月以降ならその年、1〜3月なら前年。**単純に `getFullYear()` を使うと年度末の
 * 3ヶ月間だけ1年ズレる。**
 *
 * ⚠️ **この判定を各所で書き直さないこと。** 同じ 4/1 基準を
 * `./domesticRecords.ts` の `resolveAgeCategory` (年齢別記録の基準日) と
 * `./rankingEventAxis.ts` の年度選択肢が読んでおり、片方だけズラすと
 * 「ランキングの今年度」と「年齢区分の基準年度」が静かに食い違う。
 *
 * `getMonth()` はローカルタイムゾーンで解釈される。この関数は「ユーザーにとっての
 * 今が何年度か」を返すものなので、ローカル解釈が正しい (UTC で判定すると
 * JST の 4/1 09:00 未満が前年度になる)。
 *
 * @param today 基準となる「現在時刻」。省略時は `new Date()` (テスト容易化のため注入可能)
 */
export function resolveFiscalYear(today: Date = new Date()): number {
  // getMonth() は 0-indexed (3 = 4月)
  return today.getMonth() >= 3 ? today.getFullYear() : today.getFullYear() - 1;
}

/**
 * 指定された年月の開始日と終了日を'yyyy-MM-dd'形式の文字列で返す
 * @param year 年
 * @param month 月（1-12）
 * @returns 開始日と終了日の文字列のタプル [startDateStr, endDateStr]
 */
export function getMonthDateRange(year: number, month: number): [string, string] {
  // 月の開始日を計算（year, month-1でDateオブジェクトを作成）
  const monthStart = startOfMonth(new Date(year, month - 1, 1));
  // 月の終了日を計算
  const monthEnd = endOfMonth(new Date(year, month - 1, 1));

  // 'yyyy-MM-dd'形式にフォーマット
  const startDateStr = format(monthStart, "yyyy-MM-dd");
  const endDateStr = format(monthEnd, "yyyy-MM-dd");

  return [startDateStr, endDateStr];
}

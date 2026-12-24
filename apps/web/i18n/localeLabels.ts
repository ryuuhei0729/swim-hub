import type { Locale } from "./routing";

/** 言語の切り替えに出す名前。その言語での表記にする */
export const LOCALE_LABELS: readonly { code: Locale; label: string }[] = [
  { code: "ja", label: "日本語" },
  { code: "en", label: "English" },
  { code: "zh", label: "简体中文" },
  { code: "ko", label: "한국어" },
  { code: "de", label: "Deutsch" },
];

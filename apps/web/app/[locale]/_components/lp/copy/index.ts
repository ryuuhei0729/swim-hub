import { de } from "./de";
import { en } from "./en";
import { ja } from "./ja";
import { ko } from "./ko";
import type { LpCopy, LpLocale } from "./types";
import { zh } from "./zh";

export const LP_COPY: Record<LpLocale, LpCopy> = { ja, en, zh, ko, de };

/** 言語の値が想定外なら英語 (middleware と layout.tsx で弾くので、通常は起きない) */
export const lpCopy = (locale: string): LpCopy => LP_COPY[locale as LpLocale] ?? LP_COPY.en;
export type { Demo, LpCopy, LpLocale, Phrases } from "./types";

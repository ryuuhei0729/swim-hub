import de from "@apps/shared/messages/de.json";
import en from "@apps/shared/messages/en.json";
import ja from "@apps/shared/messages/ja.json";
import ko from "@apps/shared/messages/ko.json";
import zh from "@apps/shared/messages/zh.json";

import { LP_COPY, type LpLocale } from "@/app/[locale]/_components/lp/copy";
import { buildAppText } from "@/app/[locale]/_components/lp/copy/appText";
import { routing } from "@/i18n/routing";

/** LP のテストで使う、本物の翻訳から作った文言 */
const MESSAGES: Record<LpLocale, Record<string, unknown>> = { ja, en, zh, ko, de };

export const LOCALES = routing.locales;
export const messages = (locale: LpLocale) => MESSAGES[locale];
export const appText = (locale: LpLocale) => buildAppText(MESSAGES[locale], locale);
/** js/ に渡すもの (LpMount.tsx の LpText) */
export const lpText = (locale: LpLocale) => ({ app: appText(locale), demo: LP_COPY[locale].demo });

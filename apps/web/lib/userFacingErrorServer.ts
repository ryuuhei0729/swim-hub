import { getLocale, getTranslations } from "next-intl/server";
import {
  UserFacingError,
  isUserFacingErrorCode,
  toUserFacingMessage,
} from "@apps/shared/utils/userFacingError";

/**
 * サーバーアクション用の toUserFacingMessage。UserFacingError にコードがあれば、表示言語の
 * messages (errors.userFacing.<code>) から文言を引く。サーバーでは言語が呼び出しごとに違うため、
 * クライアントのような全体の登録 (configureUserFacingErrorMessage) は使えない。
 * 引き当てられなければ今までどおり toUserFacingMessage (message か fallback)。
 */
export async function toLocalizedUserFacingMessage(error: unknown, fallback: string): Promise<string> {
  if (error instanceof UserFacingError && isUserFacingErrorCode(error.code)) {
    const locale = await getLocale();
    const t = await getTranslations({ locale, namespace: "errors.userFacing" });
    if (t.has(error.code)) return t(error.code);
  }
  return toUserFacingMessage(error, fallback);
}

import type { TFunction } from "i18next";
import {
  DISPLAY_NAME_MAX_LENGTH,
  type DisplayNameInvalidReason,
} from "@swim-hub/shared/utils/validators";

/**
 * validateDisplayName が返した拒否理由を、画面に出す文言にする。
 * 新規登録・オンボーディング・プロフィール編集で同じ文言を使う。
 * 空のときの文言だけ画面ごとに違うので、キーを受け取る。
 */
export function displayNameErrorMessage(
  t: TFunction,
  reason: DisplayNameInvalidReason,
  emptyMessageKey: string,
): string {
  switch (reason) {
    case "empty":
      return t(emptyMessageKey);
    case "email":
      return t("onboarding.step2.validation.nameEmailFormat");
    case "tooLong":
      return t("onboarding.step2.validation.nameTooLong", { max: DISPLAY_NAME_MAX_LENGTH });
  }
}

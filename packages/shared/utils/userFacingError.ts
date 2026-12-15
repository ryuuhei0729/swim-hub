// =============================================================================
// ユーザー提示用エラー - Swim Hub 共通パッケージ
// =============================================================================

import { detectPlanLimitError, type PlanLimitKind } from "./planLimitError";

/**
 * ユーザーに表示してよいメッセージであることを型で表明するエラー。
 *
 * `@supabase/postgrest-js` の `PostgrestError` は `extends Error` であるため、
 * `error instanceof Error` では「i18n 済みでユーザー提示前提のメッセージ」と
 * 「テーブル名・カラム名・RLS ポリシー詳細を含む生の Postgres/RLS エラー」を
 * 区別できない。後者をそのままフォームに表示すると情報露出になる。
 *
 * ユーザーに見せてよいメッセージを投げる箇所は `Error` ではなくこのクラスを
 * 使うことで、UI 側は `instanceof UserFacingError` で安全に判定できる。
 */
export class UserFacingError extends Error {
  /**
   * 各言語の文言に引き当てるコード (messages の `errors.userFacing.<code>`)。
   * message は日本語の既定文言で、コードが無い・引き当てられないときに出す。
   */
  readonly code?: UserFacingErrorCode;

  constructor(message: string, code?: UserFacingErrorCode) {
    super(message);
    this.name = "UserFacingError";
    this.code = code;
  }
}

/** UserFacingError に持たせるコードの一覧 (messages の `errors.userFacing.<code>` に 5 言語ある) */
export const USER_FACING_ERROR_CODES = [
  // 参加 RPC (request_join_team) が返す code
  "authRequired",
  "invalidInviteCode",
  "alreadyMember",
  "alreadyPending",
  "joinFailed",
  "internalError",
  // 共有 API
  "teamAccessDenied",
  "adminRequired",
  "membershipNotFound",
  "onlyPendingCanBeApproved",
  "onlyPendingCanBeRejected",
  "announcementEndBeforeNow",
  "announcementEndBeforeStart",
  "announcementNotFound",
  "bulkRegisterPracticeFailed",
  "bulkRegisterCompetitionFailed",
] as const;

export type UserFacingErrorCode = (typeof USER_FACING_ERROR_CODES)[number];

/** 文字列が UserFacingError のコードか */
export function isUserFacingErrorCode(value: unknown): value is UserFacingErrorCode {
  return typeof value === "string" && (USER_FACING_ERROR_CODES as readonly string[]).includes(value);
}

/** コードに対応する messages のキー (web のサーバーアクションでも getTranslations で引ける) */
export function userFacingErrorMessageKey(code: UserFacingErrorCode): string {
  return `errors.userFacing.${code}`;
}

/** コードに対応する文言を返す関数 (null なら message を使う) */
export type UserFacingErrorMessageResolver = (code: UserFacingErrorCode) => string | null;

let userFacingMessageResolver: UserFacingErrorMessageResolver | null = null;

/** アプリ起動時 (web はロケールが決まった後) に、コード → 各言語の文言の引き当てを登録する */
export function configureUserFacingErrorMessage(
  resolver: UserFacingErrorMessageResolver | null,
): void {
  userFacingMessageResolver = resolver;
}

/**
 * catch した error からユーザー提示用メッセージを取り出す。
 *
 * `error instanceof UserFacingError` の場合のみそのメッセージを返す。
 * それ以外 (生の `PostgrestError` を含む通常の `Error` や未知の値) は
 * 詳細を一切表示せず `fallback` を返す。
 *
 * @param error - catch ブロックで受け取った値
 * @param fallback - ユーザー提示用メッセージが無い場合に表示する汎用メッセージ
 */
export function toUserFacingMessage(error: unknown, fallback: string): string {
  if (error instanceof UserFacingError) {
    if (error.code && userFacingMessageResolver) {
      const localized = userFacingMessageResolver(error.code);
      if (localized) return localized;
    }
    return error.message;
  }
  // DB が Free の件数上限で拒否したエラーは、アプリの上限メッセージにする (planLimitError.ts)
  const limitKind = planLimitMessageResolver ? detectPlanLimitError(error) : null;
  if (limitKind) {
    const limitMessage = planLimitMessageResolver?.(limitKind);
    if (limitMessage) return limitMessage;
  }
  const networkMessage = networkMessageResolver?.(error);
  if (networkMessage) return networkMessage;
  return fallback;
}

/**
 * 通信起因のエラーに対して表示する文言を返す関数。文言を返さない (null) ときは
 * 通常どおり fallback を使う。
 */
export type NetworkErrorMessageResolver = (error: unknown) => string | null;

let networkMessageResolver: NetworkErrorMessageResolver | null = null;

/**
 * 通信起因のエラーを「保存に失敗しました」のような汎用文言で済ませず、
 * 「通信できませんでした」と分かる文言に差し替えるための設定。
 *
 * 文言の翻訳やオフライン判定はアプリごとに持つため、共通パッケージは判定関数を
 * 受け取るだけにしている。アプリ起動時に1回呼ぶ (未設定なら従来どおり fallback)。
 */
export function configureNetworkErrorMessage(
  resolver: NetworkErrorMessageResolver | null,
): void {
  networkMessageResolver = resolver;
}

/** Free の件数上限のエラーに対して表示する文言を返す関数 (null なら fallback を使う) */
export type PlanLimitErrorMessageResolver = (kind: PlanLimitKind) => string | null;

let planLimitMessageResolver: PlanLimitErrorMessageResolver | null = null;

/**
 * DB のトリガが Free の件数上限 (練習タイム 18 件・スプリット 3 件) で拒否したとき、
 * toUserFacingMessage が汎用の「保存に失敗しました」ではなく上限の文言を返すようにする設定。
 * 判別は detectPlanLimitError (緩めの判定)。文言の翻訳はアプリごとに持つので、
 * アプリ起動時 (web はロケールが決まった後) に登録する。
 */
export function configurePlanLimitErrorMessage(
  resolver: PlanLimitErrorMessageResolver | null,
): void {
  planLimitMessageResolver = resolver;
}

// =============================================================================
// 入口・メール画面の文言キー (docs/specs/auth-entry.md「4. i18n」) の型
// =============================================================================
//
// web・mobile のテストは期待値を messages/*.json から取る。auth.entry.*・auth.emailAuth.* は
// Developer が足すまで JSON に無く、JSON から推論した型では参照が型エラーになる。
// Contract の11キーをここで型として足し、キーの綴りは型で守ったまま、実行時は JSON の実物を読む
// (キーが無ければ undefined を読んでテストが落ちる。値を補ったり既定値を入れたりはしない)。
// キーが JSON に入った後も、この型は JSON の型と矛盾しない。
// =============================================================================

export type AuthEntryKeys = {
  auth: {
    entry: {
      title: string;
      withApple: string;
      withGoogle: string;
      withEmail: string;
      crossAppNotice: string;
    };
    emailAuth: {
      title: string;
      tabLogin: string;
      tabSignup: string;
      submitLogin: string;
      submitSignup: string;
      backToLogin: string;
    };
  };
};

/** messages の JSON をそのまま返す (型だけ Contract のキーを足す) */
export function withAuthEntryKeys<T extends object>(messages: T): T & AuthEntryKeys {
  return messages as T & AuthEntryKeys;
}

/**
 * 入口を1画面にまとめたときに messages から消したキー (2026-12-11 の PM の裁定。
 * テスト以外からの参照がゼロであることを PM が確かめた)。
 * packages/shared/__tests__/i18n/authEntryMessages.test.ts が「5ロケールから消えている」ことを見る。
 */
export const REMOVED_AUTH_KEYS = [
  "auth.signup.title",
  "auth.signup.subtitle",
  "auth.signup.submitButton",
  "auth.signup.emailMethodTitle",
  "auth.signup.emailMethodButton",
  "auth.signup.welcomeTagline",
  "auth.signup.startButton",
  "auth.crossLink.noAccountPrompt",
  "auth.crossLink.signupLink",
  "auth.crossLink.haveAccountPrompt",
  "auth.crossLink.loginLink",
  "auth.switchToSignup",
  "auth.switchToSignin",
  "auth.googleSignup",
  "auth.appleSignup",
  "auth.signin.entrySubtitle",
  "auth.signin.emailMethodButton",
  // レビューで分かった、旧 /signup・旧 EmailSignInForm・旧 AuthForm だけが使っていたキー
  "auth.signup.continueWithEmail",
  "auth.signup.otherMethods",
  "auth.signin.emailPageSubtitle",
  "auth.signin.otherMethods",
  "auth.signin.subtitle",
  "auth.signin.submitButton",
  "auth.orSeparator",
  "auth.backToLogin",
] as const;

/**
 * 旧画面 (GetStarted・LoginMethod・旧 /signup・旧 EmailSignInForm) に出ていた ja の文言。
 * 「旧画面の題や行き来のリンクが新しい画面に出ない」ことを見るテストが使う。
 * キーは消したので messages から引かず、消す前の ja.json の値をそのまま書き写してある (2026-12-11 時点)。
 */
export const OLD_AUTH_WORDING_JA = {
  /** auth.signup.title (旧「アカウント作成」画面の題) */
  signupTitle: "アカウント作成",
  /** auth.signup.subtitle */
  signupSubtitle: "新しいアカウントを作成",
  /** auth.signup.emailMethodTitle (旧 SignupForm の題) */
  signupEmailMethodTitle: "メールで登録",
  /** auth.signup.emailMethodButton (旧 GetStarted のメールのボタン) */
  signupEmailMethodButton: "Emailで作成",
  /** auth.signup.welcomeTagline (旧 GetStarted のサブタイトル) */
  signupWelcomeTagline: "SwimHubを始めましょう",
  /** auth.signup.startButton (旧 Welcome の「さっそく始める」) */
  signupStartButton: "さっそく始める",
  /** auth.crossLink.noAccountPrompt */
  noAccountPrompt: "アカウントをお持ちでない方",
  /** auth.crossLink.haveAccountPrompt */
  haveAccountPrompt: "すでにアカウントをお持ちの方",
  /** auth.crossLink.signupLink (旧 LoginMethod の「新規登録」リンク) */
  crossLinkSignup: "新規登録",
  /** auth.switchToSignup (旧 web の誘導リンク) */
  switchToSignup: "アカウントをお持ちでない方はこちら",
  /** auth.switchToSignin */
  switchToSignin: "すでにアカウントをお持ちの方はこちら",
  /** auth.googleSignup */
  googleSignup: "Googleで新規登録",
  /** auth.appleSignup */
  appleSignup: "Appleで新規登録",
  /** auth.signin.emailMethodButton (旧 LoginMethod・旧 web 入口のメールのボタン) */
  signinEmailMethodButton: "Emailでログイン",
} as const;

/** 行き来のリンクの言い回し (「アカウントをお持ちでない方」「すでにアカウントをお持ちの方」とその「〜はこちら」) を広く拾う */
export const OLD_CROSS_LINK_PATTERN_JA = /アカウントをお持ち/;

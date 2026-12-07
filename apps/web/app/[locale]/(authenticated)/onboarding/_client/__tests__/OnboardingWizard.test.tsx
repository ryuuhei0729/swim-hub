/**
 * OnboardingWizard テスト
 *
 * Sprint Contract Issue #26 検証観点:
 *   [V-01] Step 1 (Welcome) が表示され、「始める」でStep 2に進む
 *   [V-02] Step 2 (Profile) の name フィールドに初期値(email由来の名前)がプリフィル表示される
 *   [V-03] Step 2 (Profile) の name が email 形式の場合、スキップ不可でステップを強制する
 *   [V-04] Step 2 (Profile) の name が email 形式以外はスキップ可能
 *   [V-05] Step 3 (BestTime) は「スキップ」でStep 4へ進める
 *   [V-06] Step 4 (Guide) の「完了」ボタンで onboarding_completed=true が DB に保存される
 *   [V-07] 完了後 /dashboard にリダイレクトされる
 *   [V-08] DB 保存失敗時にエラーメッセージが表示される
 *   [V-09] FormStepper が 4 ステップを正しく表示し、現在ステップを強調する
 *   [V-10] BulkBestTime に遷移する場合、return_to=onboarding のクエリパラメータが付与される
 *
 * テスト対象:
 *   apps/web/app/(authenticated)/onboarding/_client/OnboardingWizard.tsx (未実装)
 */

import { render as rtlRender, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect as _expect, expect, it, vi, beforeEach } from "vitest";
import { NextIntlClientProvider, type AbstractIntlMessages } from "next-intl";
import type { ReactElement } from "react";
import type { UserProfile } from "@apps/shared/types";
import messages from "@apps/shared/messages/ja.json";
import { UserFacingError } from "@swim-hub/shared/utils/userFacingError";

// OnboardingWizard 及び子コンポーネントは useTranslations を呼ぶため NextIntlClientProvider が必要
const render = (ui: ReactElement) =>
  rtlRender(
    <NextIntlClientProvider
      locale="ja"
      messages={messages as unknown as AbstractIntlMessages}
    >
      {ui}
    </NextIntlClientProvider>,
  );

// Next.js Router をモック
// 🔴 修正 (2026-08-30, PM 実測 by 全スイート実走): OnboardingWizard.tsx は項目4により
// useRouter を "next/navigation" ではなく "@/i18n/navigation" から取るようになった。
// "next/navigation" をモックしても intercept されず、実物の useRouter が
// AppRouterContext 無しで呼ばれて `invariant expected app router to be mounted` で
// クラッシュする (前スプリントで6ファイル分発生したのと同じパターン)。
// 26ファイルで確立済みのパターンに合わせ "@/i18n/navigation" をモックする。
const mockRouterPush = vi.fn();
const mockRouterReplace = vi.fn();
/**
 * 遷移先 (push と replace の両方)。入力途中は離脱確認の目印の履歴があるので、完了後の移動は
 * その目印を置き換える router.replace になる (useUnsavedChangesWarning の navigateAfterSave)
 */
const navigations = () =>
  [...mockRouterPush.mock.calls, ...mockRouterReplace.mock.calls].map((call) => call[0]);
vi.mock("@/i18n/navigation", () => ({
  useRouter: () => ({
    push: mockRouterPush,
    replace: mockRouterReplace,
    prefetch: vi.fn(),
  }),
}));

// useAuth をモック (updateProfile を含める)
const mockUpdateProfile = vi.fn();
vi.mock("@/contexts", () => ({
  useAuth: () => ({
    user: { id: "user-1", email: "test@example.com" },
    supabase: { auth: {}, from: vi.fn() },
    subscription: null,
    updateProfile: mockUpdateProfile,
  }),
}));

// AvatarUpload は画像アップロードロジックが重いのでモック化
vi.mock("@/components/profile/AvatarUpload", () => ({
  __esModule: true,
  default: () => null,
}));

// RecordAPI をモック (Step3BestTime が使う)
vi.mock("@apps/shared/api/records", () => ({
  RecordAPI: class {
    createBulkRecords = vi.fn().mockResolvedValue({ errors: [] });
  },
}));

import OnboardingWizard from "../OnboardingWizard";

describe("OnboardingWizard", () => {
  beforeEach(() => {
    mockUpdateProfile.mockResolvedValue({ error: null });
  });

  // ---------------------------------------------------------------------------
  // State lifting (ステップ遷移で入力が破棄されないこと)
  // ---------------------------------------------------------------------------
  describe("State lifting", () => {
    it("Step 2 で入力 → Step 3 に進む → Step 2 に戻る、でフォームの値が保持される", async () => {
      const user = userEvent.setup();
      render(<OnboardingWizard initialProfile={null} />);

      // Step 1: 「始める」で Step 2 へ
      await user.click(screen.getByRole("button", { name: "始める" }));

      // Step 2: 名前を入力
      const nameInput = await screen.findByLabelText(/名前/);
      await user.type(nameInput, "山田太郎");
      expect(nameInput).toHaveValue("山田太郎");

      // 自己紹介を入力 (任意)
      const bioInput = screen.getByLabelText(/自己紹介/);
      await user.type(bioInput, "水泳歴10年");

      // 「次へ」で Step 3 へ (updateProfile が呼ばれる)
      await user.click(screen.getByRole("button", { name: "次へ" }));
      await waitFor(() => {
        expect(mockUpdateProfile).toHaveBeenCalledTimes(1);
      });

      // Step 3 が表示されたことを確認
      await screen.findByRole("button", { name: /スキップして始める/ });

      // Step 3 の「戻る」で Step 2 に戻る
      await user.click(screen.getByRole("button", { name: "戻る" }));

      // 破棄されず山田太郎 / 水泳歴10年 が残っているべき
      const nameInputAfter = await screen.findByLabelText(/名前/);
      expect(nameInputAfter).toHaveValue("山田太郎");
      expect(screen.getByLabelText(/自己紹介/)).toHaveValue("水泳歴10年");
    });

    it("Step 3 でエントリー追加 → Step 2 に戻る → Step 3 に戻る、でエントリーが保持される", async () => {
      const user = userEvent.setup();
      render(
        <OnboardingWizard
          initialProfile={
            {
              id: "user-1",
              name: "山田太郎",
              gender: 0,
              birthday: null,
              bio: null,
              profile_image_path: null,
            } as UserProfile
          }
        />,
      );

      // Step 1 → Step 2 → Step 3
      await user.click(screen.getByRole("button", { name: "始める" }));
      await user.click(await screen.findByRole("button", { name: "次へ" }));

      // Step 3: 種目を追加 (エントリー追加すると「X を削除」の aria-label を持つボタンが出る)
      const styleSelect = await screen.findByRole("combobox");
      await user.selectOptions(styleSelect, "2"); // 50m 自由形

      // Step 3 に行が 1 件あることを確認 (削除ボタンの存在で検証)
      // ja ロケール + buildSwimStyleLabel → "50m自由形" (スペースなし・DB形式と一致)
      expect(screen.getByRole("button", { name: "50m自由形を削除" })).toBeInTheDocument();

      // Step 2 に戻る
      await user.click(screen.getByRole("button", { name: "戻る" }));
      await screen.findByLabelText(/名前/);

      // もう一度 Step 3 に進む
      await user.click(screen.getByRole("button", { name: "次へ" }));

      // エントリーが保持されているべき
      expect(
        await screen.findByRole("button", { name: "50m自由形を削除" }),
      ).toBeInTheDocument();
    });
  });

  // ---------------------------------------------------------------------------
  // 未保存変更ダイアログ (popstate)
  // ---------------------------------------------------------------------------
  describe("未保存変更の離脱ダイアログ", () => {
    it("dirty 状態でブラウザ戻るボタンを押すと確認ダイアログが表示される", async () => {
      const user = userEvent.setup();
      render(<OnboardingWizard initialProfile={null} />);

      // Step 1 → Step 2
      await user.click(screen.getByRole("button", { name: "始める" }));

      // Step 2 で入力して dirty に
      const nameInput = await screen.findByLabelText(/名前/);
      await user.type(nameInput, "あ");

      // dirty state が Wizard に伝搬し popstate listener が再登録されるのを待つ
      await waitFor(() => {
        expect(nameInput).toHaveValue("あ");
      });

      // popstate イベント発火 (ブラウザの戻るボタンをシミュレート)
      window.dispatchEvent(new PopStateEvent("popstate"));

      // ダイアログが表示される
      expect(await screen.findByText("入力内容が保存されていません")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "編集を続ける" })).toBeInTheDocument();
    });

    it("未入力 (dirty=false) では popstate でもダイアログは出ない", async () => {
      render(<OnboardingWizard initialProfile={null} />);
      // Step 1 は dirty ではない
      window.dispatchEvent(new PopStateEvent("popstate"));
      // waitFor で繰り返しチェックしダイアログが出現しないことを保証
      await waitFor(() => {
        expect(screen.queryByText("入力内容が保存されていません")).not.toBeInTheDocument();
      });
    });
  });

  // ---------------------------------------------------------------------------
  // Step 1: Welcome
  // ---------------------------------------------------------------------------
  describe("[V-01] Step1Welcome", () => {
    it.todo("ウェルカムメッセージとサービス概要が表示される");

    it.todo("「始める」ボタンをクリックするとStep 2 (Profile)に進む");

    it.todo("Step 1 表示中は FormStepper のステップ 1 が current になる");
  });

  // ---------------------------------------------------------------------------
  // Step 2: Profile
  // ---------------------------------------------------------------------------
  describe("[V-02] Step2Profile — name プリフィル", () => {
    it.todo("user.email が email 形式の場合、name フィールドは空で表示される");

    it.todo(
      "user の name が既に設定されている (email 形式でない) 場合、name フィールドにプリフィルされる",
    );
  });

  describe("[V-03] Step2Profile — email 形式ユーザーはスキップ不可", () => {
    it.todo(
      "name フィールドが email 形式のまま (変更なし) の場合、スキップボタンが表示されない or 無効化される",
    );

    it.todo("name フィールドが空の場合、次へボタンが無効化されエラーメッセージが表示される");
  });

  describe("[V-04] Step2Profile — email 形式以外はスキップ可能", () => {
    it.todo("name フィールドに email 形式でない値が入力された場合、スキップボタンが表示される");

    it.todo("スキップすると Step 3 に進む (name は変更なし)");
  });

  describe("[V-04a] Step2Profile — 入力と次へ", () => {
    it.todo("name フィールドに値を入力して「次へ」クリックで Step 3 に進む");

    it.todo("birthday (任意) を入力して次へ進んだとき、値がフォーム状態に保持される");

    it.todo("gender を選択して次へ進んだとき、値がフォーム状態に保持される");
  });

  // ---------------------------------------------------------------------------
  // Step 3: BestTime (3 ステップ構成)
  // ---------------------------------------------------------------------------
  describe("[V-05] Step3BestTime", () => {
    it.todo("「スキップして始める」ボタンで onboarding 完了 → /dashboard へ遷移する");
  });

  // ---------------------------------------------------------------------------
  // 完了処理 (updateProfile({ onboarding_completed: true }) 経由)
  // ---------------------------------------------------------------------------
  describe("[V-06] 完了処理", () => {
    it.todo("「スキップして始める」で updateProfile({ onboarding_completed: true }) が呼ばれる");

    it(
      "updateProfile 成功後に router.push('/dashboard') が呼ばれる " +
        "（人間の意図: push 先は locale なしの完全一致 '/dashboard' であること。" +
        "@/i18n/navigation の router は locale を自動で付与するため、呼び出し側が" +
        "locale を手動で埋め込むと二重 prefix になる。この非退行を固定する）",
      async () => {
        const user = userEvent.setup();
        // name が email 形式でない (プリフィル済み) プロフィールを使い、
        // Step2 のバリデーションに引っかからず「次へ」で Step 3 に進めるようにする
        // (他の記録保持テストと同じパターン)。
        render(
          <OnboardingWizard
            initialProfile={
              {
                id: "user-1",
                name: "山田太郎",
                gender: 0,
                birthday: null,
                bio: null,
                profile_image_path: null,
              } as UserProfile
            }
          />,
        );

        // Step 1 → Step 2 → Step 3
        await user.click(screen.getByRole("button", { name: "始める" }));
        await user.click(await screen.findByRole("button", { name: "次へ" }));

        // Step 3: 「スキップして始める」で完了処理 (updateProfile → router.push)
        const skipButton = await screen.findByRole("button", { name: /スキップして始める/ });
        await user.click(skipButton);

        await waitFor(() => {
          expect(mockUpdateProfile).toHaveBeenCalledWith({ onboarding_completed: true });
        });

        await waitFor(() => {
          expect(navigations()).toHaveLength(1);
        });
        expect(navigations()).toEqual(["/dashboard"]);
        // locale が手動で埋め込まれていないこと (二重 prefix 退行の検出)
        expect(navigations()).not.toContain("/ja/dashboard");
      },
    );
  });

  // ---------------------------------------------------------------------------
  // エラー系
  // ---------------------------------------------------------------------------
  describe("[V-08] DB 更新失敗時のエラーハンドリング", () => {
    // Step 1 → Step 2 → Step 3 (スキップボタンが表示されるところ) まで進める共通ヘルパー
    const advanceToStep3 = async (user: ReturnType<typeof userEvent.setup>) => {
      render(
        <OnboardingWizard
          initialProfile={
            {
              id: "user-1",
              name: "山田太郎",
              gender: 0,
              birthday: null,
              bio: null,
              profile_image_path: null,
            } as UserProfile
          }
        />,
      );
      await user.click(screen.getByRole("button", { name: "始める" }));
      await user.click(await screen.findByRole("button", { name: "次へ" }));
      return screen.findByRole("button", { name: /スキップして始める/ });
    };

    // 情報露出防止の対テスト (QA追加): OnboardingWizard.tsx の handleComplete は
    // `setCompleteError(toUserFacingMessage(err, t("completionFailed")))` で失敗を通知する。
    // updateProfile が返す/投げるエラーが生の Error か UserFacingError かで表示が
    // 変わることを対で検証する (実装が一律汎用文言に潰しているだけでないことの証明)。
    it(
      "updateProfile が生の Error (RLSポリシー詳細等) で失敗した場合、" +
        "汎用フォールバック文言 (completionFailed) が表示され、生のエラー文字列は表示されない",
      async () => {
        const user = userEvent.setup();
        const skipButton = await advanceToStep3(user);
        // Step2 の保存 (handleProfileSave) は成功させ、Step3 のスキップ (handleComplete)
        // だけを失敗させる (mockUpdateProfile は Step2/Step3 の両方から呼ばれるため)。
        mockUpdateProfile.mockRejectedValueOnce(
          new Error('relation "users" violates row-level security policy'),
        );

        await user.click(skipButton);

        const alert = await screen.findByRole("alert");
        expect(alert).toHaveTextContent("完了処理に失敗しました");
        expect(alert).not.toHaveTextContent("row-level security policy");
        expect(screen.queryByText(/row-level security policy/)).not.toBeInTheDocument();

        // エラー時は /dashboard への遷移が発生しない
        expect(navigations()).toEqual([]);
      },
    );

    it(
      "updateProfile が UserFacingError (i18n 済みメッセージ) で失敗した場合、" +
        "そのメッセージがそのまま表示される (対照実験)",
      async () => {
        const user = userEvent.setup();
        const skipButton = await advanceToStep3(user);
        mockUpdateProfile.mockRejectedValueOnce(
          new UserFacingError("テスト用の翻訳済みメッセージ"),
        );

        await user.click(skipButton);

        const alert = await screen.findByRole("alert");
        expect(alert).toHaveTextContent("テスト用の翻訳済みメッセージ");
        expect(navigations()).toEqual([]);
      },
    );

    it("エラー時に isSubmitted が false に戻り、再試行するとエラーが解消し /dashboard に遷移する", async () => {
      const user = userEvent.setup();
      const skipButton = await advanceToStep3(user);
      mockUpdateProfile.mockRejectedValueOnce(new Error("network down"));

      await user.click(skipButton);
      await screen.findByRole("alert");

      // 再試行: 2回目は成功させる
      mockUpdateProfile.mockResolvedValueOnce({ error: null });
      await user.click(screen.getByRole("button", { name: /スキップして始める/ }));

      await waitFor(() => {
        expect(navigations()).toContain("/dashboard");
      });
    });
  });

  // ---------------------------------------------------------------------------
  // FormStepper (3 ステップ)
  // ---------------------------------------------------------------------------
  describe("[V-09] FormStepper", () => {
    it.todo("3 ステップ (ようこそ / プロフィール / ベストタイム) が正しいラベルで表示される");

    it.todo("Step 1 → 2 → 3 と進むにつれ currentStep が更新される");
  });
});

// ---------------------------------------------------------------------------
// SwimHub Scanner の取り込み画面へ戻す (docs/specs/scanner-handoff.md W10、成功条件 43)
// 前提 (★ QA が決めた): OnboardingWizard の props に redirectTo?: string (onboarding/page.tsx が
// resolveSafeLocalRedirect を通して locale を剥がした値を渡す)。完了したらそこへ、無ければ従来どおり /dashboard
// ---------------------------------------------------------------------------
describe("OnboardingWizard — 完了後の行き先 redirectTo (scanner-handoff W10)", () => {
  const ID = "8f5b8c2e-1a2b-4c3d-9e8f-0123456789ab";
  const profile = {
    id: "user-1",
    name: "山田太郎",
    gender: 0,
    birthday: null,
    bio: null,
    profile_image_path: null,
  } as UserProfile;

  beforeEach(() => {
    mockUpdateProfile.mockResolvedValue({ error: null });
  });

  async function completeWith(props: { redirectTo?: string }) {
    const user = userEvent.setup();
    render(<OnboardingWizard initialProfile={profile} {...(props as Record<string, never>)} />);
    await user.click(screen.getByRole("button", { name: "始める" }));
    await user.click(await screen.findByRole("button", { name: "次へ" }));
    await user.click(await screen.findByRole("button", { name: /スキップして始める/ }));
    await waitFor(() => expect(mockUpdateProfile).toHaveBeenCalledWith({ onboarding_completed: true }));
    await waitFor(() => expect(navigations()).toHaveLength(1));
  }

  it("redirectTo があれば、完了後にそこへ移る (取り込み画面に戻る)", async () => {
    await completeWith({ redirectTo: `/scanner-import/${ID}` });
    expect(navigations()).toEqual([`/scanner-import/${ID}`]);
  });

  it("redirectTo が無ければ従来どおり /dashboard", async () => {
    await completeWith({});
    expect(navigations()).toEqual(["/dashboard"]);
  });
});

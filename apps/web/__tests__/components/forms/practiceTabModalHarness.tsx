// =============================================================================
// practiceTabModalHarness.tsx
// PracticeTabModal を render するテストの共通モック。
// =============================================================================
//
// このファイルを import するだけで、下記モジュールが vi.mock される。
// ファイルごとに差し替えたい値は `harness` のプロパティを書き換える。
//
//   @/contexts               useAuth → { subscription: null, supabase: harness.supabase }
//   @swim-hub/shared/hooks   テンプレート作成の mutateAsync (harness.createTemplate)、
//                            テンプレートの件数 (harness.templateCount)
//   PracticeLogTemplateSelectModal
//                            既定は何も描画しない (常時マウントされ next-intl の useRouter を呼ぶため、
//                            AppRouterContext の無い単体テストではクラッシュする)。
//                            harness.selectableTemplate を入れると、開いているときに
//                            「テンプレートを選ぶ」ボタンを出し、押すとそのテンプレートを選んで閉じる
//
// 場所の候補 (@apps/shared/api の PracticeAPI) や usePracticeLogForm の差し替えは、必要なファイルだけが
// 自分で vi.mock する (ハーネスの担当ではない)。
//
// 🚨 テストファイル側で上記モジュールを vi.mock し直してはいけない。ファイル側の vi.mock は巻き上げで
//    先に登録され、このファイルの import 時に上書きされて黙って無効になる
//    (__tests__/screenHarnesses.test.ts が検出する)。挙動を変えたいときは harness にプロパティを足す。
//
// PracticeTabModal は、このファイルより後に import する。

import { vi } from "vitest";

const harness = vi.hoisted(() => ({
  /** useAuth().supabase。既定は空オブジェクト (DB を読まないテスト用) */
  supabase: {} as unknown,
  /** useCreatePracticeLogTemplateMutation().mutateAsync */
  createTemplate: vi.fn(),
  /** 作成済みテンプレートの件数 (10 件上限の事前の知らせに使う) */
  templateCount: 0,
  /** テンプレート選択モーダルで選べるテンプレート。null なら選択モーダルは何も描画しない */
  selectableTemplate: null as unknown,
}));

vi.mock("@/contexts", () => ({
  useAuth: () => ({ subscription: null, supabase: harness.supabase }),
}));

vi.mock("@swim-hub/shared/hooks", () => ({
  useCreatePracticeLogTemplateMutation: () => ({ mutateAsync: harness.createTemplate, isPending: false }),
  usePracticeLogTemplateCountQuery: () => ({ data: harness.templateCount, isLoading: false }),
}));

vi.mock("@/components/practice-log-templates/PracticeLogTemplateSelectModal", () => ({
  PracticeLogTemplateSelectModal: ({
    isOpen,
    onSelect,
    onClose,
  }: {
    isOpen: boolean;
    onSelect: (template: unknown) => void;
    onClose: () => void;
  }) =>
    isOpen && harness.selectableTemplate ? (
      <button
        type="button"
        onClick={() => {
          onSelect(harness.selectableTemplate);
          onClose();
        }}
      >
        テンプレートを選ぶ
      </button>
    ) : null,
}));

export { harness };

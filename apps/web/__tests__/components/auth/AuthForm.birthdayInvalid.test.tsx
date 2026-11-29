/**
 * AuthForm: 生年月日にエラー (存在しない日付など) が出ている間は新規登録しない (#132)
 * 以前はエラーが出ていても登録が進み、生年月日なし (null) で登録されていた。
 * mobile の SignupForm と同じ仕様。BirthdayInput は本物を使う。
 */

import { fireEvent, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import ja from "@apps/shared/messages/ja.json";
import { AuthForm } from "@/components/auth/AuthForm";
import { useAuth } from "@/contexts";
import { buildAuthContext } from "../../utils/authContext";
import { renderWithI18n } from "../../utils/render";

vi.mock("@/contexts");
vi.mock("@/i18n/navigation");

async function fillRequired(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByTestId("signup-name-input"), "テストユーザー");
  await user.type(screen.getByTestId("email-input"), "new@example.com");
  await user.type(screen.getByTestId("password-input"), "Test1234!");
}

describe("AuthForm (signup): 生年月日のエラー", () => {
  it("存在しない日付 (2000/2/30) のエラーが出ている間は signUp を呼ばず、直せば登録できる", async () => {
    const signUp = vi.fn(async () => ({ data: null, error: null }));
    vi.mocked(useAuth).mockReturnValue(buildAuthContext({ signUp }));
    const user = userEvent.setup();
    renderWithI18n(<AuthForm mode="signup" />, { locale: "ja" });

    await fillRequired(user);
    await user.type(screen.getByRole("textbox", { name: "生年" }), "2000");
    await user.type(screen.getByRole("textbox", { name: "生月" }), "2");
    await user.type(screen.getByRole("textbox", { name: "生日" }), "30");
    expect(await screen.findByText(ja.common.birthdayInput.invalidDate)).toBeInTheDocument();

    fireEvent.submit(screen.getByTestId("auth-form"));

    expect(await screen.findByText(ja.auth.validation.birthdayInvalid)).toBeInTheDocument();
    expect(signUp).not.toHaveBeenCalled();

    const day = screen.getByRole("textbox", { name: "生日" });
    await user.clear(day);
    await user.type(day, "29");
    fireEvent.submit(screen.getByTestId("auth-form"));

    await waitFor(() =>
      expect(signUp).toHaveBeenCalledWith(
        "new@example.com",
        "Test1234!",
        "テストユーザー",
        0,
        "2000-02-29",
      ),
    );
  });
});

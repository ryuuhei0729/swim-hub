/**
 * プロフィール画像 — 削除の確認 (swimhub-tasks#130) と「保存」でのアップロード (swimhub-tasks#91)
 *
 * - 削除ボタンは確認を出し、キャンセルなら何も送らない (mobile の AvatarUpload と同じ)
 * - プロフィール編集では、トリミングを確定してもアップロードせずプレビューだけ差し替え、
 *   「更新」を押したときにアップロードして反映する。キャンセルならアップロードしない (mobile の ProfileEditModal と同じ)
 * - 保存済みの画像の削除も「更新」まで遅らせる (修正前はその場でサーバーから消え、キャンセルしても戻らなかった)
 * - 「更新」では名前などを先に保存し、画像はそのあとに反映する (修正前は画像が先で、名前などの保存に
 *   失敗すると画像だけ変わり、元に戻せなかった)
 */

import React from "react";
import { renderWithI18n as render, screen, waitFor } from "../../utils/render";
import userEvent from "@testing-library/user-event";
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";

vi.mock("@/contexts", () => ({
  useAuth: () => ({ user: { id: "user-1" } }),
}));

vi.mock("@/lib/image-url", () => ({
  getSignedImageUrl: vi.fn().mockResolvedValue("https://example.test/avatar.jpg"),
}));

// トリミング画面は「確定」ボタンだけのスタブにする (react-easy-crop は jsdom で動かない)
vi.mock("next/dynamic", () => ({
  __esModule: true,
  default: () =>
    function ImageCropModalStub({
      isOpen,
      onCropComplete,
    }: {
      isOpen: boolean;
      onCropComplete: (file: File) => void;
    }) {
      if (!isOpen) return null;
      return (
        <button
          type="button"
          onClick={() => onCropComplete(new File(["x"], "avatar.jpg", { type: "image/jpeg" }))}
        >
          crop-confirm
        </button>
      );
    },
}));

import AvatarUpload from "@/components/profile/AvatarUpload";
import ProfileEditModal from "@/components/profile/ProfileEditModal";

const fetchMock = vi.fn();
const originalCreateObjectURL = URL.createObjectURL;
const originalRevokeObjectURL = URL.revokeObjectURL;

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  URL.createObjectURL = vi.fn(() => "blob:preview");
  URL.revokeObjectURL = vi.fn();
});

afterEach(() => {
  vi.unstubAllGlobals();
  URL.createObjectURL = originalCreateObjectURL;
  URL.revokeObjectURL = originalRevokeObjectURL;
});

async function pickAndCrop(user: ReturnType<typeof userEvent.setup>) {
  const input = document.querySelector('input[type="file"]') as HTMLInputElement;
  await user.upload(input, new File(["x"], "photo.jpg", { type: "image/jpeg" }));
  await user.click(await screen.findByText("crop-confirm"));
}

describe("AvatarUpload — 削除の確認", () => {
  it("削除ボタンで確認を出し、キャンセルなら削除しない", async () => {
    const user = userEvent.setup();
    const onAvatarChange = vi.fn();
    render(
      <AvatarUpload currentAvatarUrl="user-1/a.jpg" userName="太郎" onAvatarChange={onAvatarChange} />,
    );

    await user.click(await screen.findByLabelText("アバターを削除"));
    expect(screen.getByText("プロフィール画像を削除しますか？")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "キャンセル" }));

    expect(fetchMock).not.toHaveBeenCalled();
    expect(onAvatarChange).not.toHaveBeenCalled();
  });

  it("確認で「削除」を選ぶと削除して onAvatarChange(null)", async () => {
    const user = userEvent.setup();
    const onAvatarChange = vi.fn();
    fetchMock.mockResolvedValue({ ok: true, json: () => Promise.resolve({ success: true }) });
    render(
      <AvatarUpload currentAvatarUrl="user-1/a.jpg" userName="太郎" onAvatarChange={onAvatarChange} />,
    );

    await user.click(await screen.findByLabelText("アバターを削除"));
    await user.click(screen.getByRole("button", { name: "削除" }));

    await waitFor(() => expect(onAvatarChange).toHaveBeenCalledWith(null));
    expect(fetchMock).toHaveBeenCalledWith("/api/storage/profile", { method: "DELETE" });
  });
});

describe("ProfileEditModal — 画像は「更新」でアップロードする", () => {
  const profile = { name: "太郎", profile_image_path: "user-1/a.jpg" };

  it("トリミングを確定してもアップロードせず、キャンセルしたら何も反映しない", async () => {
    const user = userEvent.setup();
    const onAvatarChange = vi.fn();
    const onClose = vi.fn();
    render(
      <ProfileEditModal
        isOpen
        onClose={onClose}
        profile={profile}
        onUpdate={vi.fn().mockResolvedValue(undefined)}
        onAvatarChange={onAvatarChange}
      />,
    );

    await pickAndCrop(user);
    expect(screen.getByAltText("プロフィール画像")).toHaveAttribute("src", "blob:preview");
    expect(fetchMock).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "キャンセル" }));
    expect(onClose).toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(onAvatarChange).not.toHaveBeenCalled();
  });

  it("「更新」でプロフィールを保存してから、アップロードして返ったパスを反映する", async () => {
    const user = userEvent.setup();
    const calls: string[] = [];
    const onAvatarChange = vi.fn(async (path: string | null) => {
      calls.push(`avatar:${path}`);
    });
    const onUpdate = vi.fn(async () => {
      calls.push("profile");
    });
    fetchMock.mockResolvedValue({ ok: true, json: () => Promise.resolve({ path: "user-1/new.jpg" }) });
    render(
      <ProfileEditModal
        isOpen
        onClose={vi.fn()}
        profile={profile}
        onUpdate={onUpdate}
        onAvatarChange={onAvatarChange}
      />,
    );

    await pickAndCrop(user);
    await user.click(screen.getByRole("button", { name: "更新" }));

    await waitFor(() => expect(onUpdate).toHaveBeenCalledTimes(1));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]![0]).toBe("/api/storage/profile");
    expect(calls).toEqual(["profile", "avatar:user-1/new.jpg"]);
  });

  it("名前などの保存に失敗したら、画像はアップロードも反映もしない", async () => {
    const user = userEvent.setup();
    const onAvatarChange = vi.fn();
    const onUpdate = vi.fn().mockRejectedValue(new Error("db"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    render(
      <ProfileEditModal
        isOpen
        onClose={vi.fn()}
        profile={profile}
        onUpdate={onUpdate}
        onAvatarChange={onAvatarChange}
      />,
    );

    await pickAndCrop(user);
    await user.click(screen.getByRole("button", { name: "更新" }));

    await waitFor(() => expect(onUpdate).toHaveBeenCalledTimes(1));
    expect(fetchMock).not.toHaveBeenCalled();
    expect(onAvatarChange).not.toHaveBeenCalled();
  });

  it("アップロードに失敗したらエラーを出し、画像は反映しない (モーダルは開いたまま)", async () => {
    const user = userEvent.setup();
    const onAvatarChange = vi.fn();
    const onUpdate = vi.fn();
    vi.spyOn(console, "error").mockImplementation(() => {});
    fetchMock.mockResolvedValue({ ok: false, json: () => Promise.resolve({ error: "raw" }) });
    render(
      <ProfileEditModal
        isOpen
        onClose={vi.fn()}
        profile={profile}
        onUpdate={onUpdate}
        onAvatarChange={onAvatarChange}
      />,
    );

    await pickAndCrop(user);
    await user.click(screen.getByRole("button", { name: "更新" }));

    expect(await screen.findByText("画像のアップロードに失敗しました")).toBeInTheDocument();
    expect(onAvatarChange).not.toHaveBeenCalled();
  });
});

describe("ProfileEditModal — 保存済みの画像の削除は「更新」まで反映しない", () => {
  const profile = { name: "太郎", profile_image_path: "user-1/a.jpg" };

  async function removeSaved(user: ReturnType<typeof userEvent.setup>) {
    await user.click(await screen.findByLabelText("アバターを削除"));
    await user.click(screen.getByRole("button", { name: "削除" }));
  }

  it("確認で「削除」を選んでも、サーバーには送らず表示だけ消える。キャンセルなら何も反映しない", async () => {
    const user = userEvent.setup();
    const onAvatarChange = vi.fn();
    const onClose = vi.fn();
    render(
      <ProfileEditModal
        isOpen
        onClose={onClose}
        profile={profile}
        onUpdate={vi.fn().mockResolvedValue(undefined)}
        onAvatarChange={onAvatarChange}
      />,
    );

    await removeSaved(user);
    expect(screen.queryByAltText("プロフィール画像")).not.toBeInTheDocument();
    expect(screen.getByTestId("avatar-pending-removal")).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "キャンセル" }));
    expect(onClose).toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(onAvatarChange).not.toHaveBeenCalled();
  });

  it("「更新」でプロフィールを保存してから画像を削除し、onAvatarChange(null)", async () => {
    const user = userEvent.setup();
    const calls: string[] = [];
    const onAvatarChange = vi.fn(async (path: string | null) => {
      calls.push(`avatar:${path}`);
    });
    const onUpdate = vi.fn(async () => {
      calls.push("profile");
    });
    fetchMock.mockResolvedValue({ ok: true, json: () => Promise.resolve({ success: true }) });
    render(
      <ProfileEditModal
        isOpen
        onClose={vi.fn()}
        profile={profile}
        onUpdate={onUpdate}
        onAvatarChange={onAvatarChange}
      />,
    );

    await removeSaved(user);
    await user.click(screen.getByRole("button", { name: "更新" }));

    await waitFor(() => expect(onAvatarChange).toHaveBeenCalledWith(null));
    expect(fetchMock).toHaveBeenCalledWith("/api/storage/profile", { method: "DELETE" });
    expect(calls).toEqual(["profile", "avatar:null"]);
  });

  it("削除を選んだあとに新しい画像を選んだら、削除はせずに新しい画像をアップロードする", async () => {
    const user = userEvent.setup();
    const onAvatarChange = vi.fn();
    fetchMock.mockResolvedValue({ ok: true, json: () => Promise.resolve({ path: "user-1/new.jpg" }) });
    render(
      <ProfileEditModal
        isOpen
        onClose={vi.fn()}
        profile={profile}
        onUpdate={vi.fn().mockResolvedValue(undefined)}
        onAvatarChange={onAvatarChange}
      />,
    );

    await removeSaved(user);
    await pickAndCrop(user);
    await user.click(screen.getByRole("button", { name: "更新" }));

    await waitFor(() => expect(onAvatarChange).toHaveBeenCalledWith("user-1/new.jpg"));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]![1]).toMatchObject({ method: "POST" });
  });
});

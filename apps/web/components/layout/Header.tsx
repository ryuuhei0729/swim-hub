"use client";

import React, { useState, useRef, useEffect, useMemo } from "react";
import Image from "next/image";
import { Link, useRouter } from "@/i18n/navigation";
import { useFullPageRouter } from "@/i18n/fullPageNavigation";
import { useTranslations } from "next-intl";
import { useAuth } from "@/contexts";
import { useUserQuery } from "@apps/shared/hooks";
import { useTeamsQuery } from "@apps/shared/hooks/queries/teams";
import Avatar from "@/components/ui/Avatar";
import ConfirmDialog from "@/components/ui/ConfirmDialog";
import LanguageSwitcher from "@/components/ui/LanguageSwitcher";
import HeaderNotices from "./HeaderNotices";
import {
  Bars3Icon,
  ChevronDownIcon,
  ArrowRightOnRectangleIcon,
  UserIcon,
} from "@heroicons/react/24/outline";

interface HeaderProps {
  onMenuClick: () => void;
}

export default function Header({ onMenuClick }: HeaderProps) {
  const { user, supabase, signOut } = useAuth();
  const { profile } = useUserQuery(supabase, { userId: user?.id });
  // お知らせ (ベル) 用の所属チーム。チーム画面と同じキャッシュを使う
  const { teams: myTeams } = useTeamsQuery(supabase, { enableRealtime: false });
  const noticeTeams = useMemo(() => myTeams.map((m) => ({ ...m, team: m.teams })), [myTeams]);
  const router = useRouter();
  // ログアウト後はページを読み直す (このユーザーの画面のキャッシュを残さない)
  const fullPageRouter = useFullPageRouter();
  const tNav = useTranslations("nav");
  const tCommon = useTranslations("common");
  const tAuth = useTranslations("auth");
  const [isUserMenuOpen, setIsUserMenuOpen] = useState(false);
  const [isLogoutDialogOpen, setIsLogoutDialogOpen] = useState(false);
  const userMenuRef = useRef<HTMLDivElement>(null);

  const handleLogout = async () => {
    const { error } = await signOut({ leavingPage: true });
    setIsLogoutDialogOpen(false);
    if (error) {
      console.error("ログアウトエラー:", error);
      return;
    }
    // ログアウトしたら LP (トップ) へ
    fullPageRouter.replace("/");
  };

  const displayName = profile?.name || user?.email?.split("@")[0] || tCommon("user");

  const handleAccountClick = () => {
    router.push("/account");
    setIsUserMenuOpen(false);
  };

  // ユーザーメニューの外側クリックで閉じる
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (userMenuRef.current && !userMenuRef.current.contains(event.target as Node)) {
        setIsUserMenuOpen(false);
      }
    };

    document.addEventListener("mousedown", handleClickOutside, { passive: true });
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
    };
  }, []);

  return (
    <header className="bg-white shadow-sm border-b border-gray-200 fixed top-0 left-0 right-0 z-40">
      <div className="flex items-center justify-between px-2 py-2 sm:px-4 sm:py-3 lg:pl-4 lg:pr-8">
        {/* 左側：ロゴ（+ デスクトップ用メニューボタン） */}
        <div className="flex items-center">
          {/* デスクトップ用メニューボタン（lg以上では非表示だが、lg未満のタブレットで使う） */}
          <button
            type="button"
            className="hidden sm:inline-flex lg:hidden items-center justify-center p-2 rounded-md text-gray-400 hover:text-gray-500 hover:bg-gray-100 focus:outline-none focus:ring-2 focus:ring-inset focus:ring-primary-500 transition-colors duration-200"
            onClick={onMenuClick}
          >
            <span className="sr-only">{tNav("openMenu")}</span>
            <Bars3Icon className="h-6 w-6" aria-hidden="true" />
          </button>

          {/* ロゴ・タイトル */}
          <div className="flex items-center ml-2 sm:ml-4 lg:ml-4">
            <Link
              href="/dashboard"
              className="flex items-center hover:opacity-80 transition-opacity"
            >
              <div className="w-10 h-10 flex items-center justify-center mr-2">
                <Image
                  src="/favicon.png"
                  alt="SwimHub"
                  width={40}
                  height={40}
                  className="w-full h-full object-contain"
                />
              </div>
              <div>
                <h1 className="text-lg font-bold text-gray-900 sm:text-2xl font-(family-name:--font-chakra-petch)">SwimHub</h1>
              </div>
            </Link>
          </div>
        </div>

        {/* 右側：スマホはハンバーガー（メニュー統合）、デスクトップはプロフィール */}
        <div className="flex items-center space-x-2">
          {/* お知らせ (ベル)。スマホ・PC 共通 (2026-12-06 にダッシュボードのカードから移した) */}
          <HeaderNotices teams={noticeTeams} />

          {/* スマホ用：アカウント画面への入口 (アバター) */}
          <Link
            href="/account"
            className="sm:hidden inline-flex items-center justify-center rounded-full focus:outline-none focus:ring-2 focus:ring-primary-500"
            aria-label={tNav("account")}
            data-testid="header-account-link"
          >
            <Avatar
              avatarUrl={profile?.profile_image_path || null}
              userName={displayName}
              size="sm"
            />
          </Link>

          {/* スマホ用：ハンバーガーメニューボタン（右側） */}
          <button
            type="button"
            className="sm:hidden inline-flex items-center justify-center p-2 rounded-md text-gray-400 hover:text-gray-500 hover:bg-gray-100 transition-colors duration-200"
            onClick={onMenuClick}
          >
            <span className="sr-only">{tNav("openMenu")}</span>
            <Bars3Icon className="h-6 w-6" aria-hidden="true" />
          </button>

          {/* デスクトップ用：言語切り替え */}
          <div className="hidden sm:block">
            <LanguageSwitcher />
          </div>

          {/* デスクトップ用：ユーザー情報ドロップダウン */}
          <div className="hidden sm:block relative" ref={userMenuRef}>
            <button
              type="button"
              className="flex items-center space-x-2 p-2 text-sm rounded-full hover:bg-gray-100 focus:outline-none focus:ring-2 focus:ring-primary-500 transition-colors duration-200"
              onClick={() => setIsUserMenuOpen(!isUserMenuOpen)}
            >
              <div className="hidden sm:block text-right">
                <div className="text-sm font-medium text-gray-900 truncate max-w-24 sm:max-w-32">
                  {displayName}
                </div>
              </div>
              <div className="relative">
                <Avatar
                  avatarUrl={profile?.profile_image_path || null}
                  userName={displayName}
                  size="md"
                />
              </div>
              <ChevronDownIcon
                className={`h-4 w-4 text-gray-400 transition-transform duration-200 ${
                  isUserMenuOpen ? "rotate-180" : ""
                }`}
              />
            </button>

            {/* ドロップダウンメニュー */}
            {isUserMenuOpen && (
              <div className="absolute right-0 mt-2 w-56 rounded-md shadow-lg bg-white ring-1 ring-black ring-opacity-5 divide-y divide-gray-100 focus:outline-none z-50">
                <div className="px-4 py-3">
                  <p className="text-sm font-medium text-gray-900 truncate">
                    {displayName}
                  </p>
                  <p className="text-sm text-gray-500 truncate">{user?.email}</p>
                </div>
                <div className="py-1">
                  <button
                    onClick={handleAccountClick}
                    className="group flex items-center w-full px-4 py-2 text-sm text-gray-700 hover:bg-gray-100 transition-colors duration-200"
                    data-testid="header-account-menu-item"
                  >
                    <UserIcon className="mr-3 h-4 w-4 text-gray-400 group-hover:text-gray-500" />
                    {tNav("account")}
                  </button>
                </div>
                <div className="py-1">
                  <button
                    data-testid="logout-button"
                    onClick={() => {
                      setIsUserMenuOpen(false);
                      setIsLogoutDialogOpen(true);
                    }}
                    className="group flex items-center w-full px-4 py-2 text-sm text-gray-700 hover:bg-gray-100 transition-colors duration-200"
                  >
                    <ArrowRightOnRectangleIcon className="mr-3 h-4 w-4 text-gray-400 group-hover:text-gray-500" />
                    {tNav("logout")}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      <ConfirmDialog
        isOpen={isLogoutDialogOpen}
        variant="danger"
        title={tNav("logout")}
        message={tAuth("logoutConfirmMessage")}
        confirmLabel={tNav("logout")}
        cancelLabel={tCommon("cancel")}
        onConfirm={handleLogout}
        onCancel={() => setIsLogoutDialogOpen(false)}
      />
    </header>
  );
}

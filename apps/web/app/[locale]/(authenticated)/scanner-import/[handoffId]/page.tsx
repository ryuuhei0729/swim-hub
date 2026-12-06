import React from "react";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { createAuthenticatedServerClient, getServerUser } from "@/lib/supabase-server-auth";
import {
  isScannerHandoffId,
  parseScannerHandoffPayload,
  SCANNER_HANDOFF_STATUS_MESSAGE_KEYS,
  toScannerHandoffStatus,
} from "@swim-hub/shared/utils/scannerHandoff";
import OtherAccountNotice from "./_client/OtherAccountNotice";
import ScannerImportClient from "./_client/ScannerImportClient";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "scannerHandoff" });
  return { title: `${t("pageTitle")} | SwimHub` };
}

function Notice({ children }: { children: React.ReactNode }) {
  return (
    <div className="mx-auto max-w-2xl p-4 sm:p-6">
      <div className="rounded-lg bg-white p-6 shadow text-gray-800" role="alert">
        {children}
      </div>
    </div>
  );
}

/**
 * SwimHub Scanner の解析結果の取り込み画面 (Server Component)。
 * 状態 RPC が ok のときだけ行を読む (ok 以外は中身を読まず、状態ごとの文言を出す)。
 * Web ではチームの練習記録への取り込みだけ (個人の練習へはアプリから)。
 */
export default async function ScannerImportPage({
  params,
}: {
  params: Promise<{ locale: string; handoffId: string }>;
}) {
  const { locale, handoffId } = await params;
  const t = await getTranslations({ locale, namespace: "scannerHandoff" });

  if (!isScannerHandoffId(handoffId)) {
    return <Notice>{t(SCANNER_HANDOFF_STATUS_MESSAGE_KEYS.not_found)}</Notice>;
  }

  const [supabase, user] = await Promise.all([createAuthenticatedServerClient(), getServerUser()]);
  if (!user) {
    return <Notice>{t("loadFailed")}</Notice>;
  }

  const { data: rawStatus, error: statusError } = await supabase.rpc("get_scanner_handoff_status", {
    p_id: handoffId,
  });
  const status = toScannerHandoffStatus(rawStatus);
  if (statusError || !status) {
    console.error("解析結果の状態の取得に失敗しました:", statusError ?? rawStatus);
    return <Notice>{t("loadFailed")}</Notice>;
  }

  if (status === "other_account") {
    return (
      <Notice>
        <OtherAccountNotice
          message={t(SCANNER_HANDOFF_STATUS_MESSAGE_KEYS.other_account)}
          email={user.email ?? ""}
          handoffPath={`/${locale}/scanner-import/${handoffId}`}
        />
      </Notice>
    );
  }
  if (status !== "ok") {
    return <Notice>{t(SCANNER_HANDOFF_STATUS_MESSAGE_KEYS[status])}</Notice>;
  }

  const [handoffResult, teamsResult] = await Promise.all([
    supabase
      .from("scanner_handoffs")
      .select("id, menu, swimmers, created_at")
      .eq("id", handoffId)
      .maybeSingle(),
    // 取り込み先は自分が承認済み・現役の管理者のチームだけ
    supabase
      .from("team_memberships")
      .select("team_id, teams:teams(id, name)")
      .eq("user_id", user.id)
      .eq("role", "admin")
      .eq("status", "approved")
      .eq("is_active", true),
  ]);

  if (handoffResult.error || !handoffResult.data || teamsResult.error) {
    console.error("解析結果の取得に失敗しました:", handoffResult.error ?? teamsResult.error);
    return <Notice>{t("loadFailed")}</Notice>;
  }

  const payload = parseScannerHandoffPayload(handoffResult.data);
  if (!payload) {
    return <Notice>{t("invalidFormat")}</Notice>;
  }

  const adminTeams = ((teamsResult.data ?? []) as unknown as Array<{
    team_id: string;
    teams: { id: string; name: string } | null;
  }>)
    .filter((row) => row.teams !== null)
    .map((row) => ({ id: row.teams!.id, name: row.teams!.name }));

  return (
    <ScannerImportClient
      handoffId={handoffId}
      payload={payload}
      createdAt={handoffResult.data.created_at}
      adminTeams={adminTeams}
    />
  );
}

"use client";

import React, { Suspense, useEffect, useState } from "react";
import dynamic from "next/dynamic";
import { useTranslations } from "next-intl";
import { parseISO, isValid } from "date-fns";
import { useAuth } from "@/contexts/AuthProvider";
import { useRouter } from "@/i18n/navigation";
import Button from "@/components/ui/Button";
import { TeamPracticesAPI } from "@apps/shared/api/teams/practices";
import { formatCircle } from "@apps/shared/utils/time";
import {
  scannerHandoffDefaultDate,
  type ScannerHandoffPayload,
} from "@swim-hub/shared/utils/scannerHandoff";
import type { PracticeBasicData, PracticeImageData } from "@/components/forms/PracticeBasicForm";
import { hasParentImageChanges, saveParentImages } from "@/utils/parentImageSave";
import {
  consumeScannerHandoffWithRetry,
  readScannerHandoffSavedMarker,
} from "@/utils/scannerHandoffConsume";

const PracticeBasicForm = dynamic(() => import("@/components/forms/PracticeBasicForm"), { ssr: false });

interface ScannerImportClientProps {
  handoffId: string;
  payload: ScannerHandoffPayload;
  /** scanner_handoffs.created_at (日付の初期値は JST の日付にする) */
  createdAt: string;
  /** 自分が承認済み・現役の管理者のチーム */
  adminTeams: Array<{ id: string; name: string }>;
}

interface PracticeOption {
  id: string;
  title: string | null;
  place: string | null;
}

/** 保存済みの印があったときの consume の状況 */
type SavedState = "checking" | "none" | "done" | "failed";

/**
 * 取り込み先 (チームとその日の練習) を選ぶ画面。Web ではチームの練習記録への取り込みだけ。
 * 練習を選ぶ / 新しく作ると、logs ページを ?scannerHandoff= 付きで開く。
 */
export default function ScannerImportClient({
  handoffId,
  payload,
  createdAt,
  adminTeams,
}: ScannerImportClientProps) {
  const t = useTranslations("scannerHandoff");
  const tCommon = useTranslations("common");
  const { supabase, user } = useAuth();
  const router = useRouter();

  const [date, setDate] = useState(() => scannerHandoffDefaultDate(createdAt));
  const [teamId, setTeamId] = useState(adminTeams[0]?.id ?? "");
  const [practices, setPractices] = useState<PracticeOption[]>([]);
  const [practicesLoading, setPracticesLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [creating, setCreating] = useState(false);
  const [savedState, setSavedState] = useState<SavedState>("checking");
  const [savedPracticeId, setSavedPracticeId] = useState<string | null>(null);

  const userId = user?.id ?? null;

  const logsPath = (practiceId: string) =>
    `/teams-admin/${teamId}/practices/${practiceId}/logs?scannerHandoff=${handoffId}`;

  // 保存済みで consume だけ失敗していたら (端末の印)、選択を出さず consume だけ行う
  useEffect(() => {
    if (!userId) return;
    const marker = readScannerHandoffSavedMarker(userId, handoffId);
    if (!marker) {
      setSavedState("none");
      return;
    }
    setSavedPracticeId(marker);
    let cancelled = false;
    void consumeScannerHandoffWithRetry(supabase, { userId, handoffId, practiceId: marker }).then((consumed) => {
      if (!cancelled) setSavedState(consumed ? "done" : "failed");
    });
    return () => {
      cancelled = true;
    };
  }, [supabase, userId, handoffId]);

  const retryConsume = async () => {
    if (!userId || !savedPracticeId) return;
    setSavedState("checking");
    const consumed = await consumeScannerHandoffWithRetry(supabase, {
      userId,
      handoffId,
      practiceId: savedPracticeId,
    });
    setSavedState(consumed ? "done" : "failed");
  };

  // 選んだチームのその日の練習
  useEffect(() => {
    if (savedState !== "none" || !teamId || !date) {
      setPractices([]);
      return;
    }
    let cancelled = false;
    setPracticesLoading(true);
    setError(null);
    void (async () => {
      const { data, error: loadError } = await supabase
        .from("practices")
        .select("id, title, place")
        .eq("team_id", teamId)
        .eq("date", date)
        .order("created_at", { ascending: true });
      if (cancelled) return;
      if (loadError) {
        console.error("練習の取得に失敗:", loadError);
        setError(t("practicesLoadFailed"));
        setPractices([]);
      } else {
        setPractices((data ?? []) as PracticeOption[]);
      }
      setPracticesLoading(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [supabase, savedState, teamId, date, t]);

  // 新しい練習を作ってから、その練習の logs ページへ (TeamPractices の handlePracticeBasicSubmit と同じ手順)
  const handleCreatePractice = async (basicData: PracticeBasicData, imageData?: PracticeImageData) => {
    if (!userId) return;
    setCreating(true);
    try {
      const created = await new TeamPracticesAPI(supabase).create({
        user_id: userId,
        team_id: teamId,
        date: basicData.date,
        title: basicData.title || null,
        place: basicData.place || null,
        note: basicData.note || null,
      });
      if (imageData && hasParentImageChanges(imageData)) {
        try {
          await saveParentImages(supabase, "practice", created.id, imageData);
        } catch (imageErr) {
          // 練習は作成済み。画像は logs ページから戻って追加できる
          console.error("練習の画像の保存に失敗:", imageErr);
        }
      }
      router.push(logsPath(created.id));
    } catch (err) {
      console.error("練習の作成に失敗:", err);
      setShowCreateForm(false);
      setError(t("createPracticeFailed"));
      setCreating(false);
    }
  };

  const { menu, swimmers } = payload;
  const parsedDate = parseISO(date);

  return (
    <div className="mx-auto max-w-2xl space-y-4 p-4 sm:p-6">
      <h1 className="text-lg font-semibold text-gray-900">{t("summaryTitle")}</h1>

      <div className="rounded-lg bg-white p-4 shadow text-gray-800">
        <p className="font-medium">
          {t("summaryMenu", { distance: menu.distance, repCount: menu.repCount, setCount: menu.setCount })}
          {menu.circle !== null && <span className="ml-2">{t("summaryCircle", { circle: formatCircle(menu.circle) })}</span>}
        </p>
        <p className="text-sm text-gray-600">{t("summarySwimmers", { count: swimmers.length })}</p>
      </div>

      {error && (
        <p className="text-sm text-red-600" role="alert">
          {error}
        </p>
      )}

      {adminTeams.length === 0 ? (
        <div className="rounded-lg bg-white p-4 shadow text-gray-800" role="alert">
          {t("noAdminTeamWeb")}
        </div>
      ) : savedState === "checking" ? (
        <p className="text-sm text-gray-500">{tCommon("loading")}</p>
      ) : savedState === "done" ? (
        <div className="rounded-lg bg-white p-4 shadow text-gray-800" role="status">
          {t("alreadySaved")}
        </div>
      ) : savedState === "failed" ? (
        <div className="space-y-3 rounded-lg bg-white p-4 shadow text-gray-800" role="alert">
          <p>{t("consumeFailed")}</p>
          <Button type="button" variant="outline" onClick={retryConsume}>
            {t("retry")}
          </Button>
        </div>
      ) : (
        <div className="space-y-4 rounded-lg bg-white p-4 shadow">
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block text-sm text-gray-700">
              {t("chooseTeam")}
              <select
                value={teamId}
                onChange={(e) => setTeamId(e.target.value)}
                className="mt-1 block w-full rounded-md border border-gray-300 px-3 py-2 text-gray-900"
              >
                {adminTeams.map((team) => (
                  <option key={team.id} value={team.id}>
                    {team.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="block text-sm text-gray-700">
              {t("dateLabel")}
              <input
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="mt-1 block w-full rounded-md border border-gray-300 px-3 py-2 text-gray-900"
              />
            </label>
          </div>

          <div className="space-y-2">
            <p className="text-sm font-medium text-gray-700">{t("choosePractice")}</p>
            {practicesLoading ? (
              <p className="text-sm text-gray-500">{tCommon("loading")}</p>
            ) : practices.length === 0 ? (
              <p className="text-sm text-gray-500">{t("noPracticeOnDate")}</p>
            ) : (
              <ul className="space-y-2">
                {practices.map((practice) => (
                  <li key={practice.id}>
                    <button
                      type="button"
                      onClick={() => router.push(logsPath(practice.id))}
                      className="w-full rounded-md border border-gray-200 px-3 py-2 text-left text-gray-900 hover:bg-gray-50"
                    >
                      <span className="font-medium">{practice.title || t("untitledPractice")}</span>
                      {practice.place && <span className="ml-2 text-sm text-gray-500">{practice.place}</span>}
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <button
              type="button"
              onClick={() => setShowCreateForm(true)}
              disabled={!teamId || !date}
              className="w-full rounded-md border border-dashed border-blue-400 px-3 py-2 text-left text-blue-700 hover:bg-blue-50 disabled:opacity-50"
            >
              <span className="font-medium">{t("createNew")}</span>
              <span className="ml-2 text-sm text-blue-600">{t("createNewHint")}</span>
            </button>
          </div>
        </div>
      )}

      {showCreateForm && (
        <Suspense fallback={null}>
          <PracticeBasicForm
            isOpen={showCreateForm}
            onClose={() => setShowCreateForm(false)}
            onSubmit={handleCreatePractice}
            selectedDate={isValid(parsedDate) ? parsedDate : new Date()}
            isLoading={creating}
            teamMode
          />
        </Suspense>
      )}
    </div>
  );
}

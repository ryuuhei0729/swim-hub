"use client";

import React, { useCallback, useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { useAuth } from "@/contexts";
import { useAdminAttendance } from "@/hooks/useAdminAttendance";
import { useAttendanceModal } from "@/hooks/useAttendanceModal";
import { useMemberAnswerEditor } from "@/hooks/useMemberAnswerEditor";
import type { TeamEvent } from "@swim-hub/shared/types";
import { EventListItem } from "@/components/admin-attendance/EventListItem";
import { BulkChangeModal } from "@/components/admin-attendance/BulkChangeModal";
import { AttendanceStatusModal } from "@/components/admin-attendance/AttendanceStatusModal";

export interface AdminMonthlyAttendanceProps {
  teamId: string;
}

export default function AdminMonthlyAttendance({ teamId }: AdminMonthlyAttendanceProps) {
  const t = useTranslations("teamsAdmin");
  const { supabase, user } = useAuth();
  const [isBulkModalOpen, setIsBulkModalOpen] = useState(false);

  const {
    events,
    loading,
    error,
    clearError,
    savingEventIds,
    loadFutureEvents,
    changeStatus,
  } = useAdminAttendance(supabase, teamId);

  const attendanceModal = useAttendanceModal(supabase, teamId);
  // 出欠状況モーダルから、メンバーの回答を代わりに変更する (mobile と同じ。swimhub-tasks #61)
  const editMemberAnswer = useMemberAnswerEditor(supabase, teamId);

  useEffect(() => {
    loadFutureEvents();
  }, [loadFutureEvents]);

  // 受付中 / 締切 を選んだら、確認のうえ即保存する (mobile と同じ流れ)
  const handleStatusChange = useCallback(
    (event: TeamEvent, status: "open" | "closed") => {
      const confirmed = window.confirm(
        t(status === "open" ? "eventListItem.confirmOpen" : "eventListItem.confirmClose"),
      );
      if (!confirmed) return;
      void changeStatus([event.id], status);
    },
    [changeStatus, t],
  );

  const handleBulkUpdate = async (selectedEventIds: Set<string>, status: "open" | "closed") => {
    const ok = await changeStatus(selectedEventIds, status);
    if (ok) setIsBulkModalOpen(false);
    return ok;
  };

  if (loading) {
    return (
      <div className="p-4">
        <div className="text-center py-6">
          <div className="inline-block animate-spin rounded-full h-6 w-6 border-b-2 border-gray-900"></div>
          <p className="mt-1.5 text-sm text-gray-500">{t("adminAttendance.loading")}</p>
        </div>
      </div>
    );
  }

  // 取得に失敗して出せる一覧が無いときは、エラーと再試行だけを出す
  if (error && !events.length) {
    return (
      <div className="p-4">
        <div
          className="flex flex-wrap items-center justify-between gap-3 bg-red-50 border border-red-200 rounded-lg p-3"
          role="alert"
        >
          <p className="text-sm text-red-800">{error}</p>
          <button
            type="button"
            onClick={() => void loadFutureEvents()}
            className="text-xs font-medium text-red-700 hover:text-red-900 shrink-0"
            data-testid="admin-attendance-retry"
          >
            {t("adminAttendance.retry")}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="p-4 space-y-4">
      {/* エラーメッセージ (保存の失敗など。何が失敗したかを出し、閉じられるようにする) */}
      {error && !isBulkModalOpen && (
        <div
          className="flex items-start justify-between gap-3 bg-red-50 border border-red-200 rounded-lg p-3"
          role="alert"
          data-testid="admin-attendance-error"
        >
          <p className="text-sm text-red-800">{error}</p>
          <button
            type="button"
            onClick={clearError}
            className="text-xs font-medium text-red-700 hover:text-red-900 shrink-0"
          >
            {t("adminAttendance.dismissError")}
          </button>
        </div>
      )}

      {/* 一括変更ボタン */}
      <div className="flex justify-end">
        <button
          onClick={() => setIsBulkModalOpen(true)}
          className="px-4 py-2 bg-blue-600 text-white rounded-lg text-sm font-medium hover:bg-blue-700 transition-colors"
        >
          {t("adminAttendance.bulkChangeButton")}
        </button>
      </div>

      {/* イベント一覧 */}
      {events.length === 0 ? (
        <div className="bg-gray-50 rounded-lg p-6 text-center">
          <p className="text-sm text-gray-600">{t("adminAttendance.empty")}</p>
        </div>
      ) : (
        <div className="bg-white rounded-lg shadow divide-y divide-gray-200">
          {events.map((event) => (
            <EventListItem
              key={`${event.type}-${event.id}`}
              event={event}
              isSaving={savingEventIds.has(event.id)}
              onStatusChange={handleStatusChange}
              onClick={() => attendanceModal.openModal(event)}
            />
          ))}
        </div>
      )}

      {/* 一括変更モーダル */}
      <BulkChangeModal
        isOpen={isBulkModalOpen}
        events={events}
        onClose={() => {
          setIsBulkModalOpen(false);
          clearError();
        }}
        onBulkUpdate={handleBulkUpdate}
        // 一括変更の失敗はモーダルの中に出す (ページ側だけだとモーダルの裏に隠れて見えない)
        error={isBulkModalOpen ? error : null}
        onDismissError={clearError}
      />

      {/* 出欠状況モーダル */}
      <AttendanceStatusModal
        isOpen={attendanceModal.isOpen}
        event={attendanceModal.selectedEvent}
        attendanceData={attendanceModal.attendanceData}
        teamMembers={attendanceModal.teamMembers}
        loading={attendanceModal.loading}
        onClose={attendanceModal.closeModal}
        onChangeMemberStatus={editMemberAnswer}
        currentUserId={user?.id}
      />
    </div>
  );
}

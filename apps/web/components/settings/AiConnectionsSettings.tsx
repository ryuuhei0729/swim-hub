"use client";

import React, { useCallback, useEffect, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";
import ConfirmDialog from "@/components/ui/ConfirmDialog";
import { formatDate, type SupportedLocale } from "@swim-hub/shared/utils/date";
import type { McpGrant } from "@/lib/mcp/grants";
import {
  listMcpGrantsAction,
  revokeMcpGrantAction,
} from "@/app/[locale]/(authenticated)/account/_actions/mcpGrants";

const SUPPORTED_LOCALES: readonly SupportedLocale[] = ["ja", "en", "zh", "ko", "de"];

function toSupportedLocale(locale: string): SupportedLocale {
  return SUPPORTED_LOCALES.find((supported) => supported === locale) ?? "ja";
}

/** 名前から決まる色 (Claude・ChatGPT 以外)。他社のロゴは使わず、頭文字に色を付ける */
const FALLBACK_COLORS = ["#2563eb", "#7c3aed", "#db2777", "#ea580c", "#0d9488", "#4f46e5", "#65a30d"] as const;

function iconColor(name: string | null): string {
  const normalized = (name ?? "").trim().toLowerCase();
  if (normalized.includes("claude")) return "#c96442";
  if (normalized.includes("chatgpt")) return "#10a37f";
  let hash = 0;
  for (const char of normalized) hash = (hash * 31 + (char.codePointAt(0) ?? 0)) >>> 0;
  // hash は >>> 0 で非負の整数なので、% 配列長 は範囲内
  return FALLBACK_COLORS[hash % FALLBACK_COLORS.length] ?? "#6b7280";
}

function initialOf(name: string | null): string {
  const first = Array.from((name ?? "").trim())[0];
  return first ? first.toUpperCase() : "?";
}

type LoadState = "loading" | "ready" | "error";

export default function AiConnectionsSettings() {
  const t = useTranslations("settings.aiConnections");
  const locale = toSupportedLocale(useLocale());
  const [loadState, setLoadState] = useState<LoadState>("loading");
  const [grants, setGrants] = useState<McpGrant[]>([]);
  const [reloadKey, setReloadKey] = useState(0);
  const [confirmTarget, setConfirmTarget] = useState<McpGrant | null>(null);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [revokeFailed, setRevokeFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoadState("loading");
    listMcpGrantsAction()
      .then((result) => {
        if (cancelled) return;
        if (result.ok) {
          setGrants(result.grants);
          setLoadState("ready");
        } else {
          setLoadState("error");
        }
      })
      .catch((error: unknown) => {
        console.error("AI 連携の一覧の取得エラー:", error);
        if (!cancelled) setLoadState("error");
      });
    return () => {
      cancelled = true;
    };
  }, [reloadKey]);

  const handleRevoke = useCallback(async () => {
    if (!confirmTarget) return;
    const target = confirmTarget;
    setConfirmTarget(null);
    setRevokingId(target.id);
    setRevokeFailed(false);
    try {
      const result = await revokeMcpGrantAction(target.id);
      // 見つからない = すでに解除されている。どちらも一覧から外す
      if (result.ok || result.reason === "not_found") {
        setGrants((current) => current.filter((grant) => grant.id !== target.id));
      } else {
        setRevokeFailed(true);
      }
    } catch (error) {
      console.error("AI 連携の解除エラー:", error);
      setRevokeFailed(true);
    } finally {
      setRevokingId(null);
    }
  }, [confirmTarget]);

  const displayName = (grant: McpGrant) => grant.client_name?.trim() || t("unknownApp");

  const renderBody = () => {
    if (loadState === "loading") {
      return (
        <div className="space-y-2.5" role="status" aria-label={t("loading")} data-testid="ai-connections-loading">
          {[0, 1].map((key) => (
            <div key={key} className="flex items-center gap-3 rounded-lg border border-gray-200 p-3 animate-pulse">
              <div className="h-9 w-9 shrink-0 rounded-lg bg-gray-200" />
              <div className="flex-1 space-y-2">
                <div className="h-3.5 w-24 rounded bg-gray-200" />
                <div className="h-3 w-32 rounded bg-gray-100" />
              </div>
              <div className="h-8 w-14 rounded-lg bg-gray-100" />
            </div>
          ))}
        </div>
      );
    }

    if (loadState === "error") {
      return (
        <div className="flex flex-col items-center gap-3 py-4 text-center" role="alert" data-testid="ai-connections-error">
          <p className="text-sm text-red-700">{t("loadError")}</p>
          <button
            type="button"
            onClick={() => setReloadKey((key) => key + 1)}
            className="px-4 py-2 border border-gray-300 rounded-lg text-sm font-medium text-gray-700 bg-white hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-blue-500"
          >
            {t("retry")}
          </button>
        </div>
      );
    }

    if (grants.length === 0) {
      return (
        <div className="py-4 text-center text-sm text-gray-600" data-testid="ai-connections-empty">
          <p className="mb-1 font-semibold text-gray-900">{t("empty.title")}</p>
          <p>{t("empty.description")}</p>
          <Link
            href="/ai"
            target="_blank"
            rel="noopener noreferrer"
            className="mt-2 inline-block text-blue-600 hover:text-blue-700 hover:underline"
          >
            {t("empty.link")}
          </Link>
        </div>
      );
    }

    return (
      <ul className="space-y-2.5" data-testid="ai-connections-list">
        {grants.map((grant) => {
          const name = displayName(grant);
          const connectedAt = formatDate(grant.created_at, "numeric", locale);
          const isRevoking = revokingId === grant.id;
          return (
            <li key={grant.id} className="flex items-center gap-3 rounded-lg border border-gray-200 p-3">
              <div
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-base font-bold text-white"
                style={{ backgroundColor: iconColor(grant.client_name) }}
                aria-hidden="true"
              >
                {initialOf(grant.client_name)}
              </div>
              <div className="min-w-0 flex-1">
                <p className="break-words text-[15px] font-semibold text-gray-900">{name}</p>
                {connectedAt !== "-" && (
                  <p className="text-xs text-gray-500">{t("connectedOn", { date: connectedAt })}</p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setConfirmTarget(grant)}
                disabled={revokingId !== null}
                aria-label={t("disconnectAria", { name })}
                className="whitespace-nowrap px-3 py-1.5 border border-gray-200 rounded-lg text-sm font-semibold text-red-600 bg-white hover:bg-red-50 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-blue-500 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {isRevoking ? t("disconnecting") : t("disconnect")}
              </button>
            </li>
          );
        })}
      </ul>
    );
  };

  return (
    <div className="bg-white rounded-lg shadow p-4 sm:p-6">
      <div className="flex items-center justify-between gap-2 pb-2 mb-4 border-b border-gray-200">
        <h3 className="text-lg sm:text-xl font-semibold text-gray-900">{t("title")}</h3>
        <Link
          href="/ai"
          target="_blank"
          rel="noopener noreferrer"
          className="text-sm text-blue-600 hover:text-blue-700 hover:underline"
        >
          {t("usage")}
        </Link>
      </div>
      <p className="mb-4 text-sm text-gray-600">{t("description")}</p>

      {revokeFailed && (
        <div role="alert" className="mb-4 p-3 bg-red-50 border border-red-200 text-red-700 rounded-lg text-sm">
          {t("revokeError")}
        </div>
      )}

      {renderBody()}

      <ConfirmDialog
        isOpen={confirmTarget !== null}
        variant="danger"
        title={t("confirm.title", { name: confirmTarget ? displayName(confirmTarget) : "" })}
        message={t("confirm.message", { name: confirmTarget ? displayName(confirmTarget) : "" })}
        confirmLabel={t("confirm.confirm")}
        initialFocus="cancel"
        onConfirm={handleRevoke}
        onCancel={() => setConfirmTarget(null)}
      />
    </div>
  );
}

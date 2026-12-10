import { useCallback, useEffect, useRef, useState } from "react";
import { useAuth } from "@/contexts/AuthProvider";
import { listMcpGrants, revokeMcpGrant, type McpGrant } from "@/lib/mcpGrants";

export type McpGrantsLoadState = "loading" | "ready" | "error";

/**
 * 連携中の AI アプリの一覧と解除。
 * 解除は 1 件ずつ (revokingId がある間は他の解除を始めない)。404 は解除済みとして一覧から外す。
 */
export function useMcpGrants() {
  const { getAccessToken } = useAuth();
  // 呼ぶたびに取り直す (期限切れ間近なら更新される)。identity の変化で一覧を取り直さないよう ref 経由で呼ぶ
  const getAccessTokenRef = useRef(getAccessToken);
  getAccessTokenRef.current = getAccessToken;
  const [loadState, setLoadState] = useState<McpGrantsLoadState>("loading");
  const [grants, setGrants] = useState<McpGrant[]>([]);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [revokeFailed, setRevokeFailed] = useState(false);
  const requestSeq = useRef(0);

  /** showLoading=false は引っ張って更新 (今の一覧を出したまま取り直す) */
  const load = useCallback(
    async (showLoading: boolean) => {
      const seq = ++requestSeq.current;
      if (showLoading) setLoadState("loading");
      const accessToken = await getAccessTokenRef.current();
      if (seq !== requestSeq.current) return;
      if (!accessToken) {
        setLoadState("error");
        return;
      }
      const result = await listMcpGrants(accessToken);
      if (seq !== requestSeq.current) return;
      if (result.ok) {
        setGrants(result.grants);
        setLoadState("ready");
        // 取り直せたら、前の解除の失敗の帯は消す
        setRevokeFailed(false);
      } else {
        setLoadState("error");
      }
    },
    [],
  );

  // アンマウント・再読み込みで古い応答を捨てる
  const invalidatePending = useCallback(() => {
    requestSeq.current++;
  }, []);

  useEffect(() => {
    void load(true);
    return invalidatePending;
  }, [load, invalidatePending]);

  const retry = useCallback(() => load(true), [load]);
  const refresh = useCallback(() => load(false), [load]);

  const revoke = useCallback(
    async (grant: McpGrant) => {
      if (revokingId !== null) return;
      setRevokingId(grant.id);
      setRevokeFailed(false);
      try {
        const accessToken = await getAccessTokenRef.current();
        if (!accessToken) {
          setRevokeFailed(true);
          return;
        }
        const result = await revokeMcpGrant(accessToken, grant.id);
        if (result.ok || result.reason === "not_found") {
          // 解除の前に送った読み込み (引っ張って更新) の応答で、解除した連携が戻らないようにする
          requestSeq.current++;
          setGrants((current) => current.filter((item) => item.id !== grant.id));
        } else {
          setRevokeFailed(true);
        }
      } finally {
        setRevokingId(null);
      }
    },
    [revokingId],
  );

  return { loadState, grants, revokingId, revokeFailed, retry, refresh, revoke };
}

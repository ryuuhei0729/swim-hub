import { useEffect, useState } from "react";
import { useAuth } from "@/contexts/AuthProvider";
import { fetchScannerHandoff, type ScannerHandoffRowData } from "@/lib/scannerHandoff";

interface ScannerHandoffQueryState {
  /** 読めた解析結果。null は「行が無い / 形式が不正」 (isLoading・isError が false のとき) */
  data: ScannerHandoffRowData | null;
  isLoading: boolean;
  isError: boolean;
}

/**
 * SwimHub Scanner の解析結果 (scanner_handoffs の 1 行) を読んで検証する。
 * handoffId が無い (通常の開き方) ときは何も読まない。
 *
 * React Query のキャッシュに載せない: キャッシュは端末に保存されて次回起動時に復元されるため、
 * 使用済み・期限切れの解析結果が残らないようにする
 */
export function useScannerHandoffQuery(handoffId: string | undefined): ScannerHandoffQueryState {
  const { supabase } = useAuth();
  const [state, setState] = useState<ScannerHandoffQueryState>({
    data: null,
    isLoading: !!handoffId,
    isError: false,
  });

  useEffect(() => {
    if (!handoffId) return;
    let cancelled = false;
    setState({ data: null, isLoading: true, isError: false });
    fetchScannerHandoff(supabase, handoffId).then(
      (data) => {
        if (!cancelled) setState({ data, isLoading: false, isError: false });
      },
      (error) => {
        console.error("scannerHandoff: 解析結果の取得に失敗:", error);
        if (!cancelled) setState({ data: null, isLoading: false, isError: true });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [supabase, handoffId]);

  return state;
}

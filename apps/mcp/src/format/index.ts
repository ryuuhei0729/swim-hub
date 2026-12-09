import { toStyleCode } from "@swim-hub/shared/utils/swimStyles";

/** 公式略称の種目表記 (例: `100m Br`)。旧データの小文字コードも正規化する */
export function formatEventLabel(style: string, distance: number): string {
  return `${distance}m ${toStyleCode(style) ?? style}`;
}

/** 0 = 短水路、1 = 長水路 */
export function formatPoolLabel(poolType: number): string {
  return poolType === 1 ? "長水路" : "短水路";
}

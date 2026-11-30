/**
 * 大会記録画像のアップロード/削除 API
 * 本体と認可の説明は lib/resource-image-route.ts を参照。
 */
import { createResourceImageHandlers } from "@/lib/resource-image-route";

export const { POST, DELETE } = createResourceImageHandlers("competition");

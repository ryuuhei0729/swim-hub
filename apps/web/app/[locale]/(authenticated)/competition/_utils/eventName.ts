import { STYLE_KEY_MAP, toStyleCode, type StyleTranslationKey, type SwimStyleName } from "@apps/shared/utils/swimStyles";

/** 種目コード (Fr など) → 表示名 (ja は「自由形」、en は「Fr」)。呼び出し側で翻訳を渡す */
export type StyleAbbrevLabel = (code: StyleTranslationKey) => string;

interface StyleLike {
  style?: string | null;
  distance?: number | null;
  name_jp?: string | null;
}

// name_jp の実データは「50m自由形」のように距離が付いている
const NAME_JP_PATTERN = /^(\d+)m(\s*)(.+)$/;

function parseNameJp(nameJp: string): { distance: number; separator: string; code: StyleTranslationKey } | null {
  const match = nameJp.match(NAME_JP_PATTERN);
  if (!match) return null;
  const [, distance, separator, jpPart] = match;
  if (distance === undefined || separator === undefined || jpPart === undefined) return null;
  const code = STYLE_KEY_MAP[jpPart.trim() as SwimStyleName];
  return code ? { distance: Number(distance), separator, code } : null;
}

/**
 * 種目名を今の言語で返す (ja は「50m自由形」、en は「50mFr」。mobile の localizedStyleName と同じ)。
 * Style でも name_jp の文字列 (エントリーの種目名) でも受け取る。解決できなければ元の名前のまま
 */
export function localizedEventName(
  input: StyleLike | string | null | undefined,
  label: StyleAbbrevLabel,
): string {
  if (input == null) return "";
  if (typeof input === "string") {
    const parsed = parseNameJp(input);
    return parsed ? `${parsed.distance}m${parsed.separator}${label(parsed.code)}` : input;
  }
  const parsed = input.name_jp ? parseNameJp(input.name_jp) : null;
  if (parsed) return `${parsed.distance}m${parsed.separator}${label(parsed.code)}`;
  const code = toStyleCode(input.style);
  if (code && typeof input.distance === "number") return `${input.distance}m${label(code)}`;
  return input.name_jp ?? "";
}

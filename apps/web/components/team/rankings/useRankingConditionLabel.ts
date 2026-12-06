"use client";

import { useTranslations } from "next-intl";
import {
  getRankingDistanceChoices,
  toIndividualGender,
  type RankingFilterState,
} from "@apps/shared/utils/rankingEventAxis";
import type { RankingStyleGroup } from "@apps/shared/utils/rankingStyleAxis";

/**
 * ランキングの結果の見出し (例: 「男子 50m 自由形（長水路）」/「男子 100m × 4 フリーリレー（短水路）」)。
 *
 * 絞り込みが上、結果が下に離れているので、表の側に「何で絞った結果か」を書く。
 * ラベルは絞り込みのピル (`RankingFilters`) と**同じ翻訳キー・同じ関数**から引く
 * (見出しとピルで表記が食い違わないように)。
 *
 * ⚠️ 渡すのは `active.state` (適用済みの絞り込み)。ユーザーの選択値をそのまま渡すと、
 * 既定へ倒したとき見出しと表が別の条件を指す。
 */
export function useRankingConditionLabel(
  groups: readonly RankingStyleGroup[],
  state: RankingFilterState,
): string {
  const t = useTranslations("teams.ranking");
  const tPractice = useTranslations("practice");
  const tCommon = useTranslations("common");

  const isIndividual = state.event.mode === "individual";
  const gender = isIndividual
    ? t(`gender.${toIndividualGender(state.genderCategory)}`)
    : t(`relay.genderCategory.${state.genderCategory}`);
  const event =
    state.event.mode === "individual"
      ? tPractice(`styles.${state.event.style}`)
      : t(`relay.kind.${state.event.relayKind}`);
  const choice = getRankingDistanceChoices(groups, state.event, state.poolType).find(
    (candidate) => candidate.distance === state.distance,
  );
  const distance =
    choice && choice.legCount !== null
      ? t("relay.legDistanceOption", { distance: choice.distance, legCount: choice.legCount })
      : `${state.distance}m`;
  const pool = state.poolType === 1 ? tCommon("poolTypeLong") : tCommon("poolTypeShort");

  return t("conditionHeading", { gender, distance, event, pool });
}

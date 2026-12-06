"use client";

// =============================================================================
// ランキングの絞り込み (web の案A + スイッチと同じ考え方)。
//   - よく変える 性別・水路・種目・距離 はセグメントスイッチで常に見せ、押したらすぐ結果が変わる
//     (以前の「絞り込み」シート → 適用 をやめた)
//   - あまり変えない 期間・対象・集計 は「詳細」のシートにしまう。シートを開くボタンには
//     「詳細」の文字は出さず、今の値 (例: 通算・チームの大会・各自のベスト) だけを出す (ユーザー指定)
//
// 選択肢と、選び直したときの正規化 (種目を変えたら距離を合わせる / 水路を変えたら 25m を落とす 等) は
// すべて `@apps/shared/utils/rankingEventAxis` が定義元で、web の RankingFilters と同じ関数を呼ぶ。
// ここに独自の配列や正規化を持たない。
// =============================================================================

import React, { useCallback, useMemo, useState } from "react";
import { View, Text, Pressable, StyleSheet } from "react-native";
import { Feather } from "@expo/vector-icons";
import { useTranslation } from "react-i18next";
import type {
  PoolType,
  RankingAggregation,
  RankingEventValue,
  RankingGenderFilter,
  RankingPeriodValue,
  RankingScope,
  RelayRankingGenderFilter,
} from "@apps/shared/types";
import {
  RANKING_INDIVIDUAL_EVENT_CHOICES,
  RANKING_RELAY_EVENT_CHOICES,
  getRankingDistanceChoices,
  parseRankingEventValue,
  parseRankingPeriodValue,
  resolvePoolTypeChange,
  resolveRankingEventChange,
  shouldShowFiscalYearNote,
  toIndividualGender,
  toRankingEventValue,
  toRankingPeriodValue,
  type RankingFilterState,
  type RankingPeriodChoice,
} from "@apps/shared/utils/rankingEventAxis";
import {
  RANKING_AGGREGATION_VALUES,
  RANKING_GENDER_VALUES,
  RANKING_POOL_TYPE_VALUES,
  RANKING_SCOPE_VALUES,
  type RankingStyleGroup,
} from "@apps/shared/utils/rankingStyleAxis";
import {
  RELAY_RANKING_GENDER_VALUES,
  RELAY_RANKING_POOL_TYPE_VALUES,
} from "@apps/shared/utils/relayRankingAxis";
import { BottomSheet } from "@/components/history";
import { SegmentedSwitch, type SwitchOption } from "@/components/ui/SegmentedSwitch";
import { rankingDistanceLabel, rankingPeriodLabel } from "./rankingLabels";

export interface RankingFilterBarProps {
  /** 適用済みの絞り込み (TeamRankings の active.state) */
  filterState: RankingFilterState;
  styleGroups: readonly RankingStyleGroup[];
  periodChoices: readonly RankingPeriodChoice[];
  onChange: (next: RankingFilterState) => void;
}

export const RankingFilterBar: React.FC<RankingFilterBarProps> = ({
  filterState: state,
  styleGroups,
  periodChoices,
  onChange,
}) => {
  const { t } = useTranslation();
  const [isMoreOpen, setIsMoreOpen] = useState(false);
  const isIndividual = state.event.mode === "individual";

  // 個人種目は canonical 順 (SWIM_STYLES 順) で、今の水路で選べる距離が1つも無い種目は落とす
  // (押しても何も起きないスイッチを作らない)。リレーは縦線で区切って後ろに続ける
  const eventOptions = useMemo<SwitchOption<RankingEventValue>[]>(() => {
    const individual = RANKING_INDIVIDUAL_EVENT_CHOICES.filter(
      (choice) =>
        getRankingDistanceChoices(styleGroups, choice.selection, state.poolType).length > 0,
    ).map<SwitchOption<RankingEventValue>>((choice) => ({
      value: choice.value,
      label: t(`practice.styles.${choice.selection.style}`),
    }));
    const relay = RANKING_RELAY_EVENT_CHOICES.map<SwitchOption<RankingEventValue>>(
      (choice, index) => ({
        value: choice.value,
        label: t(`teams.ranking.relay.kind.${choice.selection.relayKind}`),
        startsNewRow: index === 0 && individual.length > 0,
      }),
    );
    return [...individual, ...relay];
  }, [styleGroups, state.poolType, t]);

  const distanceChoices = getRankingDistanceChoices(styleGroups, state.event, state.poolType);

  const handleEventSelect = useCallback(
    (value: RankingEventValue) => {
      const selection = parseRankingEventValue(value);
      if (!selection) return;
      const next = resolveRankingEventChange(styleGroups, state, selection);
      if (next) onChange(next);
    },
    [styleGroups, state, onChange],
  );

  // 🚨 `{ ...state, poolType }` で済ませないこと。長水路では 25m が選択肢から消えるので、
  // 選べない距離が選択状態で残る。`resolvePoolTypeChange` が距離 (必要なら種目ごと) を正規化する
  const handlePoolTypeSelect = useCallback(
    (poolType: PoolType) => onChange(resolvePoolTypeChange(styleGroups, state, poolType)),
    [styleGroups, state, onChange],
  );

  const handlePeriodSelect = useCallback(
    (value: RankingPeriodValue) => {
      const period = parseRankingPeriodValue(value, periodChoices);
      if (!period) return;
      onChange({ ...state, period });
    },
    [periodChoices, state, onChange],
  );

  const poolTypeLabel = (poolType: PoolType): string =>
    poolType === 1 ? t("common.poolTypeLong") : t("common.poolTypeShort");

  const periodOptions = periodChoices.map<SwitchOption<RankingPeriodValue>>((choice) => ({
    value: choice.value,
    label: rankingPeriodLabel(t, choice.period),
  }));
  const scopeOptions = RANKING_SCOPE_VALUES.map<SwitchOption<RankingScope>>((scope) => ({
    value: scope,
    label: t(`teams.ranking.scope.${scope}`),
  }));
  const aggregationOptions = RANKING_AGGREGATION_VALUES.map<SwitchOption<RankingAggregation>>(
    (aggregation) => ({ value: aggregation, label: t(`teams.ranking.aggregation.${aggregation}`) }),
  );

  // 詳細を開くボタンに出す今の値 (期間・対象・集計。リレーは期間だけ)
  const labelOf = <T extends string>(options: SwitchOption<T>[], value: T) =>
    options.find((option) => option.value === value)?.label;
  const moreSummary = [
    labelOf(periodOptions, toRankingPeriodValue(state.period)),
    isIndividual ? labelOf(scopeOptions, state.scope) : undefined,
    isIndividual ? labelOf(aggregationOptions, state.aggregation) : undefined,
  ]
    .filter((label): label is string => !!label)
    .join(" · ");

  return (
    <View style={styles.container}>
      {/* 水路と性別は選択肢が2〜3個なので1行に並べる。水路を先に置く (2026-12-03 ユーザー指定) */}
      <View style={styles.inlineRow}>
        <SegmentedSwitch<PoolType>
          appearance="primary"
          accessibilityLabel={t("teams.ranking.filter.poolType")}
          options={(isIndividual ? RANKING_POOL_TYPE_VALUES : RELAY_RANKING_POOL_TYPE_VALUES).map(
            (poolType) => ({ value: poolType, label: poolTypeLabel(poolType) }),
          )}
          selectedValue={state.poolType}
          onSelect={handlePoolTypeSelect}
          testID="team-rankings-pool-type"
        />
        {isIndividual ? (
          <SegmentedSwitch<RankingGenderFilter>
            appearance="primary"
            accessibilityLabel={t("teams.ranking.filter.gender")}
            options={RANKING_GENDER_VALUES.map((gender) => ({
              value: gender,
              label: t(`teams.ranking.gender.${gender}`),
            }))}
            // 表示とクエリ条件が同じ関数を通るよう、個人種目では toIndividualGender を通す
            selectedValue={toIndividualGender(state.genderCategory)}
            onSelect={(genderCategory) => onChange({ ...state, genderCategory })}
            testID="team-rankings-gender"
          />
        ) : (
          <SegmentedSwitch<RelayRankingGenderFilter>
            appearance="primary"
            accessibilityLabel={t("teams.ranking.relay.filter.genderCategory")}
            options={RELAY_RANKING_GENDER_VALUES.map((category) => ({
              value: category,
              label: t(`teams.ranking.relay.genderCategory.${category}`),
            }))}
            selectedValue={state.genderCategory}
            onSelect={(genderCategory) => onChange({ ...state, genderCategory })}
            testID="team-rankings-gender"
          />
        )}
      </View>

      {eventOptions.length > 0 && (
        <SegmentedSwitch<RankingEventValue>
          appearance="primary"
          accessibilityLabel={t("teams.ranking.filter.style")}
          options={eventOptions}
          selectedValue={toRankingEventValue(state.event)}
          onSelect={handleEventSelect}
          scrollable
          testID="team-rankings-event"
        />
      )}

      {distanceChoices.length > 0 && (
        <SegmentedSwitch<number>
          appearance="primary"
          accessibilityLabel={t("teams.ranking.filter.distance")}
          options={distanceChoices.map((choice) => ({
            value: choice.distance,
            label: rankingDistanceLabel(t, choice),
          }))}
          selectedValue={state.distance}
          onSelect={(distance) => onChange({ ...state, distance })}
          scrollable
          testID="team-rankings-distance"
        />
      )}

      {/* 詳細 (期間・対象・集計) を開くボタン。「詳細」の文字は出さず今の値だけ。
          読み上げでは何のボタンか分かるよう「詳細条件: 今の値」にする */}
      <Pressable
        style={styles.moreButton}
        onPress={() => setIsMoreOpen(true)}
        accessibilityRole="button"
        accessibilityLabel={`${t("teams.ranking.filter.more")}: ${moreSummary}`}
        testID="team-rankings-more-filters-toggle"
      >
        <Text style={styles.moreButtonText} numberOfLines={1}>
          {moreSummary}
        </Text>
        <Feather name="chevron-down" size={14} color="#6B7280" />
      </Pressable>

      {/* 詳細のシート。選んだらその場で反映する (適用ボタンは無い)。
          ⚠️ 期間は Modal (プルダウン) にしない。シートの上に Modal を重ねる構造は、練習ログの
          「新しいタグを作成」で無反応になった事故と同型 (RN の onDismiss が発生源を識別できない)。
          ⚠️ 並びは 期間 → 対象 → 集計 (web と同じ)。対象・集計は個人種目だけの軸なので末尾に隣接させ、
          リレーでは2つ一緒に消す */}
      <BottomSheet
        isOpen={isMoreOpen}
        onClose={() => setIsMoreOpen(false)}
        title={t("teams.ranking.filter.more")}
        footer={
          <Pressable
            style={styles.closeButton}
            onPress={() => setIsMoreOpen(false)}
            accessibilityRole="button"
            testID="team-rankings-more-filters-close"
          >
            <Text style={styles.closeButtonText}>{t("common.close")}</Text>
          </Pressable>
        }
      >
        <View style={styles.sheetGroups}>
          <View style={styles.sheetGroup}>
            <Text style={styles.sheetLabel}>{t("teams.ranking.filter.period")}</Text>
            {shouldShowFiscalYearNote(state) && (
              <Text style={styles.sheetNote}>{t("teams.ranking.period.fiscalYearNote")}</Text>
            )}
            <SegmentedSwitch<RankingPeriodValue>
              appearance="primary"
              accessibilityLabel={t("teams.ranking.filter.period")}
              options={periodOptions}
              selectedValue={toRankingPeriodValue(state.period)}
              onSelect={handlePeriodSelect}
              scrollable
              testID="team-rankings-period"
            />
          </View>
          {isIndividual && (
            <View style={styles.sheetGroup}>
              <Text style={styles.sheetLabel}>{t("teams.ranking.filter.scope")}</Text>
              {state.scope === "allCompetitions" && (
                <Text style={styles.sheetNote}>{t("teams.ranking.scope.allCompetitionsNote")}</Text>
              )}
              <SegmentedSwitch<RankingScope>
                appearance="primary"
                accessibilityLabel={t("teams.ranking.filter.scope")}
                options={scopeOptions}
                selectedValue={state.scope}
                onSelect={(scope) => onChange({ ...state, scope })}
                testID="team-rankings-scope"
              />
            </View>
          )}
          {isIndividual && (
            <View style={styles.sheetGroup}>
              <Text style={styles.sheetLabel}>{t("teams.ranking.filter.aggregation")}</Text>
              <SegmentedSwitch<RankingAggregation>
                appearance="primary"
                accessibilityLabel={t("teams.ranking.filter.aggregation")}
                options={aggregationOptions}
                selectedValue={state.aggregation}
                onSelect={(aggregation) => onChange({ ...state, aggregation })}
                testID="team-rankings-aggregation"
              />
            </View>
          )}
        </View>
      </BottomSheet>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    gap: 8,
    paddingHorizontal: 12,
    paddingTop: 4,
    paddingBottom: 8,
  },
  inlineRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  moreButton: {
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "flex-start",
    maxWidth: "100%",
    gap: 4,
    minHeight: 32,
    paddingHorizontal: 12,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: "#D1D5DB",
    backgroundColor: "#FFFFFF",
  },
  moreButtonText: {
    flexShrink: 1,
    fontSize: 12,
    color: "#374151",
  },
  sheetGroups: {
    gap: 18,
  },
  sheetGroup: {
    gap: 8,
  },
  sheetLabel: {
    fontSize: 12,
    fontWeight: "600",
    color: "#6B7280",
  },
  sheetNote: {
    fontSize: 12,
    color: "#B45309",
    lineHeight: 18,
  },
  closeButton: {
    paddingVertical: 12,
    borderRadius: 8,
    alignItems: "center",
    backgroundColor: "#2563EB",
  },
  closeButtonText: {
    fontSize: 14,
    fontWeight: "600",
    color: "#FFFFFF",
  },
});

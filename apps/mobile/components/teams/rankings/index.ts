// 種目/距離軸の導出 (buildRankingStyleGroups 等) と リレーの絞り込み軸
// (buildDefaultRelayRankingFilters 等) は web と共通の唯一の定義元
// `@apps/shared/utils/rankingStyleAxis` / `@apps/shared/utils/relayRankingAxis`
// にあるため、ここでは再 export しない (mobile 経由の第2の import 経路を作らない)。
export { TeamRankings } from "./TeamRankings";
export type { TeamRankingsProps } from "./TeamRankings";
export { RankingFilterBar } from "./RankingFilterBar";
export type { RankingFilterBarProps } from "./RankingFilterBar";
export { SegmentedSwitch } from "@/components/ui/SegmentedSwitch";
export type { SegmentedSwitchProps, SwitchOption } from "@/components/ui/SegmentedSwitch";
export { RankingList } from "./RankingList";
export type { RankingListProps } from "./RankingList";
export { RankingErrorView } from "./RankingErrorView";
export type { RankingErrorViewProps } from "./RankingErrorView";
export { TeamRelayRankings } from "./TeamRelayRankings";
export type { TeamRelayRankingsProps } from "./TeamRelayRankings";
export { RelayRankingList } from "./RelayRankingList";
export type { RelayRankingListProps } from "./RelayRankingList";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { View, Dimensions, type FlatList, type LayoutChangeEvent } from "react-native";
import Animated, {
  useAnimatedScrollHandler,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { addMonths, differenceInCalendarMonths, startOfMonth } from "date-fns";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { CalendarColorSettings } from "@apps/shared/types/calendarColors";
import { CalendarMonthGrid } from "./CalendarMonthGrid";

/** 表示中の月から前後に並べておく月数 (前後10年)。範囲を出たら並べ直す */
const MONTH_RANGE = 120;
export const PAGER_MONTH_COUNT = MONTH_RANGE * 2 + 1;

/** 横に動かしたと判定して、進む方向の月を取りに行くまでの距離 (px) */
const DRAG_DIRECTION_THRESHOLD = 8;

/** 横にめくれることを伝えるため、初回だけカレンダーを少し横に動かして戻す */
export const SWIPE_HINT_STORAGE_KEY = "dashboard-calendar-swipe-hint-shown";
const SWIPE_HINT_OFFSET = 40;
const SWIPE_HINT_DELAY_MS = 600;
const SWIPE_HINT_RETURN_MS = 320;

/** ページャーの先頭 (index 0) に置く月 */
export const getPagerBaseMonth = (date: Date): Date =>
  startOfMonth(addMonths(date, -MONTH_RANGE));

/** base から数えて date の月が何ページ目か (範囲外ならそのまま範囲外の値を返す) */
export const getPagerIndex = (baseMonth: Date, date: Date): number =>
  differenceInCalendarMonths(date, baseMonth);

interface CalendarMonthPagerProps {
  supabase: SupabaseClient;
  /** 表示中の月 (この月のページを見せる。外から変わったらそのページへ送る) */
  currentDate: Date;
  colorSettings: CalendarColorSettings;
  onDateClick: (date: Date) => void;
  /** 横にめくって別の月で止まったとき */
  onMonthChange: (month: Date) => void;
  /** 横に動かし始めて進む方向がわかったとき (1 = 次の月へ, -1 = 前の月へ) */
  onDragStart?: (direction: 1 | -1) => void;
  /** 横にめくれることを伝える動き (初回だけ) を出してよいか */
  swipeHintEnabled?: boolean;
}

/**
 * 月のグリッドを横に並べ、指に追従してめくるページャー。
 * スクロールはネイティブに任せる (指への追従・慣性・縦横の判定を OS が行う)。
 * - 前後10年分の月を並べ、表示中の月の前後だけを描く (windowSize)
 * - 月の高さ (予定の数で変わる) は、めくっている途中で前後のページの高さの間を補間する
 * - 止まったページの月を onMonthChange で伝える。外から currentDate が変わったら
 *   隣の月ならアニメーションして、離れた月なら一気にそのページへ移る
 */
export const CalendarMonthPager: React.FC<CalendarMonthPagerProps> = ({
  supabase,
  currentDate,
  colorSettings,
  onDateClick,
  onMonthChange,
  onDragStart,
  swipeHintEnabled = false,
}) => {
  const [baseMonth, setBaseMonth] = useState(() => getPagerBaseMonth(currentDate));
  const rawIndex = getPagerIndex(baseMonth, currentDate);
  // 前後10年の外へ出たら、その月を真ん中にして並べ直す
  if (rawIndex < 0 || rawIndex >= PAGER_MONTH_COUNT) {
    setBaseMonth(getPagerBaseMonth(currentDate));
  }
  const activeIndex = Math.max(0, Math.min(PAGER_MONTH_COUNT - 1, rawIndex));
  const baseTime = baseMonth.getTime();
  const months = useMemo(
    () => Array.from({ length: PAGER_MONTH_COUNT }, (_, i) => addMonths(new Date(baseTime), i)),
    [baseTime],
  );

  // 初回の描画は画面幅で組み、onLayout で実際の幅に合わせ直す
  const [width, setWidth] = useState(() => Dimensions.get("window").width);
  const listRef = useRef<FlatList>(null);

  const scrollX = useSharedValue(activeIndex * width);
  const pageWidth = useSharedValue(width);
  const pageHeights = useSharedValue<Record<number, number>>({});
  const dragStartX = useSharedValue(0);
  const isDragging = useSharedValue(false);
  const directionReported = useSharedValue(false);

  // ページャーが今止まっているページ。スクロールのイベント (UI スレッド) から JS に戻ったときに使う
  const settledIndexRef = useRef(activeIndex);
  const lastBaseTimeRef = useRef(baseTime);
  const lastWidthRef = useRef(width);
  const callbacksRef = useRef({ onMonthChange, onDragStart, months, width });
  useEffect(() => {
    callbacksRef.current = { onMonthChange, onDragStart, months, width };
  });

  // 外から表示中の月が変わったら (矢印・今日・月の選択・大会カードから)、そのページへ送る
  useEffect(() => {
    if (lastBaseTimeRef.current !== baseTime) {
      // 並べ直した (FlatList は key で作り直され、initialScrollIndex で開く)
      lastBaseTimeRef.current = baseTime;
      settledIndexRef.current = activeIndex;
      pageHeights.set({});
      scrollX.set(activeIndex * width);
      return;
    }
    if (lastWidthRef.current !== width) {
      // 幅が変わったら (回転・分割表示)、今のページの位置に合わせ直す
      lastWidthRef.current = width;
      pageWidth.set(width);
      settledIndexRef.current = activeIndex;
      scrollX.set(activeIndex * width);
      listRef.current?.scrollToOffset({ offset: activeIndex * width, animated: false });
      return;
    }
    if (settledIndexRef.current === activeIndex) return;
    const distance = Math.abs(activeIndex - settledIndexRef.current);
    settledIndexRef.current = activeIndex;
    listRef.current?.scrollToIndex({ index: activeIndex, animated: distance === 1 });
    if (distance !== 1) scrollX.set(activeIndex * width);
  }, [activeIndex, baseTime, width, pageHeights, pageWidth, scrollX]);

  const settleAt = useCallback((x: number) => {
    const { width: w, months: list, onMonthChange: notify } = callbacksRef.current;
    if (w <= 0) return;
    const index = Math.max(0, Math.min(list.length - 1, Math.round(x / w)));
    if (index === settledIndexRef.current) return;
    settledIndexRef.current = index;
    const month = list[index];
    if (month) notify(month);
  }, []);

  const handleEndDrag = useCallback(
    (x: number) => {
      const { width: w } = callbacksRef.current;
      // ページの境目ちょうどで指を離したときは慣性のスクロールが起きないので、ここで止まったことにする
      if (w > 0 && Math.abs(x - Math.round(x / w) * w) < 1) settleAt(x);
    },
    [settleAt],
  );

  const handleDragDirection = useCallback((direction: 1 | -1) => {
    callbacksRef.current.onDragStart?.(direction);
  }, []);

  const scrollHandler = useAnimatedScrollHandler({
    onBeginDrag: (e) => {
      dragStartX.set(e.contentOffset.x);
      isDragging.set(true);
      directionReported.set(false);
    },
    onScroll: (e) => {
      const x = e.contentOffset.x;
      scrollX.set(x);
      if (isDragging.get() && !directionReported.get()) {
        const dx = x - dragStartX.get();
        if (Math.abs(dx) > DRAG_DIRECTION_THRESHOLD) {
          directionReported.set(true);
          scheduleOnRN(handleDragDirection, dx > 0 ? 1 : -1);
        }
      }
    },
    onEndDrag: (e) => {
      isDragging.set(false);
      scheduleOnRN(handleEndDrag, e.contentOffset.x);
    },
    onMomentumEnd: (e) => {
      scheduleOnRN(settleAt, e.contentOffset.x);
    },
  });

  // めくっている途中は、前後のページの高さの間を補間する (下の欄が段差なくついてくる)
  const heightStyle = useAnimatedStyle(() => {
    const w = pageWidth.get();
    const heights = pageHeights.get();
    if (w <= 0) return {};
    const position = Math.max(0, scrollX.get() / w);
    const left = Math.floor(position);
    const fraction = position - left;
    const leftHeight = heights[left];
    const rightHeight = heights[left + 1];
    if (leftHeight === undefined && rightHeight === undefined) return {};
    const from = leftHeight ?? rightHeight ?? 0;
    const to = rightHeight ?? leftHeight ?? 0;
    return { height: from + (to - from) * fraction };
  });

  const setPageHeight = useCallback(
    (index: number, height: number) => {
      const current = pageHeights.get();
      if (current[index] === height) return;
      pageHeights.set({ ...current, [index]: height });
    },
    [pageHeights],
  );

  // 横にめくれることを伝える動き (初回だけ。視差効果を減らす設定なら出さない)
  const reduceMotion = useReducedMotion();
  useEffect(() => {
    if (!swipeHintEnabled || reduceMotion) return;
    let cancelled = false;
    const timers: ReturnType<typeof setTimeout>[] = [];
    void (async () => {
      try {
        if (await AsyncStorage.getItem(SWIPE_HINT_STORAGE_KEY)) return;
        if (cancelled) return;
        await AsyncStorage.setItem(SWIPE_HINT_STORAGE_KEY, "1");
      } catch {
        return;
      }
      timers.push(
        setTimeout(() => {
          const { width: w } = callbacksRef.current;
          const origin = settledIndexRef.current * w;
          listRef.current?.scrollToOffset({ offset: origin + SWIPE_HINT_OFFSET, animated: true });
          timers.push(
            setTimeout(() => {
              listRef.current?.scrollToOffset({ offset: origin, animated: true });
            }, SWIPE_HINT_RETURN_MS),
          );
        }, SWIPE_HINT_DELAY_MS),
      );
    })();
    return () => {
      cancelled = true;
      timers.forEach(clearTimeout);
    };
  }, [swipeHintEnabled, reduceMotion]);

  const handleLayout = (e: LayoutChangeEvent) => {
    const next = e.nativeEvent.layout.width;
    if (next > 0 && Math.abs(next - width) >= 1) setWidth(next);
  };

  const getItemLayout = useCallback(
    (_: ArrayLike<Date> | null | undefined, index: number) => ({
      length: width,
      offset: width * index,
      index,
    }),
    [width],
  );

  const renderItem = useCallback(
    ({ item, index }: { item: Date; index: number }) => (
      <CalendarMonthGrid
        supabase={supabase}
        month={item}
        pageIndex={index}
        width={width}
        colorSettings={colorSettings}
        onDateClick={onDateClick}
        onHeightChange={setPageHeight}
      />
    ),
    [supabase, width, colorSettings, onDateClick, setPageHeight],
  );

  return (
    <View onLayout={handleLayout} testID="calendar-month-pager">
      <Animated.FlatList
        key={baseTime}
        ref={listRef}
        data={months}
        keyExtractor={(month: Date) => String(month.getTime())}
        renderItem={renderItem}
        getItemLayout={getItemLayout}
        initialScrollIndex={activeIndex}
        horizontal
        pagingEnabled
        // 1回のスワイプで1か月だけ進む
        disableIntervalMomentum
        decelerationRate="fast"
        showsHorizontalScrollIndicator={false}
        // 表示中の月と前後の月だけを描く
        windowSize={3}
        initialNumToRender={1}
        maxToRenderPerBatch={1}
        onScroll={scrollHandler}
        scrollEventThrottle={16}
        style={heightStyle}
      />
    </View>
  );
};

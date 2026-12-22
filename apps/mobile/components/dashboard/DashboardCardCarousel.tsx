import React, { useEffect, useRef, useState } from "react";
import {
  View,
  ScrollView,
  Pressable,
  StyleSheet,
  Dimensions,
  ActivityIndicator,
  type NativeSyntheticEvent,
  type NativeScrollEvent,
  type ScrollViewInstance,
} from "react-native";
import { Feather } from "@expo/vector-icons";
import { useTranslation } from "react-i18next";
import { cardSurface } from "@/constants/theme";

interface DashboardCardCarouselProps {
  /**
   * 1枚ずつ横に並べるカード。各カードは左右の余白 (marginHorizontal) を自分で持ち、
   * 高さを揃えるため style に { flex: 1 } を受け取れること
   */
  children: React.ReactNode;
  /**
   * 開いたときに表示しておくカードの位置 (既定 0)。カルーセルを組んだときに1度だけ効く。
   * 並び順は変えずに、最初に見せるカードだけを選ぶために使う
   */
  initialIndex?: number;
  /**
   * 並べるカードと initialIndex が決まったか (既定 true)。false の間は読み込み表示を出す。
   * 先にカードを出してから最初のカードへ移ると、開いた直後に表示が切り替わって見えるため
   */
  ready?: boolean;
}

/** 次のカード (先頭以外では前のカード) を画面の端に覗かせる幅 */
const PEEK = 28;
/**
 * 各カードが持つ左右の余白 (marginHorizontal)。隣り合うページをこの分だけ重ね、
 * カードの間隔を画面の端の余白と同じにする (重ねないと間隔が2倍になる)
 */
const CARD_MARGIN = 16;

/**
 * 各カードで止まるスクロール位置。ページは画面より PEEK だけ狭く、隣のページと CARD_MARGIN だけ
 * 重ねて並べる。止まる位置は各ページの左端で、最後のページは右端に揃えて前のカードを左に覗かせる
 */
const getSnapOffsets = (width: number, count: number): number[] => {
  const pageWidth = Math.max(0, width - PEEK);
  const contentWidth = count * pageWidth - (count - 1) * CARD_MARGIN;
  const maxOffset = Math.max(0, contentWidth - width);
  return Array.from({ length: count }, (_, i) =>
    Math.min(i * (pageWidth - CARD_MARGIN), maxOffset),
  );
};

/**
 * ホームのカードを横に並べ、1枚ずつスワイプで切り替える。
 * 隣のカードを端に少し覗かせてスワイプできることを示す。スワイプに加えて、カードの下 (カードの外) に置いた
 * ‹ › とドットでも切り替えられる (2026-12-18 ユーザー指定。12-08 にカードの右下へ重ねたものを外へ戻した。
 * web はカードの中のまま)。
 * カードが1枚だけならカルーセルにせず、そのまま出す。
 * 各ページの高さは一番高いカードに揃う (横スクロールの中身は行方向で、ページが縦に伸びる)。
 */
export const DashboardCardCarousel: React.FC<DashboardCardCarouselProps> = ({
  children,
  initialIndex = 0,
  ready = true,
}) => {
  const cards = React.Children.toArray(children).filter(React.isValidElement);

  if (!ready) {
    return (
      <View style={styles.placeholder} testID="dashboard-card-carousel-loading">
        <ActivityIndicator color="#2563EB" />
      </View>
    );
  }
  if (cards.length <= 1) return <>{cards}</>;
  // カルーセルを組むたびに作り直し、そのときの initialIndex で開く
  return <CarouselPager cards={cards} initialIndex={initialIndex} />;
};

const CarouselPager: React.FC<{ cards: React.ReactElement[]; initialIndex: number }> = ({
  cards,
  initialIndex,
}) => {
  const { t } = useTranslation();
  // 最初に見せるカードは組んだ時点の値で固定する (見ている途中で勝手に切り替えない)
  const [startIndex] = useState(() => Math.max(0, Math.min(cards.length - 1, initialIndex)));
  // 初回の描画は画面幅で組み、onLayout で実際の幅 (回転・分割表示) に合わせ直す
  const [width, setWidth] = useState(() => Dimensions.get("window").width);
  const [index, setIndex] = useState(startIndex);
  const indexRef = useRef(startIndex);
  const startAppliedRef = useRef(false);
  const scrollRef = useRef<ScrollViewInstance>(null);

  const pageWidth = Math.max(0, width - PEEK);
  const offsets = getSnapOffsets(width, cards.length);
  const offsetAt = (i: number) => offsets[i] ?? 0;

  // 幅が変わったら、今のカードの位置に合わせ直す (そのままだとカードが半分ずれて見える)
  useEffect(() => {
    const x = getSnapOffsets(width, cards.length)[indexRef.current] ?? 0;
    scrollRef.current?.scrollTo({ x, animated: false });
  }, [width, cards.length]);

  const handleScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    if (width <= 0) return;
    const x = e.nativeEvent.contentOffset.x;
    // 止まる位置が一番近いカードを今のカードとする
    let next = 0;
    offsets.forEach((offset, i) => {
      if (Math.abs(offset - x) < Math.abs(offsetAt(next) - x)) next = i;
    });
    indexRef.current = next;
    setIndex(next);
  };

  // iOS は contentOffset で最初から目的のカードを描く。contentOffset が効かない環境に備えて、
  // 中身の大きさが決まった最初のタイミングでも1度だけ移す
  const applyStartIndex = () => {
    if (startAppliedRef.current) return;
    startAppliedRef.current = true;
    if (startIndex > 0) scrollRef.current?.scrollTo({ x: offsetAt(startIndex), animated: false });
  };

  const goTo = (i: number) => {
    const next = Math.max(0, Math.min(cards.length - 1, i));
    scrollRef.current?.scrollTo({ x: offsetAt(next), animated: true });
  };

  return (
    <View testID="dashboard-card-carousel">
      <ScrollView
        ref={scrollRef}
        horizontal
        snapToOffsets={offsets}
        decelerationRate="fast"
        disableIntervalMomentum
        showsHorizontalScrollIndicator={false}
        contentOffset={{ x: offsetAt(startIndex), y: 0 }}
        onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
        onContentSizeChange={applyStartIndex}
        onScroll={handleScroll}
        scrollEventThrottle={16}
      >
        {cards.map((card, i) => (
          <View
            key={card.key ?? i}
            style={[styles.page, { width: pageWidth }, i > 0 && { marginLeft: -CARD_MARGIN }]}
          >
            {card}
          </View>
        ))}
      </ScrollView>
      {/* ‹ ● › はカードの外、カルーセルの下の中央に1つだけ置き、今のカード (index) を示す */}
      <View style={styles.nav} testID="dashboard-card-carousel-nav">
        <Pressable
          onPress={() => goTo(index - 1)}
          disabled={index === 0}
          accessibilityRole="button"
          accessibilityLabel={t("dashboard.cardCarousel.previous")}
          accessibilityState={{ disabled: index === 0 }}
          style={[styles.arrow, index === 0 && styles.arrowDisabled]}
          hitSlop={12}
        >
          <Feather name="chevron-left" size={12} color="#6B7280" />
        </Pressable>
        {cards.map((dotCard, j) => (
          <Pressable
            key={dotCard.key ?? j}
            onPress={() => goTo(j)}
            accessibilityRole="button"
            accessibilityLabel={t("dashboard.cardCarousel.goTo", { index: j + 1 })}
            accessibilityState={{ selected: j === index }}
            // 見た目は小さい点のまま、押せる範囲を広げる
            style={styles.dotButton}
            hitSlop={{ top: 12, bottom: 12 }}
          >
            <View style={[styles.dot, j === index && styles.dotActive]} />
          </Pressable>
        ))}
        <Pressable
          onPress={() => goTo(index + 1)}
          disabled={index === cards.length - 1}
          accessibilityRole="button"
          accessibilityLabel={t("dashboard.cardCarousel.next")}
          accessibilityState={{ disabled: index === cards.length - 1 }}
          style={[styles.arrow, index === cards.length - 1 && styles.arrowDisabled]}
          hitSlop={12}
        >
          <Feather name="chevron-right" size={12} color="#6B7280" />
        </Pressable>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  placeholder: {
    ...cardSurface,
    marginHorizontal: 16,
    marginTop: 4,
    // 次の大会 (エントリー2種目) のカードとほぼ同じ高さ。出たときに下の内容がずれにくい
    minHeight: 160,
    alignItems: "center",
    justifyContent: "center",
  },
  page: {
    flexDirection: "column",
  },
  // 縦幅を取らないよう小さくし、上下の余白は 2 にする (2026-12-22 ユーザー指定)。
  // 下の余白は DashboardScreen の次のカード (フォーカスポイント) の marginTop が持つ
  nav: {
    marginTop: 2,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 2,
  },
  arrow: {
    borderWidth: 1,
    borderColor: "#E5E7EB",
    borderRadius: 999,
    backgroundColor: "#FFFFFF",
    padding: 1,
  },
  arrowDisabled: {
    opacity: 0.4,
  },
  dotButton: {
    paddingHorizontal: 3,
  },
  dot: {
    width: 5,
    height: 5,
    borderRadius: 2.5,
    backgroundColor: "#D1D5DB",
  },
  dotActive: {
    width: 12,
    backgroundColor: "#2563EB",
  },
});

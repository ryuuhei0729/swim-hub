import React, { useRef, useState } from "react";
import {
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
  type ViewInstance,
} from "react-native";
import { Feather } from "@expo/vector-icons";
import { useTranslation } from "react-i18next";
import { colors } from "@/constants/theme";

export interface MoreAction {
  key: string;
  label: string;
  onPress: () => void;
  /** 削除など。赤字になる */
  destructive?: boolean;
  /** 文字の左に出すアイコン */
  icon?: React.ComponentProps<typeof Feather>["name"];
  /** テスト・読み上げ用。省略時は label */
  accessibilityLabel?: string;
  testID?: string;
}

interface MoreActionsButtonProps {
  /** 並べる順に (編集 → 共有 → 削除)。空なら何も出さない */
  actions: MoreAction[];
  /** 「…」ボタンの読み上げ。省略時は「その他の操作」 */
  accessibilityLabel?: string;
  testID?: string;
  size?: number;
}

/** 「…」ボタンの位置 (画面の座標) */
interface Anchor {
  x: number;
  y: number;
  width: number;
  height: number;
}

const MENU_WIDTH = 168;
const ITEM_HEIGHT = 44;
const SCREEN_MARGIN = 12;

/**
 * 「…」ボタン。押すと、ボタンのすぐ下 (下に入らなければ上) に小さなメニューを出し、
 * 編集・共有・削除などを選ぶ (2026-12-04 ユーザー指定。画面の真ん中に出すシートではなく、
 * 「…」の位置に出るツールチップのような形)。メニューの外を押すと閉じる。
 * 位置が測れない環境 (テストなど) では、ボタンの下にそのまま開く
 */
export const MoreActionsButton: React.FC<MoreActionsButtonProps> = ({
  actions,
  accessibilityLabel,
  testID,
  size = 20,
}) => {
  const { t } = useTranslation();
  const { width: screenWidth, height: screenHeight } = useWindowDimensions();
  const buttonRef = useRef<ViewInstance>(null);
  const [anchor, setAnchor] = useState<Anchor | null>(null);
  const [inlineOpen, setInlineOpen] = useState(false);
  // iOS では、メニューの Modal が閉じきる前に次の画面やアラートを出すと出ないことがあるので、
  // 選んだ操作は閉じきってから (onDismiss、届かなければ少し待って) 呼ぶ
  const pendingRef = useRef<(() => void) | null>(null);
  if (actions.length === 0) return null;

  const runPending = () => {
    const run = pendingRef.current;
    pendingRef.current = null;
    run?.();
  };

  const open = () => {
    const node = buttonRef.current as (ViewInstance & { measureInWindow?: unknown }) | null;
    if (node && typeof node.measureInWindow === "function") {
      node.measureInWindow((x, y, width, height) => setAnchor({ x, y, width, height }));
      return;
    }
    setInlineOpen((v) => !v);
  };
  const close = () => {
    setAnchor(null);
    setInlineOpen(false);
  };
  const choose = (action: MoreAction) => {
    const fromPopover = anchor !== null;
    close();
    if (fromPopover && Platform.OS === "ios") {
      pendingRef.current = action.onPress;
      setTimeout(runPending, 400);
      return;
    }
    action.onPress();
  };

  const menuItems = actions.map((action, index) => (
    <Pressable
      key={action.key}
      onPress={() => choose(action)}
      accessibilityRole="button"
      accessibilityLabel={action.accessibilityLabel ?? action.label}
      testID={action.testID}
      style={({ pressed }) => [
        styles.item,
        index > 0 ? styles.itemDivider : null,
        pressed ? styles.itemPressed : null,
      ]}
    >
      {action.icon && (
        <Feather
          name={action.icon}
          size={16}
          color={action.destructive ? DESTRUCTIVE : colors.textPrimary}
        />
      )}
      <Text style={[styles.itemText, action.destructive && styles.itemTextDestructive]}>
        {action.label}
      </Text>
    </Pressable>
  ));

  // ボタンの右端に揃えて下に出す。下に入らなければボタンの上に出す
  let popoverPosition: { top: number; left: number } | null = null;
  if (anchor) {
    const menuHeight = actions.length * ITEM_HEIGHT;
    const below = anchor.y + anchor.height + 4;
    const top =
      below + menuHeight > screenHeight - SCREEN_MARGIN
        ? Math.max(SCREEN_MARGIN, anchor.y - menuHeight - 4)
        : below;
    const left = Math.min(
      Math.max(SCREEN_MARGIN, anchor.x + anchor.width - MENU_WIDTH),
      screenWidth - MENU_WIDTH - SCREEN_MARGIN,
    );
    popoverPosition = { top, left };
  }

  return (
    <View>
      <View ref={buttonRef} collapsable={false}>
        <Pressable
          onPress={(e) => {
            e?.stopPropagation?.();
            open();
          }}
          hitSlop={8}
          style={({ pressed }) =>
            pressed || anchor ? [styles.button, styles.pressed] : styles.button
          }
          accessibilityRole="button"
          accessibilityLabel={accessibilityLabel ?? t("common.moreActions")}
          testID={testID}
        >
          <Feather name="more-horizontal" size={size} color="#6B7280" />
        </Pressable>
      </View>

      {inlineOpen && (
        <View style={[styles.menu, styles.inlineMenu]} testID="more-actions-menu">
          {menuItems}
        </View>
      )}

      <Modal
        visible={popoverPosition !== null}
        transparent
        animationType="fade"
        onRequestClose={close}
        onDismiss={runPending}
      >
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={close}
          accessibilityRole="button"
          accessibilityLabel={t("common.cancel")}
        />
        {popoverPosition && (
          <View style={[styles.menu, popoverPosition]} testID="more-actions-menu">
            {menuItems}
          </View>
        )}
      </Modal>
    </View>
  );
};

const DESTRUCTIVE = "#DC2626";

const styles = StyleSheet.create({
  button: {
    padding: 6,
    borderRadius: 999,
  },
  pressed: {
    backgroundColor: "#F3F4F6",
  },
  menu: {
    position: "absolute",
    width: MENU_WIDTH,
    borderRadius: 12,
    backgroundColor: colors.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: "#D1D5DB",
    overflow: "hidden",
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.16,
    shadowRadius: 16,
    elevation: 8,
  },
  inlineMenu: {
    top: 34,
    right: 0,
    zIndex: 10,
  },
  item: {
    height: ITEM_HEIGHT,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 14,
  },
  itemDivider: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: "#E5E7EB",
  },
  itemPressed: {
    backgroundColor: "#F3F4F6",
  },
  itemText: {
    fontSize: 15,
    color: colors.textPrimary,
  },
  itemTextDestructive: {
    color: DESTRUCTIVE,
  },
});

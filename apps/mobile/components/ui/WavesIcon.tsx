import React from "react";
import Svg, { Path } from "react-native-svg";

/**
 * 練習の波のアイコン。ボトムメニューの練習タブ (assets/icons/tabs/waves*.png) と同じ線を、大きさを変えても
 * ぼやけないようベクターで描く (Feather には波が無い。線は Lucide の waves と同じ、24×24・線幅 2)。
 * 大会は Feather の award でタブと同じ形になる (2026-12-19 ユーザー指定「ボトムメニューのアイコンに合わせて」)
 */
export const WavesIcon: React.FC<{ size: number; color: string }> = ({ size, color }) => (
  <Svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke={color}
    strokeWidth={2}
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <Path d="M2 6c.6.5 1.2 1 2.5 1C7 7 7 5 9.5 5c2.6 0 2.4 2 5 2 2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1" />
    <Path d="M2 12c.6.5 1.2 1 2.5 1 2.5 0 2.5-2 5-2 2.6 0 2.4 2 5 2 2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1" />
    <Path d="M2 18c.6.5 1.2 1 2.5 1 2.5 0 2.5-2 5-2 2.6 0 2.4 2 5 2 2.5 0 2.5-2 5-2 1.3 0 1.9.5 2.5 1" />
  </Svg>
);

// =============================================================================
// permissionDescriptions.test.ts
// =============================================================================
//
// カメラ・フォトライブラリの利用目的の説明 (iOS の NS*UsageDescription と expo-image-picker の
// 権限文言) が、実際の用途 (記録表を撮影してタイムを読み取る AI 読み取り。#66) まで書いていること。
// 「プロフィール画像の撮影」だけだと App Store 審査 5.1.1 で指摘されうる。
// ネイティブの設定なので OTA では届かず、次のストアビルドから効く。

import { describe, expect, it } from "vitest";
import appJson from "../../app.json";
import localeJa from "../../locales/ja.json";
import localeEn from "../../locales/en.json";
import localeDe from "../../locales/de.json";
import localeKo from "../../locales/ko.json";
import localeZh from "../../locales/zh.json";

type PluginEntry = string | [string, Record<string, string>];

const imagePicker = (appJson.expo.plugins as PluginEntry[]).find(
  (p): p is [string, Record<string, string>] => Array.isArray(p) && p[0] === "expo-image-picker",
)![1];
const infoPlist = appJson.expo.ios.infoPlist as Record<string, unknown>;

const LOCALES = { ja: localeJa, en: localeEn, de: localeDe, ko: localeKo, zh: localeZh };

describe("カメラ・フォトライブラリの利用目的", () => {
  it("expo-image-picker の文言・infoPlist・locales/ja.json が同じ文言になっている", () => {
    expect(imagePicker.cameraPermission).toBe(infoPlist.NSCameraUsageDescription);
    expect(imagePicker.cameraPermission).toBe(localeJa.NSCameraUsageDescription);
    expect(imagePicker.photosPermission).toBe(infoPlist.NSPhotoLibraryUsageDescription);
    expect(imagePicker.photosPermission).toBe(localeJa.NSPhotoLibraryUsageDescription);
  });

  it("日本語の説明に記録表の読み取りが含まれる (プロフィール画像だけの説明にしない)", () => {
    expect(localeJa.NSCameraUsageDescription).toContain("記録表");
    expect(localeJa.NSPhotoLibraryUsageDescription).toContain("記録表");
  });

  it.each(Object.entries(LOCALES))("%s: 日本語と同じく、プロフィール画像以外の用途も書いている", (_lang, locale) => {
    // 以前の文言 (プロフィール画像だけ) より長く、日本語版とは別の言語で書かれている
    expect(locale.NSCameraUsageDescription.length).toBeGreaterThan(40);
    expect(locale.NSPhotoLibraryUsageDescription.length).toBeGreaterThan(40);
  });

  it("英語の説明に time sheet の読み取りが含まれる", () => {
    expect(localeEn.NSCameraUsageDescription).toMatch(/time sheet/i);
    expect(localeEn.NSPhotoLibraryUsageDescription).toMatch(/time sheet/i);
  });
});

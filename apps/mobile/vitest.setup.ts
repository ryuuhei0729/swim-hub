// =============================================================================
// Vitestセットアップ - モバイルアプリ
// =============================================================================

import { cleanup } from "@testing-library/react";
import Module from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import React from "react";
import { afterEach, vi } from "vitest";

// 画面の画像は Metro の書き方 require("@/assets/....png") で読んでいる (WelcomeScreen のアイコンなど)。
// vitest の中の require は Node の require なので、"@/" の別名も .png も解決できず
// 「Cannot find module '@/assets/icons/app-icon.png'」で描画ごと落ちる。
// "@/" をアプリのルートに読み替え、画像は Metro の asset id と同じく数値を返す。
type NodeModuleInternals = {
  _resolveFilename: (request: string, ...rest: unknown[]) => string;
  _extensions: Record<string, (module: { exports: unknown }, filename: string) => void>;
};
const nodeModule = Module as unknown as NodeModuleInternals;
const APP_ROOT = path.dirname(fileURLToPath(import.meta.url));
const originalResolveFilename = nodeModule._resolveFilename;
nodeModule._resolveFilename = function (this: unknown, request: string, ...rest: unknown[]) {
  const resolved = request.startsWith("@/") ? path.join(APP_ROOT, request.slice(2)) : request;
  return originalResolveFilename.call(this, resolved, ...rest);
};
for (const ext of [".png", ".jpg", ".jpeg", ".gif", ".webp"]) {
  nodeModule._extensions[ext] = (module) => {
    module.exports = 1;
  };
}

// React Native / Expo の __DEV__ グローバル (expo-modules-core 等が参照)
(globalThis as unknown as { __DEV__: boolean }).__DEV__ = true;

// Reactの複数インスタンスを防ぐため、グローバルに設定
if (typeof globalThis !== "undefined") {
  (globalThis as unknown as { React: typeof React }).React = React;
}

// 各テスト後にクリーンアップ (モックの呼び出し履歴は vitest.config の clearMocks が各テスト前に消す)
afterEach(() => {
  cleanup();
});

// 注意: React Nativeのモックは vitest.config.ts の resolve.alias で
// __mocks__/react-native.ts にエイリアスされているため、ここでは不要

// Expo Constants モジュールのモック
vi.mock("expo-constants", () => ({
  default: {
    expoConfig: {
      extra: {
        supabaseUrl: "https://test.supabase.co",
        supabaseAnonKey: "test-anon-key",
      },
    },
  },
}));

// expo-updates (OTA): テスト環境ではネイティブモジュールが無いので、updates が無効な
// (開発中・Expo Go と同じ) 状態にする。個別のテストで vi.mock し直して上書きできる
vi.mock("expo-updates", () => ({
  isEnabled: false,
  updateId: null,
  channel: null,
  runtimeVersion: null,
  checkForUpdateAsync: vi.fn(async () => ({ isAvailable: false, manifest: undefined })),
  fetchUpdateAsync: vi.fn(async () => ({ isNew: false, manifest: undefined })),
  reloadAsync: vi.fn(async () => {}),
  useUpdates: vi.fn(() => ({
    isUpdateAvailable: false,
    isUpdatePending: false,
    isChecking: false,
    isDownloading: false,
  })),
}));

vi.mock("expo-status-bar", () => ({
  StatusBar: () => null,
}));

// expo-modules-core: テスト環境では globalThis.expo が未定義で EventEmitter 参照が落ちるので最小スタブを提供
vi.mock("expo-modules-core", () => {
  class FakeEventEmitter {
    addListener() {
      return { remove: () => {} };
    }
    removeAllListeners() {}
    emit() {}
  }
  return {
    EventEmitter: FakeEventEmitter,
    NativeModulesProxy: new Proxy({}, { get: () => () => null }),
    requireNativeModule: () => ({}),
    requireOptionalNativeModule: () => null,
    Platform: { OS: "ios" },
    uuidv4: () => "00000000-0000-0000-0000-000000000000",
  };
});

// expo 本体: SDK 58 から expo-* (expo-calendar・expo-clipboard など) が requireNativeModule などを
// expo-modules-core ではなく `expo` から import する。本物の `expo` は読み込むと async-require/setupHMR が
// 拡張子なしの `./hmr` を import し、Node の ESM 解決で `Cannot find module` になる (63 スイートが読み込めなかった)。
// SDK 55 までと同じ環境にするため、上の expo-modules-core のスタブをそのまま返す
vi.mock("expo", async () => await import("expo-modules-core"));

// react-native-screens: Flow 構文のまま配布されていて vitest では読み込めない。
// ホームのベストタイム表の入力モードで使う FullWindowOverlay (アプリ全体より上の層) は、
// テストではその場に子要素を描くだけにする
vi.mock("react-native-screens", () => ({
  FullWindowOverlay: ({ children }: { children?: React.ReactNode }) =>
    React.createElement(React.Fragment, null, children),
}));

// react-native-keyboard-controller: ネイティブモジュールのため vitest では読み込めない。
// KeyboardAvoidingView は react-native (の __mocks__) のものをそのまま使い、behavior などを
// data 属性で検証できるようにする。キーボードは常に閉じている扱い
vi.mock("react-native-keyboard-controller", async () => {
  const RN = await import("react-native");
  type KeyboardState = { isVisible: boolean; height: number };
  const closed: KeyboardState = { isVisible: false, height: 0 };
  return {
    KeyboardProvider: ({ children }: { children?: React.ReactNode }) =>
      React.createElement(React.Fragment, null, children),
    KeyboardAvoidingView: RN.KeyboardAvoidingView,
    useKeyboardState: <T,>(selector?: (state: KeyboardState) => T) =>
      selector ? selector(closed) : closed,
  };
});

// expo-crypto: useAppleAuth 等で digestStringAsync / getRandomValues を使用
vi.mock("expo-crypto", () => ({
  digestStringAsync: vi.fn(async () => "mock-digest"),
  CryptoDigestAlgorithm: { SHA256: "SHA-256" },
  randomUUID: () => "00000000-0000-0000-0000-000000000000",
  getRandomValues: <T extends ArrayBufferView | null>(array: T): T => {
    if (array && "length" in (array as unknown as { length: number })) {
      const view = array as unknown as { length: number; [i: number]: number };
      for (let i = 0; i < view.length; i++) view[i] = (i * 17) & 0xff;
    }
    return array;
  },
}));

// expo-video: VideoPlayer 経由で PracticeLogDetail・RecordDetail (DayDetailModal) 等が間接 import
vi.mock("expo-video", () => ({
  useVideoPlayer: () => ({
    play: vi.fn(),
    pause: vi.fn(),
    release: vi.fn(),
  }),
  VideoView: () => null,
}));

// react-native-purchases: dist/purchases.js に Flow 構文が残っていて esbuild が落ちるので stub
vi.mock("react-native-purchases", () => ({
  default: {
    configure: vi.fn(),
    setLogLevel: vi.fn(),
    logIn: vi.fn(async () => ({ customerInfo: {} })),
    logOut: vi.fn(async () => ({})),
    getCustomerInfo: vi.fn(async () => ({})),
    addCustomerInfoUpdateListener: vi.fn(() => () => {}),
  },
  LOG_LEVEL: { DEBUG: "DEBUG", INFO: "INFO" },
}));

// expo-image のモック
vi.mock("expo-image", () => ({
  Image: ({
    source,
    contentFit: _contentFit,
    ...props
  }: { source?: { uri?: string } | string; contentFit?: string } & Record<string, unknown>) => {
    const src = typeof source === "string" ? source : source?.uri;
    return React.createElement("img", { ...props, src });
  },
}));

// expo-clipboard のモック
// build/ClipboardPasteButton.js が JSX を変換せずに配布されており、vite (rollup) の
// SSR transform が `Parse failure: Expression expected` で落ちる
// (expo-linear-gradient と同型の問題)。クリップボードへの書き込みは jsdom では
// 検証できないので、成功する no-op に差し替える
// (個別に検証したいテストはファイル内の vi.mock で上書きする)。
vi.mock("expo-clipboard", () => ({
  setStringAsync: vi.fn(async () => true),
  getStringAsync: vi.fn(async () => ""),
}));

// expo-linear-gradient のモック
// build/LinearGradient.js が JSX を変換せずに配布されており、vite (rollup) の SSR transform が
// `Parse failure: Expression expected` で落ちる (react-native-purchases の Flow 構文と同型の問題)。
// 本番では右端フェードの装飾にしか使っていない (ChipScrollRow と、components/ui/SegmentedSwitch の
// 横スクロール枠 = ランキングの絞り込みと、距離・種目・泳法のスイッチ)。jsdom で検証したい挙動は無いので
// 単なる div に差し替える。colors/start/end/locations は DOM に流すと React が unknown prop 警告を
// 出すので落とす。
vi.mock("expo-linear-gradient", () => ({
  LinearGradient: ({
    colors: _colors,
    start: _start,
    end: _end,
    locations: _locations,
    children,
    ...props
  }: {
    colors?: readonly string[];
    start?: { x: number; y: number };
    end?: { x: number; y: number };
    locations?: readonly number[];
    children?: React.ReactNode;
  } & Record<string, unknown>) => React.createElement("div", props, children),
}));

// react-native-svg は jsdom では読み込めない (ネイティブのモジュールを要る)。アイコン (WavesIcon など) は
// 見た目だけなので、何も描かない部品に差し替える (個別に検証したいテストはファイル内の vi.mock で上書きする)
vi.mock("react-native-svg", () => ({
  default: () => null,
  Svg: () => null,
  Path: () => null,
}));

// 注意: @react-native-community/netinfoのモックは vitest.config.ts の resolve.alias で
// __mocks__/@react-native-community/netinfo.ts にエイリアスされているため、ここでは不要

// AsyncStorage のモック
vi.mock("@react-native-async-storage/async-storage", () => ({
  default: {
    getItem: vi.fn(() => Promise.resolve(null)),
    setItem: vi.fn(() => Promise.resolve()),
    removeItem: vi.fn(() => Promise.resolve()),
    clear: vi.fn(() => Promise.resolve()),
  },
}));

// expo-store-review のモック (ネイティブモジュールを読み込まない。既定は「使えない端末」)
vi.mock("expo-store-review", () => ({
  isAvailableAsync: vi.fn(async () => false),
  requestReview: vi.fn(async () => {}),
}));

// expo-localization のモック (i18n/index.ts が getDeviceLocale, I18nProvider が useLocales で参照)
vi.mock("expo-localization", () => {
  const jaLocales = [{ languageCode: "ja", languageTag: "ja-JP", regionCode: "JP" }];
  return {
    getLocales: () => jaLocales,
    useLocales: () => jaLocales,
    getCalendars: () => [{ calendar: "gregorian", timeZone: "Asia/Tokyo" }],
    useCalendars: () => [{ calendar: "gregorian", timeZone: "Asia/Tokyo" }],
  };
});

// react-i18next のモック: 実際の ja.json から値を取得し、ICU 風の {var} 補間も処理する。
// これにより既存テストの「日本語期待値」がそのまま通り、t() 化したコンポーネントもテスト可能になる。
import jaMessages from "../../packages/shared/messages/ja.json";

function resolveKey(key: string): string | undefined {
  const parts = key.split(".");
  let cur: unknown = jaMessages;
  for (const p of parts) {
    if (cur && typeof cur === "object" && p in (cur as Record<string, unknown>)) {
      cur = (cur as Record<string, unknown>)[p];
    } else {
      return undefined;
    }
  }
  return typeof cur === "string" ? cur : undefined;
}

function interpolate(template: string, values: Record<string, unknown>): string {
  return template.replace(/\{(\w+)\}/g, (_match, name) => {
    return name in values ? String(values[name]) : `{${name}}`;
  });
}

function tMock(key: string, options?: Record<string, unknown> & { defaultValue?: string }): string {
  const raw = resolveKey(key);
  if (raw === undefined) {
    return options?.defaultValue !== undefined ? String(options.defaultValue) : key;
  }
  if (options && Object.keys(options).length > 0) {
    return interpolate(raw, options);
  }
  return raw;
}

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: tMock,
    i18n: {
      language: "ja",
      changeLanguage: vi.fn(async () => undefined),
    },
  }),
  Trans: ({ children }: { children?: React.ReactNode }) => children ?? null,
  I18nextProvider: ({ children }: { children: React.ReactNode }) => children,
  initReactI18next: { type: "3rdParty", init: () => {} },
}));

// i18next のモック (initReactI18next 経由の init を no-op に)
// t は ja.json を直接解決する。これにより i18n.t(...) を直接呼ぶ
// 非 React コード (utils, services 等) のテストも実値で検証できる。
// 注: vi.mock のファクトリは hoist されるため、外部の tMock を直接参照すると
// undefined になる。await import で動的に解決する。
vi.mock("i18next", async () => {
  const jaModule = (await import("../../packages/shared/messages/ja.json")) as {
    default: Record<string, unknown>;
  };
  const ja = jaModule.default ?? jaModule;
  const resolve = (key: string): string | undefined => {
    const parts = key.split(".");
    let cur: unknown = ja;
    for (const p of parts) {
      if (cur && typeof cur === "object" && p in (cur as Record<string, unknown>)) {
        cur = (cur as Record<string, unknown>)[p];
      } else {
        return undefined;
      }
    }
    return typeof cur === "string" ? cur : undefined;
  };
  const interp = (template: string, values: Record<string, unknown>): string =>
    template.replace(/\{(\w+)\}/g, (_, name) =>
      name in values ? String(values[name]) : `{${name}}`,
    );
  const t = (key: string, options?: Record<string, unknown> & { defaultValue?: string }): string => {
    const raw = resolve(key);
    if (raw === undefined) {
      return options?.defaultValue !== undefined ? String(options.defaultValue) : key;
    }
    if (options && Object.keys(options).length > 0) return interp(raw, options);
    return raw;
  };
  return {
    default: {
      use: () => ({ init: () => Promise.resolve() }),
      init: () => Promise.resolve(),
      changeLanguage: vi.fn(async () => undefined),
      language: "ja",
      t,
    },
  };
});

// React Navigation のモック
vi.mock("@react-navigation/native", () => ({
  useNavigation: () => ({
    navigate: vi.fn(),
    goBack: vi.fn(),
    setOptions: vi.fn(),
  }),
  NavigationContainer: ({ children }: { children: React.ReactNode }) => children,
  useFocusEffect: vi.fn((callback) => callback()),
}));

vi.mock("@react-navigation/native-stack", () => ({
  createNativeStackNavigator: () => ({
    Navigator: ({ children }: { children: React.ReactNode }) => children,
    Screen: () => null,
  }),
}));

vi.mock("@react-navigation/bottom-tabs", () => ({
  createBottomTabNavigator: () => ({
    Navigator: ({ children }: { children: React.ReactNode }) => children,
    Screen: () => null,
  }),
}));

// @expo/vector-icons のモック
vi.mock("@expo/vector-icons", () => {
  const React = require("react");

  return {
    // アイコンは data-testid="icon-<name>" だけを検証面として公開する。
    // 文字を描画すると「テキストが出ている」ことでアイコンの存在を誤検知するため描画しない。
    Feather: ({
      name,
      ...props
    }: {
      name: string;
      size?: number;
      color?: string;
    } & Record<string, unknown>) =>
      React.createElement("span", { ...props, "data-testid": `icon-${name}` }),
    Ionicons: ({
      name,
      ...props
    }: {
      name: string;
      size?: number;
      color?: string;
    } & Record<string, unknown>) =>
      React.createElement("span", { ...props, "data-testid": `icon-${name}` }),
  };
});

// react-native-safe-area-context のモック
vi.mock("react-native-safe-area-context", () => {
  return {
    useSafeAreaInsets: () => ({
      top: 0,
      bottom: 0,
      left: 0,
      right: 0,
    }),
    initialWindowMetrics: null,
    SafeAreaProvider: ({ children }: { children?: React.ReactNode }) => children,
    SafeAreaView: ({
      children,
      ...props
    }: { children?: React.ReactNode } & Record<string, unknown>) => {
      const React = require("react");
      return React.createElement("div", props, children);
    },
  };
});

// react-native-reanimated のモック
// components/ui の共通部品 (PressableScale / Skeleton / ListItemEnter / Toast) が使うため、
// ここで一括してスタブ化する。ネイティブ部分は jsdom では動かないので、アニメーションは
// 「終端の値を即時に返す」形にし、構造 (子要素・props の素通し) だけを検証できるようにする。
//   - useSharedValue はコンポーネントの生存期間で同一オブジェクトを返す (実物と同じ。
//     毎回新しいオブジェクトを返すと、依存配列に入れた useMemo/useCallback が毎回作り直される)
//   - Animated.View 等は entering/exiting/layout (レイアウトアニメーション指定) を DOM に
//     流さない (オブジェクトを属性にすると React が警告を出す)
//   - FadeIn 等のビルダーはメソッドチェーンがすべて自身を返す
// 個別のテストで挙動を差し替えたい場合はファイル内の vi.mock で上書きできる
// (BulkAssignModal.test.tsx が先例)。
vi.mock("react-native-reanimated", async () => {
  const React = await import("react");
  const RN = await import("react-native");
  type AnyProps = Record<string, unknown> & { children?: React.ReactNode };
  const stripLayoutProps = ({
    entering: _entering,
    exiting: _exiting,
    layout: _layout,
    ...props
  }: AnyProps) => props;
  const createAnimatedComponent =
    (Component: React.ComponentType<AnyProps>) => (props: AnyProps) =>
      React.createElement(Component, stripLayoutProps(props));
  const chainable = () => {
    const builder: Record<string, unknown> = {};
    for (const method of [
      "delay",
      "duration",
      "springify",
      "damping",
      "stiffness",
      "mass",
      "easing",
      "withInitialValues",
      "withCallback",
      "reduceMotion",
      "randomDelay",
      "build",
    ]) {
      builder[method] = () => builder;
    }
    return builder;
  };
  const identity = <T,>(value: T) => value;
  const easing = (t: number) => t;
  const easingFactory = () => easing;
  return {
    default: {
      View: createAnimatedComponent(RN.View as React.ComponentType<AnyProps>),
      Text: createAnimatedComponent(RN.Text as React.ComponentType<AnyProps>),
      ScrollView: createAnimatedComponent(RN.ScrollView as React.ComponentType<AnyProps>),
      FlatList: createAnimatedComponent(RN.FlatList as unknown as React.ComponentType<AnyProps>),
      createAnimatedComponent,
    },
    createAnimatedComponent,
    // 実物と同じく `.value` と `.get()` / `.set()` の両方を持つ
    // (本番コードは React Compiler の lint の都合で get/set を使う)
    useSharedValue: (initial: unknown) => {
      const ref = React.useRef<{
        value: unknown;
        get: () => unknown;
        set: (next: unknown) => void;
      } | null>(null);
      if (ref.current === null) {
        const shared = {
          value: initial,
          get: () => shared.value,
          set: (next: unknown) => {
            shared.value = typeof next === "function" ? next(shared.value) : next;
          },
        };
        ref.current = shared;
      }
      return ref.current;
    },
    useAnimatedStyle: (fn: () => unknown) => fn(),
    // スクロールのイベントは jsdom では発生しないので、何もしないハンドラを返す
    useAnimatedScrollHandler: () => () => {},
    useDerivedValue: (fn: () => unknown) => ({ value: fn() }),
    useAnimatedReaction: () => {},
    useReducedMotion: () => false,
    withTiming: identity,
    withSpring: identity,
    withRepeat: identity,
    withDecay: identity,
    withDelay: (_delayMs: number, value: unknown) => value,
    withSequence: (...values: unknown[]) => values[values.length - 1],
    cancelAnimation: () => {},
    runOnJS:
      (fn: (...args: unknown[]) => unknown) =>
      (...args: unknown[]) =>
        fn(...args),
    runOnUI:
      (fn: (...args: unknown[]) => unknown) =>
      (...args: unknown[]) =>
        fn(...args),
    Easing: {
      linear: easing,
      ease: easing,
      quad: easing,
      cubic: easing,
      sin: easing,
      exp: easing,
      in: easingFactory,
      out: easingFactory,
      inOut: easingFactory,
      bezier: easingFactory,
    },
    ReduceMotion: { System: "system", Always: "always", Never: "never" },
    FadeIn: chainable(),
    FadeInDown: chainable(),
    FadeInUp: chainable(),
    FadeOut: chainable(),
    FadeOutDown: chainable(),
    FadeOutUp: chainable(),
    LinearTransition: chainable(),
    Layout: chainable(),
  };
});

// react-native-worklets のモック (UI スレッドから JS に戻す関数は、その場で呼ぶ)
vi.mock("react-native-worklets", () => ({
  scheduleOnRN: (fn: (...args: unknown[]) => unknown, ...args: unknown[]) => {
    fn(...args);
  },
  scheduleOnUI: (fn: (...args: unknown[]) => unknown, ...args: unknown[]) => {
    fn(...args);
  },
}));

// グローバルなモック設定
global.ResizeObserver = vi.fn().mockImplementation(() => ({
  observe: vi.fn(),
  unobserve: vi.fn(),
  disconnect: vi.fn(),
}));

global.IntersectionObserver = vi.fn().mockImplementation(() => ({
  observe: vi.fn(),
  unobserve: vi.fn(),
  disconnect: vi.fn(),
}));

// .ts のテストは node 環境で動くため window が無い (vitest.config.ts の projects)
if (typeof window !== "undefined") {
  // matchMedia のモック
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    value: vi.fn().mockImplementation((query) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });

  // scrollTo のモック
  Object.defineProperty(window, "scrollTo", {
    writable: true,
    value: vi.fn(),
  });
}

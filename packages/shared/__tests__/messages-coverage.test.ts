/**
 * shared/messages 全体のロケール網羅性検証 (Phase MT)
 *
 * Phase 1 では `apps/web/__tests__/i18n/*.test.ts` がキー網羅を検証していたが、
 * shared に SSOT を移したことで mobile も同じ shared/messages を参照するように
 * なった。このテストは web/mobile の両方から呼べる軽量な universal check として
 * 以下を担保する:
 *
 *   [V-01] ja.json と en.json のキー構造完全一致 (キー欠損 = リグレッション)
 *   [V-04] en.json の値に日本語ハードコードがゼロ (翻訳漏れ検出)
 *
 * 既存の web 側 phase1c*.test.ts はより詳細な構造検証を担う。本テストはその
 * サマリ的な safety net として機能する。
 */

import { describe, it, expect } from "vitest";

import jaMessages from "../messages/ja.json";
import enMessages from "../messages/en.json";
import zhMessages from "../messages/zh.json";
import koMessages from "../messages/ko.json";
import deMessages from "../messages/de.json";

// ---------------------------------------------------------------------------
// ヘルパー
// ---------------------------------------------------------------------------

function flattenKeys(obj: Record<string, unknown>, prefix = ""): string[] {
  const keys: string[] = [];
  for (const [key, value] of Object.entries(obj)) {
    const fullKey = prefix ? `${prefix}.${key}` : key;
    if (value !== null && typeof value === "object" && !Array.isArray(value)) {
      keys.push(...flattenKeys(value as Record<string, unknown>, fullKey));
    } else {
      keys.push(fullKey);
    }
  }
  return keys;
}

/**
 * ロケール名 -> メッセージオブジェクトのテーブルから該当ロケールを取り出す。
 * it.each の配列は locale を固定リテラルで並べているため未知のロケールが渡ることは
 * 無いはずだが、テーブル自体は Record<string, ...> なので TS 上は undefined が
 * あり得る。存在しなければテストの前提が崩れているため早期に失敗させる
 */
function messagesFor(
  table: Record<string, Record<string, unknown>>,
  locale: string,
): Record<string, unknown> {
  const messages = table[locale];
  if (!messages) throw new Error(`Unknown locale in test table: ${locale}`);
  return messages;
}

/**
 * 文言中の {var} の変数名を、重複を除いてソートして返す。
 * ICU の plural (`{count, plural, one {{count} item} other {{count} items}}`) は分岐ごとに
 * 同じ変数を繰り返すため、出現回数ではなく「どの変数を使うか」で比べる。
 */
function placeholderVars(value: string): string[] {
  // 単純な {n} に加えて、ICU の複数形・選択 ({n, plural, one {...} other {...}}) の引数も数える
  // (de / en は件数の単複を出し分けるため複数形を使い、ja / ko / zh は {n} のまま)
  const pattern = /\{(\w+)(?:\}|\s*,\s*(?:plural|select|selectordinal)\s*,)/g;
  return [...new Set([...value.matchAll(pattern)].map((m) => m[1] as string))].sort();
}

function getValue(obj: Record<string, unknown>, dottedKey: string): unknown {
  const parts = dottedKey.split(".");
  let cur: unknown = obj;
  for (const p of parts) {
    if (cur && typeof cur === "object" && p in (cur as Record<string, unknown>)) {
      cur = (cur as Record<string, unknown>)[p];
    } else {
      return undefined;
    }
  }
  return cur;
}

/**
 * 日本語ハードコード検出 Regex。
 * en.json はひらがな/カタカナ/漢字をすべて排除すべき。
 * zh/ko/de はひらがな・カタカナのみ禁止（漢字は中国語・韓国語でも正当に使用される）。
 */
const JA_REGEX = /[ぁ-んァ-ヶー一-龯]/;
// zh/ko/de 向け: ひらがな・カタカナのみ禁止（CJK漢字は中国語・韓国語でも正当）
const JA_KANA_ONLY_REGEX = /[ぁ-んァ-ヶー]/;

describe("shared/messages global coverage", () => {
  // [V-01] キー構造一致 (ja vs en)
  it("[V-01] ja.json and en.json have identical key structures", () => {
    const jaKeys = flattenKeys(jaMessages as unknown as Record<string, unknown>).sort();
    const enKeys = flattenKeys(enMessages as unknown as Record<string, unknown>).sort();

    const missingInEn = jaKeys.filter((k) => !enKeys.includes(k));
    const missingInJa = enKeys.filter((k) => !jaKeys.includes(k));

    expect(
      missingInEn,
      `Keys present in ja.json but missing from en.json:\n  ${missingInEn.join("\n  ")}`,
    ).toEqual([]);
    expect(
      missingInJa,
      `Keys present in en.json but missing from ja.json:\n  ${missingInJa.join("\n  ")}`,
    ).toEqual([]);
  });

  // [V-01-ext] zh/ko/de も ja と同じキー構造を持つ
  const localeMessages: Record<string, Record<string, unknown>> = {
    zh: zhMessages as unknown as Record<string, unknown>,
    ko: koMessages as unknown as Record<string, unknown>,
    de: deMessages as unknown as Record<string, unknown>,
  };

  it.each(["zh", "ko", "de"])(
    "[V-01-ext] %s.json has identical key structure to ja.json",
    (locale) => {
      const jaKeys = flattenKeys(jaMessages as unknown as Record<string, unknown>).sort();
      const localeKeys = flattenKeys(messagesFor(localeMessages, locale)).sort();

      const missingInLocale = jaKeys.filter((k) => !localeKeys.includes(k));
      const extraInLocale = localeKeys.filter((k) => !jaKeys.includes(k));

      expect(
        missingInLocale,
        `Keys present in ja.json but missing from ${locale}.json:\n  ${missingInLocale.join("\n  ")}`,
      ).toEqual([]);
      expect(
        extraInLocale,
        `Keys present in ${locale}.json but missing from ja.json:\n  ${extraInLocale.join("\n  ")}`,
      ).toEqual([]);
    },
  );

  // [V-04] 英語側に日本語ハードコードゼロ
  it("[V-04] en.json values do not contain any Japanese characters", () => {
    const enKeys = flattenKeys(enMessages as unknown as Record<string, unknown>);
    const violators: { key: string; value: string }[] = [];

    for (const key of enKeys) {
      const value = getValue(enMessages as unknown as Record<string, unknown>, key);
      if (typeof value === "string" && JA_REGEX.test(value)) {
        violators.push({ key, value });
      }
    }

    expect(
      violators,
      `English translations contain Japanese characters:\n${violators
        .map((v) => `  ${v.key}: ${v.value}`)
        .join("\n")}`,
    ).toEqual([]);
  });

  // [V-04-ext] zh/ko/de 側にも日本語ハードコードがないこと
  it("[V-04-ext] zh.json values do not contain hiragana/katakana (Japanese kana leak)", () => {
    // zh は漢字を正当に使用するため、ひらがな・カタカナのみ禁止
    const zhKeys = flattenKeys(zhMessages as unknown as Record<string, unknown>);
    const violators: { key: string; value: string }[] = [];

    for (const key of zhKeys) {
      const value = getValue(zhMessages as unknown as Record<string, unknown>, key);
      if (typeof value === "string" && JA_KANA_ONLY_REGEX.test(value)) {
        violators.push({ key, value });
      }
    }

    expect(
      violators,
      `zh translations contain Japanese hiragana/katakana:\n${violators
        .map((v) => `  ${v.key}: ${v.value}`)
        .join("\n")}`,
    ).toEqual([]);
  });

  it("[V-04-ext] ko.json values do not contain hiragana/katakana (Japanese kana leak)", () => {
    // ko は漢字(한자)を正当に使用するため、ひらがな・カタカナのみ禁止
    const koKeys = flattenKeys(koMessages as unknown as Record<string, unknown>);
    const violators: { key: string; value: string }[] = [];

    for (const key of koKeys) {
      const value = getValue(koMessages as unknown as Record<string, unknown>, key);
      if (typeof value === "string" && JA_KANA_ONLY_REGEX.test(value)) {
        violators.push({ key, value });
      }
    }

    expect(
      violators,
      `ko translations contain Japanese hiragana/katakana:\n${violators
        .map((v) => `  ${v.key}: ${v.value}`)
        .join("\n")}`,
    ).toEqual([]);
  });

  it("[V-04-ext] de.json values do not contain any Japanese characters", () => {
    // de は CJK 文字を含まないため、従来通り JA_REGEX で全チェック
    const deKeys = flattenKeys(deMessages as unknown as Record<string, unknown>);
    const violators: { key: string; value: string }[] = [];

    for (const key of deKeys) {
      const value = getValue(deMessages as unknown as Record<string, unknown>, key);
      if (typeof value === "string" && JA_REGEX.test(value)) {
        violators.push({ key, value });
      }
    }

    expect(
      violators,
      `de translations contain Japanese characters:\n${violators
        .map((v) => `  ${v.key}: ${v.value}`)
        .join("\n")}`,
    ).toEqual([]);
  });

  // [V-05] プレースホルダの一致確認 (zh/ko/de で {var} 形式を保持)
  it("[V-05] zh.json placeholder variables match ja.json", () => {
    const jaKeys = flattenKeys(jaMessages as unknown as Record<string, unknown>);
    const mismatches: string[] = [];

    for (const key of jaKeys) {
      const jaVal = getValue(jaMessages as unknown as Record<string, unknown>, key);
      const zhVal = getValue(zhMessages as unknown as Record<string, unknown>, key);
      if (typeof jaVal !== "string" || typeof zhVal !== "string") continue;

      const jaVars = placeholderVars(jaVal);
      const zhVars = placeholderVars(zhVal);

      if (JSON.stringify(jaVars) !== JSON.stringify(zhVars)) {
        mismatches.push(`${key}: ja=${JSON.stringify(jaVars)} zh=${JSON.stringify(zhVars)}`);
      }
    }

    expect(
      mismatches,
      `zh.json placeholder mismatch with ja.json:\n  ${mismatches.join("\n  ")}`,
    ).toEqual([]);
  });

  it("[V-05] ko.json placeholder variables match ja.json", () => {
    const jaKeys = flattenKeys(jaMessages as unknown as Record<string, unknown>);
    const mismatches: string[] = [];

    for (const key of jaKeys) {
      const jaVal = getValue(jaMessages as unknown as Record<string, unknown>, key);
      const koVal = getValue(koMessages as unknown as Record<string, unknown>, key);
      if (typeof jaVal !== "string" || typeof koVal !== "string") continue;

      const jaVars = placeholderVars(jaVal);
      const koVars = placeholderVars(koVal);

      if (JSON.stringify(jaVars) !== JSON.stringify(koVars)) {
        mismatches.push(`${key}: ja=${JSON.stringify(jaVars)} ko=${JSON.stringify(koVars)}`);
      }
    }

    expect(
      mismatches,
      `ko.json placeholder mismatch with ja.json:\n  ${mismatches.join("\n  ")}`,
    ).toEqual([]);
  });

  it("[V-05] de.json placeholder variables match ja.json", () => {
    const jaKeys = flattenKeys(jaMessages as unknown as Record<string, unknown>);
    const mismatches: string[] = [];

    for (const key of jaKeys) {
      const jaVal = getValue(jaMessages as unknown as Record<string, unknown>, key);
      const deVal = getValue(deMessages as unknown as Record<string, unknown>, key);
      if (typeof jaVal !== "string" || typeof deVal !== "string") continue;

      const jaVars = placeholderVars(jaVal);
      const deVars = placeholderVars(deVal);

      if (JSON.stringify(jaVars) !== JSON.stringify(deVars)) {
        mismatches.push(`${key}: ja=${JSON.stringify(jaVars)} de=${JSON.stringify(deVars)}`);
      }
    }

    expect(
      mismatches,
      `de.json placeholder mismatch with ja.json:\n  ${mismatches.join("\n  ")}`,
    ).toEqual([]);
  });

  // Mobile/Web 共通の重要 namespace が存在することを sanity check
  it("required top-level namespaces exist in both locales", () => {
    const required = [
      "common",
      "auth",
      "practice",
      "competition",
      "mypage",
      "onboarding",
      "settings",
      "dashboard",
      "teams",
      "recordMobile",
      "paywallMobile",
    ];

    for (const ns of required) {
      expect(jaMessages, `ja.json missing namespace: ${ns}`).toHaveProperty(ns);
      expect(enMessages, `en.json missing namespace: ${ns}`).toHaveProperty(ns);
    }
  });

  // ---------------------------------------------------------------------------
  // [SC-01] forms.timeInput.helpTitle / helpBody — 全5言語に非空文字列で存在
  // [SC-02] helpTitle/helpBody にプレースホルダー({var})が含まれないこと
  // ---------------------------------------------------------------------------

  describe("forms.timeInput help keys (QA Sprint: i アイコンヘルプ)", () => {
    const allMessages: Record<string, Record<string, unknown>> = {
      ja: jaMessages as unknown as Record<string, unknown>,
      en: enMessages as unknown as Record<string, unknown>,
      zh: zhMessages as unknown as Record<string, unknown>,
      ko: koMessages as unknown as Record<string, unknown>,
      de: deMessages as unknown as Record<string, unknown>,
    };

    it.each(["ja", "en", "ko", "zh", "de"])(
      "[SC-01] %s.json has non-empty forms.timeInput.helpTitle",
      (locale) => {
        const val = getValue(messagesFor(allMessages, locale), "forms.timeInput.helpTitle");
        expect(val, `${locale}: forms.timeInput.helpTitle is missing`).toBeDefined();
        expect(typeof val, `${locale}: forms.timeInput.helpTitle is not a string`).toBe("string");
        expect((val as string).trim().length, `${locale}: forms.timeInput.helpTitle is empty`).toBeGreaterThan(0);
      },
    );

    it.each(["ja", "en", "ko", "zh", "de"])(
      "[SC-01] %s.json has non-empty forms.timeInput.helpBody",
      (locale) => {
        const val = getValue(messagesFor(allMessages, locale), "forms.timeInput.helpBody");
        expect(val, `${locale}: forms.timeInput.helpBody is missing`).toBeDefined();
        expect(typeof val, `${locale}: forms.timeInput.helpBody is not a string`).toBe("string");
        expect((val as string).trim().length, `${locale}: forms.timeInput.helpBody is empty`).toBeGreaterThan(0);
      },
    );

    it.each(["ja", "en", "ko", "zh", "de"])(
      "[SC-02] %s.json forms.timeInput.helpTitle has no {placeholder} variables",
      (locale) => {
        const val = getValue(messagesFor(allMessages, locale), "forms.timeInput.helpTitle") as string;
        const placeholders = [...(val ?? "").matchAll(/\{(\w+)\}/g)].map((m) => m[0]);
        expect(
          placeholders,
          `${locale}: forms.timeInput.helpTitle unexpectedly contains placeholder variables: ${placeholders.join(", ")}`,
        ).toEqual([]);
      },
    );

    it.each(["ja", "en", "ko", "zh", "de"])(
      "[SC-02] %s.json forms.timeInput.helpBody has no {placeholder} variables",
      (locale) => {
        const val = getValue(messagesFor(allMessages, locale), "forms.timeInput.helpBody") as string;
        const placeholders = [...(val ?? "").matchAll(/\{(\w+)\}/g)].map((m) => m[0]);
        expect(
          placeholders,
          `${locale}: forms.timeInput.helpBody unexpectedly contains placeholder variables: ${placeholders.join(", ")}`,
        ).toEqual([]);
      },
    );

    // helpTitle は全言語で内容が異なること（翻訳されていること）= 全て同じ文字列ではない
    it("[SC-01] helpTitle is translated (not identical across all 5 locales)", () => {
      const values = ["ja", "en", "ko", "zh", "de"].map(
        (loc) => getValue(messagesFor(allMessages, loc), "forms.timeInput.helpTitle") as string,
      );
      const uniqueValues = new Set(values);
      expect(
        uniqueValues.size,
        `All 5 locales have identical helpTitle — translation was not applied: ${values[0]}`,
      ).toBeGreaterThan(1);
    });

    it("[SC-01] helpBody is translated (not identical across all 5 locales)", () => {
      const values = ["ja", "en", "ko", "zh", "de"].map(
        (loc) => getValue(messagesFor(allMessages, loc), "forms.timeInput.helpBody") as string,
      );
      const uniqueValues = new Set(values);
      expect(
        uniqueValues.size,
        `All 5 locales have identical helpBody — translation was not applied: ${values[0]}`,
      ).toBeGreaterThan(1);
    });
  });

  // ---------------------------------------------------------------------------
  // Sprint Contract [SC-10]: 管理者代理入力 導線再編 (mobile) で追加した新規キー4件が
  // 5言語すべてに存在すること。汎用の [V-01]/[V-01-ext] キー構造一致テストでも
  // 欠落は検出されるが (ja にだけ追加され他言語に無い場合はそちらで既に fail する)、
  // 「どのキーが」「どの言語で」欠けているかを名指しで特定できるよう専用テストを追加する
  // (forms.timeInput.helpTitle/helpBody に対する [SC-01] と同じパターン)。
  //
  // Reviewer Test Review 指摘 (Phase 5b): 当初の「5言語で uniqueValues.size > 1」判定は
  // 「1言語だけ ja のコピペで残りが翻訳されていれば size=4 で通ってしまい、
  // “その1言語がコピペのまま” というリグレッションを検出できない」弱点があった。
  // → 非 ja の4言語それぞれについて「ja の値と一致しないこと」を個別にアサートする形に強化する。
  describe("teams.mobile 新規キー: recordBulkButton x2 + pastDateNotice + entryStatusChangeAria (SC-10)", () => {
    const allMessages: Record<string, Record<string, unknown>> = {
      ja: jaMessages as unknown as Record<string, unknown>,
      en: enMessages as unknown as Record<string, unknown>,
      zh: zhMessages as unknown as Record<string, unknown>,
      ko: koMessages as unknown as Record<string, unknown>,
      de: deMessages as unknown as Record<string, unknown>,
    };

    const NEW_KEYS = [
      "teams.mobile.teamCompetitionList.recordBulkButton",
      "teams.mobile.teamPracticeList.recordBulkButton",
      "teams.mobile.teamCompetitionEntryModal.pastDateNotice",
      "teams.mobile.teamCompetitionList.entryStatusChangeAria",
    ] as const;

    const NON_JA_LOCALES = ["en", "ko", "zh", "de"] as const;

    it.each(NEW_KEYS.flatMap((key) => (["ja", "en", "ko", "zh", "de"] as const).map((locale) => [key, locale] as const)))(
      "%s は %s.json に非空文字列で存在する",
      (key, locale) => {
        const val = getValue(messagesFor(allMessages, locale), key);
        expect(val, `${locale}.json: ${key} is missing`).toBeDefined();
        expect(typeof val, `${locale}.json: ${key} is not a string`).toBe("string");
        expect(
          (val as string).trim().length,
          `${locale}.json: ${key} is an empty string`,
        ).toBeGreaterThan(0);
      },
    );

    // トートロジー防止 (強化版): 「5言語中どれか2つが違えば良い」ではなく、
    // 非 ja の各言語 (en/ko/zh/de) を個別に ja と突き合わせ、1言語だけコピペで
    // 残っていても確実にその言語単体で検出できるようにする。
    it.each(NEW_KEYS.flatMap((key) => NON_JA_LOCALES.map((locale) => [key, locale] as const)))(
      "%s: %s.json の値は ja.json の値のコピペのまま (未翻訳) になっていない",
      (key, locale) => {
        const jaVal = getValue(messagesFor(allMessages, "ja"), key) as string;
        const localeVal = getValue(messagesFor(allMessages, locale), key) as string;
        expect(
          localeVal,
          `${locale}.json の ${key} が ja.json の値のコピペのまま: "${jaVal}"`,
        ).not.toBe(jaVal);
      },
    );

    // teams.mobile.teamCompetitionList.recordBulkButton と
    // teams.mobile.teamPracticeList.recordBulkButton は文言としては同じ「記録代理入力」だが
    // 別コンポーネントの別キーである。片方だけ実装漏れするケースを検出するため個別に検証する
    // (このテストは「ja.json の値が空でない」ことのみを見るため、上の非空検証と重複しない)。
    it("teamCompetitionList と teamPracticeList の recordBulkButton は両方とも ja.json に定義されている (実装漏れ検出)", () => {
      const a = getValue(jaMessages as unknown as Record<string, unknown>, NEW_KEYS[0]);
      const b = getValue(jaMessages as unknown as Record<string, unknown>, NEW_KEYS[1]);
      expect(a, "teamCompetitionList.recordBulkButton is missing in ja.json").toBeTruthy();
      expect(b, "teamPracticeList.recordBulkButton is missing in ja.json").toBeTruthy();
    });
  });

  // Phase M3-M8 で導入した mobile-specific サブ namespace が存在することを確認
  it("mobile-specific sub-namespaces exist (regression guard for Phase M3-M8)", () => {
    const ja = jaMessages as unknown as Record<string, Record<string, unknown>>;

    expect(ja.practice).toHaveProperty("mobile");
    expect(ja.practice).toHaveProperty("form");
    expect(ja.competition).toHaveProperty("mobile");
    expect(ja.competition).toHaveProperty("form");
    expect(ja.competition).toHaveProperty("entry");
    expect(ja.teams).toHaveProperty("mobile");
    expect(ja.mypage).toHaveProperty("mobile");
    expect(ja.settings).toHaveProperty("mobile");
    expect(ja.dashboard).toHaveProperty("mobile");
    expect(ja.onboarding).toHaveProperty("stepLabels");
  });

  // ---------------------------------------------------------------------------
  // SwimHub Scanner からの受け渡し (docs/specs/scanner-handoff.md W11 / A9、成功条件 40)
  // キーの揃いは [V-01] / [V-01-ext] が全体で見る。ここでは名前空間があることと製品名の表記を見る
  // ---------------------------------------------------------------------------
  describe("scannerHandoff 名前空間 (SwimHub Scanner からの受け渡し)", () => {
    const all = { ja: jaMessages, en: enMessages, zh: zhMessages, ko: koMessages, de: deMessages } as Record<
      string,
      Record<string, unknown>
    >;

    it.each(["ja", "en", "zh", "ko", "de"])("%s.json に scannerHandoff があり、空でない", (locale) => {
      const ns = messagesFor(all, locale).scannerHandoff;
      expect(ns, `${locale}.json に scannerHandoff が無い`).toBeTypeOf("object");
      expect(flattenKeys(ns as Record<string, unknown>).length).toBeGreaterThan(0);
    });

    it.each(["ja", "en", "zh", "ko", "de"])("%s.json: 製品名は「SwimHub Scanner」と書く", (locale) => {
      const ns = messagesFor(all, locale).scannerHandoff as Record<string, unknown> | undefined;
      const values = flattenKeys(ns ?? {}).map((key) => {
        let cur: unknown = ns;
        for (const part of key.split(".")) cur = (cur as Record<string, unknown>)[part];
        return String(cur);
      });
      expect(values.length).toBeGreaterThan(0);
      for (const value of values) {
        // "Scanner" を含むなら必ず "SwimHub Scanner" (Swimhub / SwimHubScanner / スキャナー単独の表記揺れを防ぐ)
        if (/scanner/i.test(value)) expect(value, value).toMatch(/SwimHub Scanner/);
      }
    });
  });

  // ---------------------------------------------------------------------------
  // SwimHub Timer → SwimHub の受け渡し (docs/specs/timer-handoff.md 成功条件 38)
  //   - 追加した文言 (timerHandoff.*) が 5 言語に非空で揃い、ja のコピペのまま残っていない
  //   - 製品名は全言語で「SwimHub Timer」(ja の値に出てくるキーでは、他の言語の値にも同じ綴りで出る)
  //   - ja では累計タイムを「スプリット」と呼び、「ラップ」とは書かない
  //   - §3 の状態ごとの文言・Premium 切れの文言・読み込みバナーなど、画面が使うキーが揃っている
  // キー構造の一致自体は [V-01] / [V-01-ext] が見る。ここは timerHandoff の中身に絞る。
  // ---------------------------------------------------------------------------
  describe("timerHandoff (SwimHub Timer からの受け渡し)", () => {
    const allMessages: Record<string, Record<string, unknown>> = {
      ja: jaMessages as unknown as Record<string, unknown>,
      en: enMessages as unknown as Record<string, unknown>,
      zh: zhMessages as unknown as Record<string, unknown>,
      ko: koMessages as unknown as Record<string, unknown>,
      de: deMessages as unknown as Record<string, unknown>,
    };
    const LOCALES = ["ja", "en", "ko", "zh", "de"] as const;
    const NON_JA_LOCALES = ["en", "ko", "zh", "de"] as const;

    const namespace = () =>
      getValue(messagesFor(allMessages, "ja"), "timerHandoff") as Record<string, unknown> | undefined;
    const keys = () => {
      const ns = namespace();
      return ns ? flattenKeys(ns, "timerHandoff") : [];
    };

    // 画面・純関数のテストが参照するキー (apps/mobile の timerHandoff 関連テストと同じ)
    const REQUIRED_KEYS = [
      "timerHandoff.status.not_found",
      "timerHandoff.status.other_account",
      "timerHandoff.status.expired",
      "timerHandoff.status.consumed",
      "timerHandoff.form.loadedBanner",
      "timerHandoff.form.noMatchingStyle",
      "timerHandoff.form.measureButton",
      "timerHandoff.form.timerNotInstalled",
      "timerHandoff.save.consumeFailed",
      "timerHandoff.save.videoDroppedPremium",
      "timerHandoff.draft.resumePrompt",
      "timerHandoff.draft.restoredWithoutResult",
    ] as const;

    it("ja.json に timerHandoff があり、空でない", () => {
      expect(namespace(), "ja.json に timerHandoff がありません").toBeDefined();
      expect(keys().length).toBeGreaterThan(0);
    });

    it.each(REQUIRED_KEYS.flatMap((key) => LOCALES.map((locale) => [key, locale] as const)))(
      "%s は %s.json に非空文字列で存在する",
      (key, locale) => {
        const val = getValue(messagesFor(allMessages, locale), key);
        expect(typeof val, `${locale}.json: ${key} is missing`).toBe("string");
        expect((val as string).trim().length, `${locale}.json: ${key} is empty`).toBeGreaterThan(0);
      },
    );

    it("timerHandoff の全キーが 5 言語に非空で揃い、ja のコピペのまま残っていない", () => {
      const problems: string[] = [];
      for (const key of keys()) {
        const jaVal = getValue(messagesFor(allMessages, "ja"), key);
        for (const locale of NON_JA_LOCALES) {
          const val = getValue(messagesFor(allMessages, locale), key);
          if (typeof val !== "string" || val.trim() === "") problems.push(`${locale}: ${key} is missing/empty`);
          else if (val === jaVal) problems.push(`${locale}: ${key} is a copy of ja ("${val}")`);
        }
      }
      expect(problems).toEqual([]);
    });

    it("製品名は全言語で「SwimHub Timer」と書く", () => {
      const problems: string[] = [];
      for (const key of keys()) {
        const jaVal = getValue(messagesFor(allMessages, "ja"), key);
        if (typeof jaVal !== "string" || !jaVal.includes("SwimHub Timer")) continue;
        for (const locale of NON_JA_LOCALES) {
          const val = getValue(messagesFor(allMessages, locale), key);
          if (typeof val !== "string" || !val.includes("SwimHub Timer")) {
            problems.push(`${locale}: ${key} = ${String(val)}`);
          }
        }
      }
      for (const locale of LOCALES) {
        for (const key of keys()) {
          const val = getValue(messagesFor(allMessages, locale), key);
          if (typeof val === "string" && /swim\s*hub\s*timer/i.test(val) && !val.includes("SwimHub Timer")) {
            problems.push(`${locale}: ${key} の製品名の綴りが違う: ${val}`);
          }
        }
      }
      expect(problems).toEqual([]);
    });

    it("読み込みバナーと別アカウントの文言に製品名「SwimHub Timer」が入っている", () => {
      for (const key of ["timerHandoff.form.loadedBanner", "timerHandoff.status.other_account"]) {
        expect(getValue(messagesFor(allMessages, "ja"), key)).toEqual(expect.stringContaining("SwimHub Timer"));
      }
    });

    it("ja では累計タイムを「ラップ」と書かない (「スプリット」と呼ぶ)", () => {
      const offenders = keys()
        .map((key) => [key, getValue(messagesFor(allMessages, "ja"), key)] as const)
        .filter(([, val]) => typeof val === "string" && val.includes("ラップ"));
      expect(offenders).toEqual([]);
    });
  });
});

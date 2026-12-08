import React, { useState, useRef, useEffect, useCallback } from "react";
import { View, Text, TextInput, StyleSheet, type TextInputInstance } from "react-native";
import { format, isValid } from "date-fns";
import { useTranslation } from "react-i18next";

interface BirthdayInputProps {
  /** 値 (yyyy-MM-dd 形式の文字列、または先頭 10 文字が YYYY-MM-DD である ISO 文字列) */
  value?: string;
  /** 値が変化したとき (yyyy-MM-dd or "" を返す) */
  onChange: (date: string) => void;
  label?: string;
  required?: boolean;
  disabled?: boolean;
  error?: string;
  helperText?: string;
  /**
   * 入力した日付にエラー (存在しない日付・範囲外) があるかが変わったとき。
   * エラーのときは onChange に "" が渡るので、呼び出し側は「未入力」と区別するのに使う
   */
  onErrorChange?: (hasError: boolean) => void;
  /** 最小年。デフォルト: 1900 */
  minYear?: number;
  /** 最大年。デフォルト: 当年 */
  maxYear?: number;
}

function normalizeIsoToDate(v: string | undefined): string {
  if (!v) return "";
  return v.length >= 10 ? v.substring(0, 10) : "";
}

export const BirthdayInput: React.FC<BirthdayInputProps> = ({
  value,
  onChange,
  label,
  required,
  disabled,
  error: externalError,
  helperText,
  onErrorChange,
  minYear = 1900,
  maxYear = new Date().getFullYear(),
}) => {
  const { t } = useTranslation();
  const [yearText, setYearText] = useState("");
  const [monthText, setMonthText] = useState("");
  const [dayText, setDayText] = useState("");
  const [internalError, setInternalError] = useState<string | null>(null);

  const yearRef = useRef<TextInputInstance>(null);
  const monthRef = useRef<TextInputInstance>(null);
  const dayRef = useRef<TextInputInstance>(null);
  const lastEmittedRef = useRef<string>("");

  const normalizedValue = normalizeIsoToDate(value);

  useEffect(() => {
    if (normalizedValue === lastEmittedRef.current) return;
    lastEmittedRef.current = normalizedValue;
    if (normalizedValue) {
      const [y, m, d] = normalizedValue.split("-");
      setYearText(y || "");
      setMonthText(m ? String(Number(m)) : "");
      setDayText(d ? String(Number(d)) : "");
    } else {
      setYearText("");
      setMonthText("");
      setDayText("");
    }
    setInternalError(null);
  }, [normalizedValue]);

  const emit = useCallback(
    (next: string) => {
      if (next === lastEmittedRef.current) return;
      lastEmittedRef.current = next;
      onChange(next);
    },
    [onChange],
  );

  const validateAndEmit = useCallback(
    (y: string, m: string, d: string) => {
      if (!y || !m || !d || y.length !== 4) {
        setInternalError(null);
        emit("");
        return;
      }

      const yNum = Number(y);
      const mNum = Number(m);
      const dNum = Number(d);
      const date = new Date(yNum, mNum - 1, dNum);
      const isRealDate =
        isValid(date) &&
        date.getFullYear() === yNum &&
        date.getMonth() === mNum - 1 &&
        date.getDate() === dNum;

      if (!isRealDate) {
        setInternalError(t("common.birthdayInput.invalidDate"));
        emit("");
        return;
      }

      if (yNum < minYear || yNum > maxYear) {
        setInternalError(t("common.birthdayInput.outOfRange", { min: minYear, max: maxYear }));
        emit("");
        return;
      }

      setInternalError(null);
      emit(format(date, "yyyy-MM-dd"));
    },
    [minYear, maxYear, emit, t],
  );

  useEffect(() => {
    validateAndEmit(yearText, monthText, dayText);
  }, [yearText, monthText, dayText, validateAndEmit]);

  // エラーの有無を親に伝える (新規登録で、エラーのまま登録が進まないようにする。#132)
  const hasInternalError = internalError !== null;
  useEffect(() => {
    onErrorChange?.(hasInternalError);
  }, [hasInternalError, onErrorChange]);

  const handleYearChange = (text: string) => {
    const num = text.replace(/[^0-9]/g, "").slice(0, 4);
    setYearText(num);
    if (num.length === 4) monthRef.current?.focus();
  };

  const handleMonthChange = (text: string) => {
    const num = text.replace(/[^0-9]/g, "").slice(0, 2);
    setMonthText(num);
    if (num.length === 2 || (num.length === 1 && Number(num) >= 2)) {
      dayRef.current?.focus();
    }
  };

  const handleDayChange = (text: string) => {
    const num = text.replace(/[^0-9]/g, "").slice(0, 2);
    setDayText(num);
  };

  // Backspace で空フィールドから前フィールドへ戻る
  const handleMonthKeyPress = (e: { nativeEvent: { key: string } }) => {
    if (e.nativeEvent.key === "Backspace" && monthText === "") yearRef.current?.focus();
  };
  const handleDayKeyPress = (e: { nativeEvent: { key: string } }) => {
    if (e.nativeEvent.key === "Backspace" && dayText === "") monthRef.current?.focus();
  };

  const hasError = !!(externalError || internalError);
  const displayError = externalError || internalError;

  return (
    <View style={styles.container}>
      {label && (
        <Text style={styles.label}>
          {label}
          {required && <Text style={styles.required}> *</Text>}
        </Text>
      )}

      <View style={styles.row}>
        <View style={[styles.field, styles.yearField]}>
          <TextInput
            ref={yearRef}
            style={[styles.input, hasError && styles.inputError]}
            value={yearText}
            onChangeText={handleYearChange}
            placeholder="1996"
            placeholderTextColor="#9CA3AF"
            keyboardType="number-pad"
            maxLength={4}
            editable={!disabled}
            accessibilityLabel={t("common.birthdayInput.yearLabel")}
            autoComplete="birthdate-year"
          />
          <Text style={styles.suffix}>{t("common.birthdayInput.yearUnit")}</Text>
        </View>
        <View style={styles.field}>
          <TextInput
            ref={monthRef}
            style={[styles.input, hasError && styles.inputError]}
            value={monthText}
            onChangeText={handleMonthChange}
            onKeyPress={handleMonthKeyPress}
            placeholder="2"
            placeholderTextColor="#9CA3AF"
            keyboardType="number-pad"
            maxLength={2}
            editable={!disabled}
            accessibilityLabel={t("common.birthdayInput.monthLabel")}
            autoComplete="birthdate-month"
          />
          <Text style={styles.suffix}>{t("common.birthdayInput.monthUnit")}</Text>
        </View>
        <View style={styles.field}>
          <TextInput
            ref={dayRef}
            style={[styles.input, hasError && styles.inputError]}
            value={dayText}
            onChangeText={handleDayChange}
            onKeyPress={handleDayKeyPress}
            placeholder="22"
            placeholderTextColor="#9CA3AF"
            keyboardType="number-pad"
            maxLength={2}
            editable={!disabled}
            accessibilityLabel={t("common.birthdayInput.dayLabel")}
            autoComplete="birthdate-day"
          />
          <Text style={styles.suffix}>{t("common.birthdayInput.dayUnit")}</Text>
        </View>
      </View>

      {hasError && <Text style={styles.errorText}>{displayError}</Text>}
      {!hasError && helperText && <Text style={styles.helperText}>{helperText}</Text>}
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    gap: 6,
  },
  label: {
    fontSize: 14,
    fontWeight: "500",
    color: "#374151",
  },
  required: {
    color: "#DC2626",
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  field: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  yearField: {
    flex: 1.4,
  },
  input: {
    flex: 1,
    borderWidth: 1,
    borderColor: "#D1D5DB",
    borderRadius: 8,
    padding: 12,
    fontSize: 16,
    color: "#111827",
    backgroundColor: "#FFFFFF",
    textAlign: "center",
  },
  inputError: {
    borderColor: "#DC2626",
  },
  suffix: {
    fontSize: 14,
    color: "#374151",
  },
  errorText: {
    fontSize: 12,
    color: "#DC2626",
    marginTop: 4,
  },
  helperText: {
    fontSize: 12,
    color: "#6B7280",
    marginTop: 4,
  },
});

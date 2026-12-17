import React, { useState, useEffect } from "react";
import {
  View,
  Text,
  TextInput,
  Pressable,
  ScrollView,
  StyleSheet,
  ActivityIndicator,
} from "react-native";
import { useTranslation } from "react-i18next";
import { BirthdayInput } from "@/components/ui/BirthdayInput";
import { GenderToggle } from "@/components/ui/GenderToggle";
import type { UserProfile } from "@swim-hub/shared/types";
import { toUserFacingMessage } from "@apps/shared/utils/userFacingError";
import { validateDisplayName } from "@swim-hub/shared/utils/validators";
import { displayNameErrorMessage } from "@/utils/displayNameError";
import { FormKeyboardAvoidingView } from "@/components/forms/FormKeyboardAvoidingView";

interface OnboardingProfileProps {
  initialProfile: Partial<UserProfile> | null;
  onNext: (updates: Partial<UserProfile>) => Promise<void>;
  onBack: () => void;
}

/**
 * オンボーディング Step 2: プロフィール補完フォーム
 * name が email 形式の場合のみスキップ不可 (ProfileEditModal のロジックを参照)
 */
export const OnboardingProfile: React.FC<OnboardingProfileProps> = ({
  initialProfile,
  onNext,
  onBack,
}) => {
  const { t } = useTranslation();
  const [formData, setFormData] = useState({
    name: "",
    birthday: "",
    bio: "",
    gender: 0,
  });
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  /** 生年月日に「存在しない日付」・範囲外などのエラーが出ているか (新規登録画面と同じ。空欄はエラーではない) */
  const [birthdayHasError, setBirthdayHasError] = useState(false);

  // name が email 由来のときはスキップ不可
  const nameIsEmail = validateDisplayName(formData.name).reason === "email";
  const canSkip = !nameIsEmail;

  // initialProfile からフォーム初期値をセット
  useEffect(() => {
    if (initialProfile) {
      const birthdayStr =
        initialProfile.birthday && initialProfile.birthday.length >= 10
          ? initialProfile.birthday.substring(0, 10)
          : "";
      setFormData({
        name: initialProfile.name || "",
        birthday: birthdayStr,
        bio: initialProfile.bio || "",
        gender: initialProfile.gender !== undefined ? initialProfile.gender : 0,
      });
    }
  }, [initialProfile]);

  const handleSubmit = async () => {
    // 新規登録・プロフィール編集と同じ検証 (空欄・メールアドレス形式・50文字超を弾く)
    const nameResult = validateDisplayName(formData.name);
    if (!nameResult.valid) {
      setError(
        displayNameErrorMessage(t, nameResult.reason ?? "empty", "onboarding.step2.validation.nameRequired"),
      );
      return;
    }
    if (birthdayHasError) {
      setError(t("auth.validation.birthdayInvalid"));
      return;
    }
    setIsSaving(true);
    setError(null);
    try {
      // DB の birthday は date 型なので YYYY-MM-DD を直接送る
      const birthday = formData.birthday || null;
      await onNext({
        name: nameResult.value,
        birthday,
        bio: formData.bio.trim() || null,
        gender: formData.gender,
      });
    } catch (err) {
      setError(toUserFacingMessage(err, t("onboarding.step2.saveError")));
    } finally {
      setIsSaving(false);
    }
  };

  const handleSkip = async () => {
    if (!canSkip) return;
    setIsSaving(true);
    setError(null);
    try {
      // スキップ時は更新なしで次のステップへ
      await onNext({});
    } catch (err) {
      setError(toUserFacingMessage(err, t("onboarding.step2.skipFailed")));
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <FormKeyboardAvoidingView style={{ flex: 1 }} hasNativeHeader={false}>
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.container}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
      <View style={styles.header}>
        <Text style={styles.title}>{t("onboarding.step2.title")}</Text>
        <Text style={styles.subtitle}>{t("onboarding.step2.subtitle")}</Text>
      </View>

      {error && (
        <View style={styles.errorContainer}>
          <Text style={styles.errorText}>{error}</Text>
        </View>
      )}

      {/* 名前 */}
      <View style={styles.formGroup}>
        <Text style={styles.label}>
          {t("onboarding.step2.nameLabel")} <Text style={styles.required}>*</Text>
        </Text>
        {nameIsEmail && (
          <Text style={styles.hint}>{t("onboarding.step2.emailNameWarning")}</Text>
        )}
        <TextInput
          style={[styles.input, nameIsEmail && styles.inputHighlight]}
          value={formData.name}
          onChangeText={(text) => {
            setFormData((prev) => ({ ...prev, name: text }));
            setError(null);
          }}
          placeholder={t("onboarding.step2.namePlaceholder")}
          placeholderTextColor="#9CA3AF"
          editable={!isSaving}
          autoCapitalize="words"
        />
      </View>

      {/* 性別 */}
      <GenderToggle
        value={formData.gender}
        onChange={(gender) => setFormData((prev) => ({ ...prev, gender }))}
        disabled={isSaving}
      />

      {/* 生年月日 */}
      <BirthdayInput
        label={t("onboarding.step2.birthdayLabelOptional")}
        value={formData.birthday}
        onChange={(date) => setFormData((prev) => ({ ...prev, birthday: date }))}
        onErrorChange={setBirthdayHasError}
        disabled={isSaving}
      />

      {/* 自己紹介 */}
      <View style={styles.formGroup}>
        <Text style={styles.label}>{t("onboarding.step2.bioLabelOptional")}</Text>
        <TextInput
          style={[styles.input, styles.textArea]}
          value={formData.bio}
          onChangeText={(text) => setFormData((prev) => ({ ...prev, bio: text }))}
          placeholder={t("onboarding.step2.bioPlaceholder")}
          placeholderTextColor="#9CA3AF"
          multiline
          numberOfLines={4}
          maxLength={500}
          textAlignVertical="top"
          editable={!isSaving}
        />
        <Text style={styles.charCount}>
          {t("onboarding.step2.bioCharCount", { count: formData.bio.length })}
        </Text>
      </View>

      {/* ボタン */}
      <View style={styles.buttonRow}>
        <Pressable
          style={styles.backButton}
          onPress={onBack}
          disabled={isSaving}
          accessibilityRole="button"
          accessibilityLabel={t("onboarding.step2.backButton")}
        >
          <Text style={styles.backButtonText}>{t("onboarding.step2.backButton")}</Text>
        </Pressable>

        <View style={styles.rightButtons}>
          {canSkip && (
            <Pressable
              style={styles.skipButton}
              onPress={handleSkip}
              disabled={isSaving}
              accessibilityRole="button"
              accessibilityLabel={t("onboarding.step2.skipButton")}
            >
              <Text style={styles.skipButtonText}>{t("onboarding.step2.skipButton")}</Text>
            </Pressable>
          )}
          <Pressable
            style={[
              styles.nextButton,
              (isSaving || !formData.name.trim()) && styles.nextButtonDisabled,
            ]}
            onPress={handleSubmit}
            disabled={isSaving || !formData.name.trim()}
            accessibilityRole="button"
            accessibilityLabel={t("onboarding.step2.nextButton")}
          >
            {isSaving ? (
              <ActivityIndicator size="small" color="#FFFFFF" />
            ) : (
              <Text style={styles.nextButtonText}>{t("onboarding.step2.nextButton")}</Text>
            )}
          </Pressable>
        </View>
      </View>
      </ScrollView>
    </FormKeyboardAvoidingView>
  );
};

const styles = StyleSheet.create({
  scroll: {
    flex: 1,
  },
  container: {
    gap: 20,
    paddingBottom: 16,
  },
  header: {
    gap: 4,
  },
  title: {
    fontSize: 20,
    fontWeight: "700",
    color: "#111827",
  },
  subtitle: {
    fontSize: 14,
    color: "#6B7280",
  },
  errorContainer: {
    backgroundColor: "#FEF2F2",
    borderWidth: 1,
    borderColor: "#FECACA",
    borderRadius: 8,
    padding: 12,
  },
  errorText: {
    fontSize: 14,
    color: "#DC2626",
  },
  formGroup: {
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
  hint: {
    fontSize: 12,
    color: "#D97706",
    backgroundColor: "#FFFBEB",
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  input: {
    borderWidth: 1,
    borderColor: "#D1D5DB",
    borderRadius: 8,
    padding: 12,
    fontSize: 16,
    color: "#111827",
    backgroundColor: "#FFFFFF",
  },
  inputHighlight: {
    borderColor: "#F59E0B",
  },
  textArea: {
    minHeight: 100,
    paddingTop: 12,
  },
  charCount: {
    fontSize: 12,
    color: "#6B7280",
    textAlign: "right",
  },
  buttonRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginTop: 8,
  },
  rightButtons: {
    flexDirection: "row",
    gap: 8,
    alignItems: "center",
  },
  backButton: {
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 8,
    backgroundColor: "#F3F4F6",
  },
  backButtonText: {
    fontSize: 16,
    fontWeight: "500",
    color: "#374151",
  },
  skipButton: {
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 8,
    backgroundColor: "#F3F4F6",
  },
  skipButtonText: {
    fontSize: 16,
    fontWeight: "500",
    color: "#6B7280",
  },
  nextButton: {
    paddingHorizontal: 24,
    paddingVertical: 10,
    borderRadius: 8,
    backgroundColor: "#2563EB",
    minWidth: 80,
    alignItems: "center",
  },
  nextButtonDisabled: {
    backgroundColor: "#9CA3AF",
  },
  nextButtonText: {
    fontSize: 16,
    fontWeight: "600",
    color: "#FFFFFF",
  },
});

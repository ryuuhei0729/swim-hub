import React, { useState, useRef, useEffect, useMemo } from "react";
import {
  View,
  Text,
  Pressable,
  TextInput,
  StyleSheet,
  ScrollView,
  Alert,
  Platform,
} from "react-native";
import { useTranslation } from "react-i18next";
import { useAuth } from "@/contexts/AuthProvider";
import { CenterModal } from "@/components/ui/CenterModal";
import { toUserFacingMessage } from "@apps/shared/utils/userFacingError";
import { validatePasswordStrength } from "@swim-hub/shared/utils/validators";
import { PasswordRequirementsList } from "@/components/auth/PasswordRequirementsList";

interface PasswordChangeModalProps {
  visible: boolean;
  onClose: () => void;
  onSuccess?: () => void;
}

/**
 * パスワード変更モーダルコンポーネント
 */
export const PasswordChangeModal: React.FC<PasswordChangeModalProps> = ({
  visible,
  onClose,
  onSuccess,
}) => {
  const { t } = useTranslation();
  const { updatePassword } = useAuth();
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  // 新規登録と同じ条件 (6 文字以上・小文字・大文字・数字・記号)
  const passwordStrength = useMemo(() => validatePasswordStrength(newPassword), [newPassword]);

  const handleClose = () => {
    if (loading) return;
    setNewPassword("");
    setConfirmPassword("");
    setError(null);
    setMessage(null);
    onClose();
  };

  const handleSubmit = async () => {
    setLoading(true);
    setError(null);
    setMessage(null);

    if (newPassword !== confirmPassword) {
      setError(t("mypage.passwordChange.passwordMismatch"));
      setLoading(false);
      return;
    }

    if (!passwordStrength.valid) {
      setError(t("mypage.passwordChange.passwordMinLength"));
      setLoading(false);
      return;
    }

    try {
      const { error: updateError } = await updatePassword(newPassword);
      if (updateError) {
        setError(t("mypage.passwordChange.updateFailed"));
      } else {
        setMessage(t("mypage.passwordChange.updateSuccess"));
        setNewPassword("");
        setConfirmPassword("");
        if (onSuccess) {
          onSuccess();
        }
        // 2秒後にモーダルを閉じる
        timeoutRef.current = setTimeout(() => {
          handleClose();
        }, 2000);
      }
    } catch (err) {
      const errorMessage = toUserFacingMessage(err, t("mypage.passwordChange.unexpectedError"));
      setError(errorMessage);
      if (Platform.OS === "web") {
        window.alert(errorMessage);
      } else {
        Alert.alert(t("common.alertErrorTitle"), errorMessage, [
          { text: "OK" },
        ]);
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    return () => {
      if (timeoutRef.current) {
        clearTimeout(timeoutRef.current);
      }
    };
  }, []);

  return (
    <CenterModal
      visible={visible}
      onClose={handleClose}
      closeAccessibilityLabel={t("common.close")}
      showCloseButton={false}
      contentStyle={styles.modalContent}
    >
      <View style={styles.header}>
        <Text style={styles.title}>{t("mypage.passwordChange.title")}</Text>
        <Pressable style={styles.closeButton} onPress={handleClose}>
          <Text style={styles.closeButtonText}>×</Text>
        </Pressable>
      </View>

      <ScrollView
        style={styles.body}
        contentContainerStyle={styles.bodyContent}
        testID="password-change-body-scroll"
      >
        {error && (
          <View style={styles.errorContainer}>
            <Text style={styles.errorText}>{error}</Text>
          </View>
        )}

        {message && (
          <View style={styles.messageContainer}>
            <Text style={styles.messageText}>{message}</Text>
          </View>
        )}

        <View style={styles.formGroup}>
          <Text style={styles.label}>
            {t("mypage.passwordChange.newPasswordLabel")}
          </Text>
          <TextInput
            style={styles.input}
            value={newPassword}
            onChangeText={(text) => {
              setNewPassword(text);
              setError(null);
            }}
            placeholder={t("mypage.passwordChange.newPasswordPlaceholder")}
            placeholderTextColor="#9CA3AF"
            secureTextEntry
            editable={!loading}
          />
          <PasswordRequirementsList checks={passwordStrength.checks} />
        </View>

        <View style={styles.formGroup}>
          <Text style={styles.label}>
            {t("mypage.passwordChange.confirmPasswordLabel")}
          </Text>
          <TextInput
            style={styles.input}
            value={confirmPassword}
            onChangeText={(text) => {
              setConfirmPassword(text);
              setError(null);
            }}
            placeholder={t("mypage.passwordChange.confirmPasswordPlaceholder")}
            placeholderTextColor="#9CA3AF"
            secureTextEntry
            editable={!loading}
          />
        </View>
      </ScrollView>

      <View style={styles.footer}>
        <Pressable
          style={[styles.button, styles.cancelButton]}
          onPress={handleClose}
          disabled={loading}
        >
          <Text style={styles.cancelButtonText}>{t("common.cancel")}</Text>
        </Pressable>
        <Pressable
          style={[
            styles.button,
            styles.submitButton,
            loading && styles.submitButtonDisabled,
          ]}
          onPress={handleSubmit}
          disabled={
            loading || !passwordStrength.valid || newPassword !== confirmPassword
          }
        >
          <Text style={styles.submitButtonText}>
            {loading
              ? t("mypage.passwordChange.updating")
              : t("mypage.passwordChange.submitButton")}
          </Text>
        </Pressable>
      </View>
    </CenterModal>
  );
};

const styles = StyleSheet.create({
  modalContent: {
    backgroundColor: "#FFFFFF",
    borderRadius: 16,
    width: "100%",
    maxWidth: 500,
    maxHeight: "80%",
  },
  header: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    padding: 20,
    borderBottomWidth: 1,
    borderBottomColor: "#E5E7EB",
  },
  title: {
    fontSize: 18,
    fontWeight: "600",
    color: "#111827",
  },
  closeButton: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: "#F3F4F6",
    justifyContent: "center",
    alignItems: "center",
  },
  closeButtonText: {
    fontSize: 24,
    fontWeight: "600",
    color: "#6B7280",
    lineHeight: 28,
  },
  body: {
    flexGrow: 1,
    flexShrink: 1,
    minHeight: 0,
  },
  bodyContent: {
    padding: 20,
    gap: 16,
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
  messageContainer: {
    backgroundColor: "#D1FAE5",
    borderWidth: 1,
    borderColor: "#86EFAC",
    borderRadius: 8,
    padding: 12,
  },
  messageText: {
    fontSize: 14,
    color: "#065F46",
  },
  formGroup: {
    gap: 8,
  },
  label: {
    fontSize: 14,
    fontWeight: "500",
    color: "#374151",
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
  footer: {
    flexDirection: "row",
    justifyContent: "flex-end",
    gap: 12,
    padding: 20,
    borderTopWidth: 1,
    borderTopColor: "#E5E7EB",
  },
  button: {
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderRadius: 8,
    minWidth: 100,
    alignItems: "center",
  },
  cancelButton: {
    backgroundColor: "#F3F4F6",
  },
  cancelButtonText: {
    fontSize: 16,
    fontWeight: "500",
    color: "#374151",
  },
  submitButton: {
    backgroundColor: "#2563EB",
  },
  submitButtonDisabled: {
    backgroundColor: "#9CA3AF",
  },
  submitButtonText: {
    fontSize: 16,
    fontWeight: "500",
    color: "#FFFFFF",
  },
});

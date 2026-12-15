import React, { useEffect, useRef, useState } from "react";
import {
  View,
  Text,
  TextInput,
  Pressable,
  ScrollView,
  Keyboard,
  StyleSheet,
  ActivityIndicator,
  type ScrollViewInstance,
  type TextInputInstance,
} from "react-native";
import { useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { useAuth } from "@/contexts/AuthProvider";
import { FormKeyboardAvoidingView } from "@/components/forms/FormKeyboardAvoidingView";
import type { AuthStackParamList } from "@/navigation/types";

type AuthError = {
  status?: number;
  message?: string;
  error_description?: string;
  error?: string;
};

/**
 * Supabase 等から返る AuthError を i18n キー経由でユーザー向け文言にマップする。
 * pure function に保ち、UI から t を渡すことでテスト・shared 化を阻害しない。
 */
function formatAuthError(t: TFunction, err: unknown): string {
  const errorObj: AuthError = err && typeof err === "object" ? (err as AuthError) : {};
  const status = typeof errorObj.status === "number" ? errorObj.status : undefined;
  const statusText = status ? ` [status: ${status}]` : "";
  const rawMsg =
    (typeof errorObj.message === "string" ? errorObj.message : null) ||
    (typeof errorObj.error_description === "string" ? errorObj.error_description : null) ||
    (typeof errorObj.error === "string" ? errorObj.error : null) ||
    "";
  const msg = rawMsg.toLowerCase();

  if (msg.includes("invalid") && (msg.includes("credentials") || msg.includes("email"))) {
    return t("auth.errors.invalidCredentials");
  }
  if (msg.includes("email not confirmed")) {
    return t("auth.errors.invalidCredentials");
  }
  if (msg.includes("too many requests")) {
    return t("auth.errors.tooManyRequests");
  }
  if (msg.includes("captcha")) {
    return t("auth.errors.captchaRequired");
  }
  if (msg.includes("rate limit") || status === 429) {
    return t("auth.errors.rateLimitExceeded");
  }
  if (msg.includes("network") || msg.includes("connection")) {
    return t("auth.errors.networkError");
  }

  return __DEV__ && rawMsg
    ? `${t("auth.errorMap.loginFailed")} (${rawMsg}${statusText})`
    : t("auth.errorMap.loginFailed");
}

interface LoginFormProps {
  onSuccess?: () => void;
  /** メール画面の中で使うとき。タイトルを出さない (画面側がタイトルとタブを持つ) */
  embedded?: boolean;
  /** メールアドレスの初期値と変更通知 (タブを切り替えても残すため、画面側が持つ) */
  initialEmail?: string;
  onEmailChange?: (email: string) => void;
  /** ナビゲーション外で使用する場合に指定。指定時はuseNavigationを呼ばない */
  onResetPassword?: () => void;
}

/**
 * ナビゲーションコンテキスト内で使用するLoginForm（useNavigationを使用）
 */
const LoginFormWithNavigation: React.FC<Omit<LoginFormProps, "onResetPassword">> = (props) => {
  const navigation = useNavigation<NativeStackNavigationProp<AuthStackParamList>>();
  return (
    <LoginFormContent
      {...props}
      onResetPassword={() => navigation.navigate("ResetPassword")}
    />
  );
};

interface LoginFormContentProps extends Omit<LoginFormProps, "onResetPassword"> {
  onResetPassword: (() => void) | null;
}

const LoginFormContent: React.FC<LoginFormContentProps> = ({
  onSuccess,
  onResetPassword,
  embedded = false,
  initialEmail = "",
  onEmailChange,
}) => {
  const [email, setEmail] = useState(initialEmail);
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const passwordInputRef = useRef<TextInputInstance>(null);
  const scrollViewRef = useRef<ScrollViewInstance>(null);
  const isPasswordFocusedRef = useRef(false);

  // パスワード入力中はログインボタンまでスクロールする。文字を大きくしているとカードが
  // キーボードの上に収まらず、ボタンが見切れていた (AI テスター、Android 文字 200%)。
  // キーボードが出て FormKeyboardAvoidingView の余白が付いた後でないと届かないため、
  // keyboardDidShow でもスクロールする。
  const scrollToLoginButton = () => {
    requestAnimationFrame(() => scrollViewRef.current?.scrollToEnd({ animated: true }));
  };
  useEffect(() => {
    const sub = Keyboard.addListener("keyboardDidShow", () => {
      if (isPasswordFocusedRef.current) scrollToLoginButton();
    });
    return () => sub.remove();
  }, []);

  // エラーの枠が出てカードが伸びたときも、キーボード表示中ならボタンまで送る (文字 200% で隠れていた)
  useEffect(() => {
    if (error && Keyboard.isVisible()) scrollToLoginButton();
  }, [error]);

  const { signIn } = useAuth();

  /** キーボードが出ていれば閉じて、閉じ切るまで (最大 0.5 秒) 待つ */
  const dismissKeyboardAndWait = () =>
    new Promise<void>((resolve) => {
      if (!Keyboard.isVisible()) {
        resolve();
        return;
      }
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        sub.remove();
        resolve();
      };
      const sub = Keyboard.addListener("keyboardDidHide", finish);
      setTimeout(finish, 500);
      Keyboard.dismiss();
    });
  const { t } = useTranslation();

  const validateForm = (): boolean => {
    if (!email.trim()) {
      setError(t("auth.validation.emailRequired"));
      return false;
    }

    // メールアドレス形式の簡易チェック
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(email)) {
      setError(t("auth.errorMap.invalidEmail"));
      return false;
    }

    if (!password) {
      setError(t("auth.validation.passwordRequired"));
      return false;
    }

    return true;
  };

  const handleSubmit = async () => {
    if (!validateForm()) {
      return;
    }

    // キーボードを閉じ切ってから送る。キーボードを開いたまま (確定キーで) ログインすると、
    // キーボード回避の余白が変わっている最中にログイン画面ごと消え、Android でまれに落ちていた
    // (Fabric: "Unable to find viewState for tag"。AI テスターで 3 回に 1 回程度再現、logcat で確認)
    await dismissKeyboardAndWait();

    setLoading(true);
    setError(null);

    try {
      const { error } = await signIn(email, password);
      if (error) {
        setError(formatAuthError(t, error));
      } else {
        onSuccess?.();
      }
    } catch {
      setError(t("auth.errors.unexpected"));
    } finally {
      setLoading(false);
    }
  };

  return (
    <FormKeyboardAvoidingView style={{ flex: 1 }} hasNativeHeader={false}>
      {/* SignupForm と同じく ScrollView で包む。キーボード表示中や小さい画面でも
          ログインボタンまでスクロールでき、keyboardShouldPersistTaps でキーボードを
          開いたままボタンを 1 回のタップで押せる */}
      <ScrollView
        ref={scrollViewRef}
        style={styles.scroll}
        contentContainerStyle={[styles.container, embedded && styles.containerEmbedded]}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
      <View style={styles.formContainer}>
        {!embedded && (
          <View style={styles.header}>
            <Text style={styles.title}>{t("auth.signin.emailMethodTitle")}</Text>
          </View>
        )}

        {error && (
          <View style={styles.errorContainer}>
            <Text style={styles.errorText}>{error}</Text>
          </View>
        )}

        <View style={styles.form}>
          <View style={styles.inputGroup}>
            <Text style={styles.label}>{t("auth.fields.email")}</Text>
            <TextInput
              style={styles.input}
              placeholder={t("auth.fields.emailPlaceholder")}
              placeholderTextColor="#9CA3AF"
              value={email}
              onChangeText={(text) => {
                setEmail(text);
                onEmailChange?.(text);
              }}
              autoCapitalize="none"
              autoComplete="email"
              keyboardType="email-address"
              textContentType="emailAddress"
              returnKeyType="next"
              submitBehavior="submit"
              onSubmitEditing={() => passwordInputRef.current?.focus()}
              editable={!loading}
              testID="login-email-input"
            />
          </View>

          <View style={styles.inputGroup}>
            <Text style={styles.label}>{t("auth.fields.password")}</Text>
            <TextInput
              ref={passwordInputRef}
              onFocus={() => {
                isPasswordFocusedRef.current = true;
                if (Keyboard.isVisible()) scrollToLoginButton();
              }}
              onBlur={() => {
                isPasswordFocusedRef.current = false;
              }}
              style={styles.input}
              placeholder={t("auth.fields.password")}
              placeholderTextColor="#9CA3AF"
              value={password}
              onChangeText={setPassword}
              secureTextEntry
              autoCapitalize="none"
              autoComplete="password"
              textContentType="password"
              returnKeyType="go"
              onSubmitEditing={() => {
                if (!loading) void handleSubmit();
              }}
              editable={!loading}
              testID="login-password-input"
            />
          </View>

          <Pressable
            style={[styles.button, loading && styles.buttonDisabled]}
            onPress={handleSubmit}
            disabled={loading}
            accessibilityRole="button"
            accessibilityLabel={t("auth.emailAuth.submitLogin")}
            accessibilityState={{ disabled: loading }}
            testID="login-submit-button"
          >
            {loading ? (
              <ActivityIndicator color="#FFFFFF" />
            ) : (
              <Text style={styles.buttonText}>{t("auth.emailAuth.submitLogin")}</Text>
            )}
          </Pressable>

          {onResetPassword && (
            <Pressable
              style={styles.linkContainer}
              onPress={onResetPassword}
              accessibilityRole="button"
              accessibilityLabel={t("auth.forgotPassword")}
            >
              <Text style={styles.linkText}>{t("auth.forgotPassword")}</Text>
            </Pressable>
          )}
        </View>
      </View>
      </ScrollView>
    </FormKeyboardAvoidingView>
  );
};

const styles = StyleSheet.create({
  scroll: {
    flex: 1,
    backgroundColor: "#EFF6FF",
  },
  container: {
    // flex ではなく flexGrow: 縦に余裕があれば中央寄せ、キーボード表示中は
    // ボタンまでスクロールできる (SignupForm と同じ)
    flexGrow: 1,
    justifyContent: "center",
    alignItems: "center",
    padding: 20,
    backgroundColor: "#EFF6FF",
  },
  containerEmbedded: {
    // メール画面ではタブのすぐ下に置く (新規登録側と同じ位置。中央寄せだと切り替えで跳ねる)
    justifyContent: "flex-start",
  },
  formContainer: {
    width: "100%",
    maxWidth: 400,
    backgroundColor: "#FFFFFF",
    borderRadius: 16,
    padding: 24,
    shadowColor: "#000",
    shadowOffset: {
      width: 0,
      height: 2,
    },
    shadowOpacity: 0.1,
    shadowRadius: 8,
    elevation: 4,
  },
  header: {
    marginBottom: 24,
    alignItems: "center",
  },
  title: {
    fontSize: 28,
    fontWeight: "bold",
    color: "#111827",
    marginBottom: 8,
  },
  errorContainer: {
    backgroundColor: "#FEF2F2",
    borderColor: "#FECACA",
    borderWidth: 1,
    borderRadius: 8,
    padding: 12,
    marginBottom: 16,
  },
  errorText: {
    color: "#DC2626",
    fontSize: 14,
    lineHeight: 20,
  },
  form: {
    gap: 16,
  },
  inputGroup: {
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
  button: {
    backgroundColor: "#2563EB",
    borderRadius: 8,
    padding: 14,
    alignItems: "center",
    justifyContent: "center",
    marginTop: 8,
  },
  buttonDisabled: {
    opacity: 0.5,
  },
  buttonText: {
    color: "#FFFFFF",
    fontSize: 16,
    fontWeight: "600",
  },
  linkContainer: {
    marginTop: 16,
    alignItems: "center",
  },
  linkText: {
    color: "#2563EB",
    fontSize: 14,
    fontWeight: "500",
  },
});

/**
 * ログインフォーム
 * - onResetPassword未指定: ナビゲーション内で使用（useNavigationでResetPasswordに遷移）
 * - onResetPassword指定: ナビゲーション外で使用（今はアプリ内に呼び出しは無い）
 */
export const LoginForm: React.FC<LoginFormProps> = ({ onResetPassword, ...rest }) => {
  if (onResetPassword !== undefined) {
    return <LoginFormContent {...rest} onResetPassword={onResetPassword} />;
  }
  return <LoginFormWithNavigation {...rest} />;
};

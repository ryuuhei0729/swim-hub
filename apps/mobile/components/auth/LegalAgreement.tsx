import React from "react";
import { Text, StyleSheet, Linking } from "react-native";
import { useTranslation } from "react-i18next";

/** 利用規約・プライバシーポリシーへの同意文 (入口と新規登録で共有) */
export const LegalAgreement: React.FC = () => {
  const { t } = useTranslation();
  return (
    <Text style={styles.text}>
      {t("auth.legal.agreePrefix")}
      <Text style={styles.link} onPress={() => Linking.openURL("https://swim-hub.app/terms")}>
        {t("auth.legal.termsOfService")}
      </Text>
      {t("auth.legal.conjunction")}
      <Text style={styles.link} onPress={() => Linking.openURL("https://swim-hub.app/privacy")}>
        {t("auth.legal.privacyPolicy")}
      </Text>
      {t("auth.legal.agreeSuffix")}
    </Text>
  );
};

const styles = StyleSheet.create({
  text: {
    fontSize: 12,
    color: "#9CA3AF",
    textAlign: "center",
    lineHeight: 18,
  },
  link: {
    color: "#2563EB",
    fontWeight: "500",
  },
});

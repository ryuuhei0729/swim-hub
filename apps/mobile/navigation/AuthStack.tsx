import React from "react";
import { createNativeStackNavigator } from "@react-navigation/native-stack";
import type { AuthStackParamList } from "./types";
import { WelcomeScreen } from "@/screens/WelcomeScreen";
import { EmailAuthScreen } from "@/screens/EmailAuthScreen";
import { ResetPasswordScreen } from "@/screens/ResetPasswordScreen";

const Stack = createNativeStackNavigator<AuthStackParamList>();

/**
 * 認証関連のスタックナビゲーター
 * 未認証ユーザー向けの画面遷移を管理
 */
export const AuthStack: React.FC = () => {
  return (
    <Stack.Navigator
      initialRouteName="Welcome"
      screenOptions={{
        headerShown: false,
        contentStyle: {
          backgroundColor: "#EFF6FF",
        },
      }}
    >
      <Stack.Screen name="Welcome" component={WelcomeScreen} />
      <Stack.Screen name="EmailAuth" component={EmailAuthScreen} />
      <Stack.Screen name="ResetPassword" component={ResetPasswordScreen} />
    </Stack.Navigator>
  );
};

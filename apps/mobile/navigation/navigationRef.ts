import { createNavigationContainerRef } from "@react-navigation/native";
import type { RootStackParamList } from "./types";

/** NavigationContainer の外 (リンクの受信など) から画面を開くための ref */
export const navigationRef = createNavigationContainerRef<RootStackParamList>();

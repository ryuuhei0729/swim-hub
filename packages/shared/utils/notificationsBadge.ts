/** お知らせ画面を最後に開いた時刻 (ISO 8601) の保存先のキー。ユーザーごとに分ける (mobile は AsyncStorage) */
export function notificationsLastOpenedStorageKey(userId: string): string {
  return `swimhub:notifications:lastOpenedAt:${userId}`;
}

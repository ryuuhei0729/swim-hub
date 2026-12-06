import { create } from "zustand";
import type { HandoffLink } from "@/lib/handoff-link";

interface HandoffInboxState {
  /** 開くのを待っているリンク (メモリだけ。アプリを終了すると消える) */
  pending: HandoffLink | null;
  /** 後から来たものが勝つ */
  push: (link: HandoffLink) => void;
  /** 取り出して空にする */
  take: () => HandoffLink | null;
}

export const useHandoffInboxStore = create<HandoffInboxState>((set, get) => ({
  pending: null,
  push: (link) => set({ pending: link }),
  take: () => {
    const { pending } = get();
    if (pending) set({ pending: null });
    return pending;
  },
}));

"use client";

import { useEffect, useRef, type ReactNode } from "react";

import type { Demo } from "./copy";
import type { AppText } from "./copy/appText";
import { mount } from "./js/main.js";

/** js/ に渡す、その言語の文言。app は端末に映すアプリの文言、demo は作り話 */
export interface LpText {
  app: AppText;
  demo: Demo;
}

/**
 * LP の外枠と起動。
 * 中身 (Lp) は動かない HTML で、動きは js/ が DOM に直接書く。React は起動と後片付けだけを受け持つ。
 */
export default function LpMount({ text, children }: { text: LpText; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  // 言語が変わると layout.tsx の key で作り直されるので、text は最初の1回だけ読む
  const first = useRef(text);

  useEffect(() => {
    if (ref.current) return mount(ref.current, first.current);
  }, []);

  // ページ内リンク (<a href="#price"> など) で積まれた履歴には Next.js の情報が付かない。そのままだと、
  // 続けてサイト内リンクで移った後に「戻る」を押しても、URL だけが変わって LP に戻らない。
  // replaceState は Next.js が包んでいて、呼ぶとその情報が付く
  useEffect(() => {
    const adopt = () => {
      if (!history.state) history.replaceState(null, "", location.href);
    };
    addEventListener("hashchange", adopt);
    return () => removeEventListener("hashchange", adopt);
  }, []);

  return (
    <div ref={ref} className="lp-root">
      {children}
    </div>
  );
}

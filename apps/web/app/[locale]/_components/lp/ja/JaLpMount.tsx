"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { mount } from "./js/main.js";

/**
 * 日本語 LP の外枠と起動。
 * 中身 (JaLp) は動かない HTML で、動きは js/ が DOM に直接書く。React は起動と後片付けだけを受け持つ。
 */
export default function JaLpMount({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (ref.current) return mount(ref.current);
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
    <div ref={ref} className="lp-ja">
      {children}
    </div>
  );
}

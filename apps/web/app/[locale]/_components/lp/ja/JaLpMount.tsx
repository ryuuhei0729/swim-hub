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

  return (
    <div ref={ref} className="lp-ja">
      {children}
    </div>
  );
}

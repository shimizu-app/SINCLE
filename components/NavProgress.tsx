"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { C } from "@/lib/design";

/**
 * 画面の移動中に、いちばん上に細い線を走らせる。
 *
 * リンクを押してから次の画面が届くまで、何も変わらないと「押せていない」ように見える。
 * 押した瞬間に線を出し、行き先（パスか ? 以降）が変わったら消す。
 * すぐ届いたときにチラつかないよう、出すのは少しだけ遅らせる。
 */
export function NavProgress() {
  const pathname = usePathname();
  const search = useSearchParams().toString();
  const [busy, setBusy] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const giveUp = useRef<ReturnType<typeof setTimeout> | null>(null);

  // 行き先に着いた
  useEffect(() => {
    if (timer.current) clearTimeout(timer.current);
    if (giveUp.current) clearTimeout(giveUp.current);
    setBusy(false);
  }, [pathname, search]);

  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as HTMLElement | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!a || a.target === "_blank" || a.hasAttribute("download")) return;

      let url: URL;
      try {
        url = new URL(a.href, window.location.href);
      } catch {
        return;
      }
      if (url.origin !== window.location.origin) return;
      // 同じ場所（# だけの移動も）なら何も起きない
      if (url.pathname === window.location.pathname && url.search === window.location.search) return;

      if (timer.current) clearTimeout(timer.current);
      if (giveUp.current) clearTimeout(giveUp.current);
      timer.current = setTimeout(() => setBusy(true), 90);
      // 移動が取りやめになっても、出しっぱなしにしない
      giveUp.current = setTimeout(() => setBusy(false), 12_000);
    };
    document.addEventListener("click", onClick);
    return () => {
      document.removeEventListener("click", onClick);
      if (timer.current) clearTimeout(timer.current);
      if (giveUp.current) clearTimeout(giveUp.current);
    };
  }, []);

  if (!busy) return null;
  return (
    <div
      className="fixed top-0 left-0 right-0 z-50 overflow-hidden pointer-events-none"
      style={{ height: 3, background: "transparent" }}
      role="progressbar"
      aria-label="読み込んでいます"
    >
      <div className="nav-progress" style={{ height: "100%", background: C.purple }} />
    </div>
  );
}

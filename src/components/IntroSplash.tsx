"use client";

import { useEffect, useRef, useState } from "react";
import { Logo } from "./Logo";

/**
 * Once-a-visit intro: the Edward.co logo, full screen. The three bars draw in,
 * the wordmark rises, it holds, then the whole logo shrinks and flies (FLIP:
 * measured translate + scale) onto the header logo while the backdrop fades.
 *
 * Whether it plays is decided before first paint by the inline script in
 * layout.tsx (<html data-intro="play|skip">): without script, after the first
 * visit, or under reduced motion it never shows. Click or any key skips it.
 * Add ?intro to the URL to replay it.
 */
export function IntroSplash() {
  const [gone, setGone] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const logo = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const html = document.documentElement;
    if (html.dataset.intro !== "play") return;
    try {
      sessionStorage.setItem("edwardco.intro", "1");
    } catch {}

    const timers: number[] = [];
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      timers.forEach(clearTimeout);
      html.dataset.intro = "done"; // reveals the header logo, starts the page's own entrance
      setGone(true);
    };

    const fly = () => {
      const target = document.getElementById("brand-logo");
      const w = logo.current?.firstElementChild as HTMLElement | null;
      if (!target || !w || !root.current) return finish();
      // Pin the logo where it stands (fixed, out of the flow) so nothing that
      // moves afterwards can shift its start point; fly it on the next frame.
      const a = w.getBoundingClientRect();
      Object.assign(w.style, { position: "fixed", left: `${a.left}px`, top: `${a.top}px`, margin: "0", transformOrigin: "0 0" });
      requestAnimationFrame(() => {
        const b = target.getBoundingClientRect();
        const scale = b.height / a.height;
        w.style.transition = "transform 1000ms cubic-bezier(.65,0,.35,1)";
        w.style.transform = `translate(${b.left - a.left}px, ${b.top - a.top}px) scale(${scale})`;
        root.current?.classList.add("is-leaving");
      });
      timers.push(window.setTimeout(finish, 1080));
    };

    timers.push(window.setTimeout(fly, 1650));
    const skip = () => finish();
    const el = root.current;
    window.addEventListener("keydown", skip);
    el?.addEventListener("click", skip);
    return () => {
      timers.forEach(clearTimeout);
      window.removeEventListener("keydown", skip);
      el?.removeEventListener("click", skip);
    };
  }, []);

  if (gone) return null;
  return (
    <div ref={root} className="intro" aria-hidden="true">
      <div className="intro__bg" />
      <div ref={logo} className="intro__logo">
        <Logo animated />
      </div>
    </div>
  );
}

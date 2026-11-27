"use client";

import { useEffect, useRef, useState } from "react";
import { Logo } from "./Logo";

/**
 * Once-a-visit intro: the Edward.co logo, full screen. The three bars draw in,
 * the wordmark rises, it holds, then it slides off to the left while the
 * backdrop fades and the header logo slides in from the right.
 *
 * Whether it plays is decided before first paint by the inline script in
 * layout.tsx (<html data-intro="play|skip">): without script, after the first
 * visit, or under reduced motion it never shows. Click or any key skips it.
 * Add ?intro to the URL to replay it.
 */
export function IntroSplash() {
  const [gone, setGone] = useState(false);
  const root = useRef<HTMLDivElement>(null);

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

    const leave = () => {
      const target = document.getElementById("brand-logo");
      if (!target || !root.current) return finish();
      // big logo slides out to the left (CSS), header logo slides in from the right
      root.current.classList.add("is-leaving");
      target.classList.add("logo--enter");
      // the page's own entrance starts 0.5s into the exit
      timers.push(window.setTimeout(() => (html.dataset.intro = "leaving"), 500));
      target.addEventListener("animationend", () => target.classList.remove("logo--enter"), { once: true });
      timers.push(window.setTimeout(finish, 1050));
    };

    timers.push(window.setTimeout(leave, 1650));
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
      <div className="intro__logo">
        <Logo animated />
      </div>
    </div>
  );
}

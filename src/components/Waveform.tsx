"use client";

import { useEffect, useRef, type RefObject } from "react";

/**
 * Live audio waveform: mirrored frequency bars for the active speaker.
 * Reads both analysers every frame and renders whichever is louder, tinted by
 * speaker (user = ink, assistant = accent). Idle → gentle flat line.
 */
export function Waveform({ mic, out, active }: { mic: RefObject<AnalyserNode | null>; out: RefObject<AnalyserNode | null>; active: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    const g = c.getContext("2d");
    if (!g) return;
    let raf = 0;
    const bars = 48;
    const smooth = new Float32Array(bars);
    const buf = new Uint8Array(512);
    const css = getComputedStyle(document.documentElement);
    const accent = css.getPropertyValue("--accent").trim() || "#4f46e5";
    const ink = css.getPropertyValue("--ink-2").trim() || "#334155";

    const level = (a: AnalyserNode | null) => {
      if (!a) return { lvl: 0, data: null as Uint8Array | null };
      const data = new Uint8Array(a.frequencyBinCount);
      a.getByteFrequencyData(data);
      let sum = 0;
      for (let i = 0; i < data.length; i++) sum += data[i];
      return { lvl: sum / data.length / 255, data };
    };

    const draw = () => {
      const dpr = window.devicePixelRatio || 1;
      const w = c.clientWidth,
        h = c.clientHeight;
      if (w < 100 || h <= 0) {
        // hidden or not laid out yet: bar width would go negative
        raf = requestAnimationFrame(draw);
        return;
      }
      if (c.width !== w * dpr) {
        c.width = w * dpr;
        c.height = h * dpr;
      }
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, w, h);
      const m = level(mic.current);
      const o = level(out.current);
      const src = o.lvl > m.lvl * 0.8 ? o : m;
      const color = src === o && o.lvl > 0.01 ? accent : ink;
      const data = src.data ?? buf;
      const gap = 3;
      const bw = (w - gap * (bars - 1)) / bars;
      for (let i = 0; i < bars; i++) {
        // use the lower ~60% of the spectrum (voice band), mirrored around the centre
        const mirror = Math.abs(i - bars / 2) / (bars / 2);
        const idx = Math.floor((1 - mirror) * data.length * 0.35);
        const v = active ? (data[idx] ?? 0) / 255 : 0;
        smooth[i] = smooth[i] * 0.75 + v * 0.25;
        const bh = Math.max(3, smooth[i] * h * 0.95);
        g.fillStyle = color;
        g.globalAlpha = 0.35 + smooth[i] * 0.65;
        const x = i * (bw + gap);
        const y = (h - bh) / 2;
        g.beginPath();
        g.roundRect(x, y, bw, bh, bw / 2);
        g.fill();
      }
      g.globalAlpha = 1;
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [mic, out, active]);

  return <canvas ref={canvas} className="h-16 w-full" aria-label="Live audio waveform" role="img" />;
}

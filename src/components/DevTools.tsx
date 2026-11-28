"use client";

import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type PointerEvent as ReactPointerEvent } from "react";
import type { Chaos } from "@/lib/types";
import { FaultPanel, faultsActive, faultSummary } from "./FaultPanel";
import { ActivityIcon, ChevronIcon, RefreshIcon, WrenchIcon, ZapIcon } from "./icons";

/**
 * Developer tools: a round floating button (in the spirit of Expo Go's dev menu
 * or iOS AssistiveTouch) that holds the demo-only controls: observability, fault
 * injection and a fresh conversation. Clients never need these, so they stay out
 * of the header. Drag it anywhere; on release it snaps to the nearer side, and
 * the position is remembered per browser. Tap (or Enter) opens the menu.
 * Hidden entirely when NEXT_PUBLIC_DEV_TOOLS=false (see page.tsx).
 */

const SIZE = 52;
const MARGIN = 12;
const DRAG_THRESHOLD = 6; // px of movement before a press becomes a drag
const STORE_KEY = "edwardco.devtools.pos";

type Pos = { side: "left" | "right"; y: number }; // y: centre of the button as a fraction of viewport height
const DEFAULT_POS: Pos = { side: "left", y: 0.5 };

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

function loadPos(): Pos {
  try {
    const p = JSON.parse(localStorage.getItem(STORE_KEY) ?? "null") as Pos | null;
    if (p && (p.side === "left" || p.side === "right") && typeof p.y === "number") return { side: p.side, y: clamp(p.y, 0, 1) };
  } catch {}
  return DEFAULT_POS;
}

const noopSubscribe = () => () => {};

function savePos(p: Pos) {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(p));
  } catch {}
}

export function DevTools({
  chaos,
  setChaos,
  drawerOpen,
  onToggleDrawer,
  traceCount,
  onNewConversation,
}: {
  chaos: Chaos;
  setChaos: (c: Chaos) => void;
  drawerOpen: boolean;
  onToggleDrawer: () => void;
  traceCount: number;
  onNewConversation: () => void;
}) {
  // false during SSR and hydration, true afterwards: the button needs window and localStorage
  const mounted = useSyncExternalStore(noopSubscribe, () => true, () => false);
  const [pos, setPos] = useState<Pos>(() => (typeof window === "undefined" ? DEFAULT_POS : loadPos()));
  const [drag, setDrag] = useState<{ x: number; y: number } | null>(null);
  const [open, setOpen] = useState(false);
  const [faultsOpen, setFaultsOpen] = useState(false);
  const [menuStyle, setMenuStyle] = useState<CSSProperties>({});
  const fab = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const press = useRef<{ px: number; py: number; ox: number; oy: number; moved: boolean } | null>(null);
  const suppressClick = useRef(false);
  const dragPos = useRef<{ x: number; y: number } | null>(null); // mirrors `drag` for the pointer-up handler

  // ── drag ────────────────────────────────────────────────────────────────
  const onPointerDown = (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0) return;
    const r = e.currentTarget.getBoundingClientRect();
    press.current = { px: e.clientX, py: e.clientY, ox: r.left, oy: r.top, moved: false };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: ReactPointerEvent<HTMLButtonElement>) => {
    const p = press.current;
    if (!p) return;
    const dx = e.clientX - p.px;
    const dy = e.clientY - p.py;
    if (!p.moved && Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
    if (!p.moved) {
      p.moved = true;
      setOpen(false);
    }
    dragPos.current = {
      x: clamp(p.ox + dx, MARGIN, window.innerWidth - SIZE - MARGIN),
      y: clamp(p.oy + dy, MARGIN, window.innerHeight - SIZE - MARGIN),
    };
    setDrag(dragPos.current);
  };
  const endPress = () => {
    const p = press.current;
    press.current = null;
    if (!p?.moved) return;
    suppressClick.current = true; // the click that follows a drag must not toggle the menu
    const d = dragPos.current;
    dragPos.current = null;
    setDrag(null);
    if (!d) return;
    const next: Pos = { side: d.x + SIZE / 2 < window.innerWidth / 2 ? "left" : "right", y: clamp((d.y + SIZE / 2) / window.innerHeight, 0, 1) };
    setPos(next);
    savePos(next);
  };
  const onClick = () => {
    if (suppressClick.current) {
      suppressClick.current = false;
      return;
    }
    setOpen((o) => !o);
  };

  // ── menu placement ────────────────────────────────────────────────────
  // Wide screens: beside the button, shifted vertically so the whole menu fits.
  // Narrow screens: full width above or below the button, whichever half has more room.
  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const r = fab.current?.getBoundingClientRect();
      const m = menu.current;
      if (!r || !m) return;
      const w = window.innerWidth;
      const h = window.innerHeight;
      const style: CSSProperties = {};
      if (w >= 560) {
        const gap = MARGIN + SIZE + 10;
        Object.assign(style, pos.side === "left" ? { left: gap } : { right: gap });
        const height = Math.min(m.scrollHeight, h - 2 * MARGIN);
        Object.assign(style, { top: clamp(r.top, MARGIN, h - height - MARGIN), maxHeight: h - 2 * MARGIN });
      } else {
        Object.assign(style, pos.side === "left" ? { left: MARGIN } : { right: MARGIN });
        if (r.top + SIZE / 2 < h / 2) {
          const top = r.bottom + 10;
          Object.assign(style, { top, maxHeight: h - top - MARGIN });
        } else {
          Object.assign(style, { bottom: h - r.top + 10, maxHeight: r.top - 10 - MARGIN });
        }
      }
      setMenuStyle(style);
    };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [open, pos, faultsOpen]);

  // ── close on outside press / Esc ─────────────────────────────────────────
  useEffect(() => {
    if (!open) return;
    const down = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!menu.current?.contains(t) && !fab.current?.contains(t)) setOpen(false);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      fab.current?.focus();
    };
    document.addEventListener("pointerdown", down);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("pointerdown", down);
      document.removeEventListener("keydown", key);
    };
  }, [open]);

  if (!mounted) return null;

  const active = faultsActive(chaos);
  const fabStyle: CSSProperties = drag
    ? { left: drag.x, top: drag.y }
    : {
        left: pos.side === "left" ? MARGIN : `calc(100% - ${SIZE + MARGIN}px)`,
        top: `clamp(${MARGIN}px, calc(${(pos.y * 100).toFixed(2)}% - ${SIZE / 2}px), calc(100% - ${SIZE + MARGIN}px))`,
      };

  return (
    <>
      <button
        ref={fab}
        type="button"
        className={`devfab ${drag ? "is-dragging" : ""}`}
        style={fabStyle}
        aria-label={`Developer tools${active ? " (faults on)" : ""}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls="devtools-menu"
        title="Developer tools · drag to move"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endPress}
        onPointerCancel={endPress}
        onClick={onClick}
      >
        <WrenchIcon width={22} height={22} />
        {active && <span className="devfab__dot" aria-hidden />}
      </button>

      {open && (
        <div ref={menu} id="devtools-menu" role="dialog" aria-label="Developer tools" className="devmenu" style={menuStyle} data-devtools-open="true">
          <div className="px-4 pb-2 pt-3.5">
            <div className="text-[14px] font-medium text-[var(--ink)]">Developer tools</div>
            <p className="text-[13px] text-[var(--muted)]">Demo controls, not part of the client experience.</p>
          </div>
          <div className="px-1.5 pb-1.5">
            <button
              className="devmenu__row"
              aria-pressed={drawerOpen}
              onClick={() => {
                onToggleDrawer();
                setOpen(false);
              }}
            >
              <span className="devmenu__icon">
                <ActivityIcon width={16} height={16} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[15px] text-[var(--ink)]">Observability</span>
                <span className="block text-[13px] text-[var(--muted)]">Traces, latency, tokens, cost</span>
              </span>
              <span className="font-[family-name:var(--font-code)] text-[13px] tabular-nums text-[var(--muted)]">{drawerOpen ? "Open" : traceCount || ""}</span>
            </button>

            <button className="devmenu__row" aria-expanded={faultsOpen} aria-controls="devtools-faults" onClick={() => setFaultsOpen((o) => !o)}>
              <span className={`devmenu__icon ${active ? "is-warn" : ""}`}>
                <ZapIcon width={16} height={16} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[15px] text-[var(--ink)]">Inject faults</span>
                <span className={`block truncate text-[13px] ${active ? "text-[var(--warn-ink)]" : "text-[var(--muted)]"}`}>{faultSummary(chaos)}</span>
              </span>
              <ChevronIcon width={16} height={16} className={`text-[var(--muted)] transition-transform duration-150 ${faultsOpen ? "rotate-90" : ""}`} />
            </button>
            {faultsOpen && (
              <div id="devtools-faults" className="mx-1.5 mb-2 mt-3 rounded-[var(--r-sm)] border border-[var(--line)] bg-[var(--surface-2)] p-3">
                <FaultPanel chaos={chaos} setChaos={setChaos} />
              </div>
            )}

            <button
              className="devmenu__row"
              onClick={() => {
                onNewConversation();
                setOpen(false);
              }}
            >
              <span className="devmenu__icon">
                <RefreshIcon width={16} height={16} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[15px] text-[var(--ink)]">New conversation</span>
                <span className="block text-[13px] text-[var(--muted)]">Clear the chat and session memory</span>
              </span>
            </button>
          </div>
        </div>
      )}
    </>
  );
}

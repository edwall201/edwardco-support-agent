"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ChaosMenu } from "@/components/ChaosMenu";
import { ActivityIcon, ArrowUpIcon, ChatIcon, MicIcon, RefreshIcon, StopIcon } from "@/components/icons";
import { IntroSplash } from "@/components/IntroSplash";
import { Logo } from "@/components/Logo";
import { MessageItem } from "@/components/MessageItem";
import { ObservabilityDrawer } from "@/components/ObservabilityDrawer";
import { VoiceDock } from "@/components/VoiceDock";
import { WelcomePanel } from "@/components/WelcomePanel";
import { useRealtimeVoice } from "@/hooks/useRealtimeVoice";
import { useSupportAgent } from "@/hooks/useSupportAgent";

export default function Home() {
  const agent = useSupportAgent();
  const [mode, setMode] = useState<"chat" | "voice">("chat");
  const [notice, setNotice] = useState<string | null>(null);
  // closed by default; opens with the Observability button (or a message's Trace link)
  const [drawer, setDrawer] = useState<boolean | null>(false);
  const [openTrace, setOpenTrace] = useState<string | null>(null);
  const isDrawerVisible = () => (drawer === null ? window.matchMedia("(min-width: 1024px)").matches : drawer);
  const [input, setInput] = useState("");
  const scroller = useRef<HTMLDivElement>(null);
  const textarea = useRef<HTMLTextAreaElement>(null);

  const fallbackToChat = useCallback((reason: string) => {
    setMode("chat");
    setNotice(reason);
  }, []);
  const voice = useRealtimeVoice(agent, fallbackToChat);

  // stick to bottom while streaming, unless the user scrolled up
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    if (el.scrollHeight - el.scrollTop - el.clientHeight < 160) el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
  }, [agent.messages]);

  // grow the textarea with its content
  useEffect(() => {
    const t = textarea.current;
    if (!t) return;
    t.style.height = "auto";
    t.style.height = `${Math.min(t.scrollHeight, 200)}px`;
  }, [input, mode]);

  // Esc closes the drawer
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && isDrawerVisible() && !document.querySelector("[aria-expanded='true'][aria-label='Fault injection']") && setDrawer(false);
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  });

  const switchMode = (m: "chat" | "voice") => {
    if (m === mode) return;
    setNotice(null);
    if (m === "voice") {
      agent.stop();
      setMode("voice");
      void voice.connect();
    } else {
      voice.disconnect();
      setMode("chat");
      setTimeout(() => textarea.current?.focus(), 50);
    }
  };

  const submit = () => {
    if (!input.trim() || agent.busy) return;
    void agent.send(input);
    setInput("");
  };

  const showTrace = (id: string) => {
    setDrawer(true);
    setOpenTrace(id);
    setTimeout(() => document.getElementById(`trace-${id}`)?.scrollIntoView({ behavior: "smooth", block: "start" }), 450);
  };

  const st = agent.state;
  const empty = agent.messages.length === 0;

  const composer = (
    <div className="space-y-2.5">
      {notice && (
        <div role="status" className="flex items-center justify-between gap-3 rounded-[var(--r-md)] bg-[var(--warn-soft)] px-3.5 py-2.5 text-[14px] text-[var(--warn-ink)]">
          <span>{notice}</span>
          <button onClick={() => setNotice(null)} className="link shrink-0 text-[14px] !text-[var(--warn-ink)]">
            Dismiss
          </button>
        </div>
      )}
      <div className="composer">
        {mode === "voice" ? (
          <VoiceDock voice={voice} />
        ) : (
          <>
            <label htmlFor="composer" className="sr-only">
              Message to Nova
            </label>
            <textarea
              id="composer"
              ref={textarea}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  submit();
                }
              }}
              rows={1}
              placeholder={empty ? "How can we help with your engagement today?" : "Reply to Nova"}
              className="block max-h-[200px] min-h-[56px] w-full resize-none bg-transparent px-4 pb-1 pt-4 text-[16px] leading-relaxed text-[var(--ink)] outline-none placeholder:text-[var(--muted)]"
            />
          </>
        )}
        <div className="flex items-center justify-between gap-2 px-2.5 pb-2.5 pt-1">
          <div className="seg !border-0 !bg-[var(--chip)]" role="tablist" aria-label="Conversation mode" data-active={mode === "voice" ? "1" : "0"}>
            <span className="seg__ind" aria-hidden />
            {(["chat", "voice"] as const).map((m) => (
              <button key={m} role="tab" aria-selected={mode === m} onClick={() => switchMode(m)} className="!h-8 !px-3 !text-[14px]">
                {m === "chat" ? <ChatIcon width={14} height={14} /> : <MicIcon width={14} height={14} />} {m === "chat" ? "Chat" : "Voice"}
              </button>
            ))}
          </div>
          {mode === "chat" &&
            (agent.busy ? (
              <button onClick={agent.stop} className="btn btn--secondary !h-9 !w-9 !rounded-[10px] !p-0" aria-label="Stop the answer">
                <StopIcon width={14} height={14} />
              </button>
            ) : (
              <button onClick={submit} disabled={!input.trim()} className="btn btn--primary !h-9 !w-9 !rounded-[10px] !p-0" aria-label="Send message">
                <ArrowUpIcon width={18} height={18} />
              </button>
            ))}
        </div>
      </div>
    </div>
  );

  return (
    <div className="flex h-dvh overflow-hidden bg-[var(--bg)]">
      <IntroSplash />
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-16 shrink-0 items-center gap-4 border-b border-[var(--line)] bg-[var(--bg)] px-4 sm:px-6">
          <a href="#top" className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-3 focus:z-50 focus:rounded-[var(--r-sm)] focus:bg-[var(--surface)] focus:px-3 focus:py-2">
            Skip to the conversation
          </a>
          <Logo id="brand-logo" className="text-[27px]" />

          <div className="ml-auto flex items-center gap-2">
            {st.verifiedCustomerId && (
              <span className="mr-2 hidden items-center gap-2 text-[14px] text-[var(--ink-2)] md:inline-flex" title={`Verified client ${st.verifiedCustomerId}`}>
                <span className="size-2 rounded-full bg-[var(--ok)]" aria-hidden />
                {st.customerName}
                {st.tier && <span className="text-[var(--muted)]">· {st.tier}</span>}
              </span>
            )}
            <ChaosMenu chaos={agent.chaos} setChaos={agent.setChaos} />
            <button
              onClick={() => {
                voice.disconnect();
                setMode("chat");
                void agent.reset();
              }}
              aria-label="Start a new conversation"
              title="New conversation"
              className="btn btn--secondary btn--icon"
            >
              <RefreshIcon />
            </button>
            <button
              onClick={() => setDrawer(!isDrawerVisible())}
              aria-pressed={drawer === true}
              aria-label="Observability"
              className={`btn btn--secondary max-sm:!w-11 max-sm:!px-0 ${drawer === true ? "is-on" : drawer === null ? "lg:border-[var(--ink)] lg:bg-[color-mix(in_srgb,var(--ink)_6%,var(--surface))]" : ""}`}
            >
              <ActivityIcon width={16} height={16} /> <span className="hidden sm:inline">Observability</span>
              {agent.traces.length > 0 && <span className="hidden font-[family-name:var(--font-code)] text-[13px] tabular-nums text-[var(--muted)] sm:inline">{agent.traces.length}</span>}
            </button>
          </div>
        </header>

        <main id="top" ref={scroller} className="flex-1 overflow-y-auto px-4 sm:px-6">
          {empty ? (
            <WelcomePanel onPick={(t) => (mode === "chat" ? agent.send(t) : setInput(t))} composer={composer} />
          ) : (
            <div className="mx-auto max-w-[720px] space-y-8 pb-10 pt-8">
              {agent.messages.map((m) => (
                <MessageItem key={m.id} m={m} onRetry={(t) => agent.send(t, { isRetry: true })} onShowTrace={showTrace} />
              ))}
            </div>
          )}
        </main>

        {!empty && (
          <div className="shrink-0 bg-[var(--bg)] px-4 pb-[max(12px,env(safe-area-inset-bottom))] sm:px-6">
            <div className="mx-auto max-w-[720px]">
              {composer}
              <p className="mt-2 text-center text-[13px] text-[var(--muted)]">Nova can make mistakes. Account changes always ask you to confirm first.</p>
            </div>
          </div>
        )}
      </div>

      <ObservabilityDrawer open={drawer} onClose={() => setDrawer(false)} traces={agent.traces} openId={openTrace} setOpenId={setOpenTrace} state={agent.state} />
    </div>
  );
}

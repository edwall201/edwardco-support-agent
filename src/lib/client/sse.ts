import type { AgentEvent } from "../types";

/** Parse a text/event-stream fetch body into AgentEvents. Calls onIdle if no bytes arrive for idleMs. */
export async function* readSSE(res: Response, idleMs: number, onIdle: () => void): AsyncGenerator<AgentEvent> {
  if (!res.body) return;
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  let timer = setTimeout(onIdle, idleMs);
  try {
    while (true) {
      const { value, done } = await reader.read();
      clearTimeout(timer);
      if (done) break;
      timer = setTimeout(onIdle, idleMs);
      buf += dec.decode(value, { stream: true });
      let i: number;
      while ((i = buf.indexOf("\n\n")) >= 0) {
        const raw = buf.slice(0, i);
        buf = buf.slice(i + 2);
        for (const line of raw.split("\n")) {
          if (!line.startsWith("data: ")) continue; // ": ping" keepalives are ignored
          try {
            yield JSON.parse(line.slice(6)) as AgentEvent;
          } catch {
            /* partial / malformed frame — skip */
          }
        }
      }
    }
  } finally {
    clearTimeout(timer);
  }
}

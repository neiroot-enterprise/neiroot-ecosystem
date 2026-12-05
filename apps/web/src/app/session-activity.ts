import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { api, APIError } from "@/shared/api/client";
import type { components } from "@/shared/api/schema.gen";

export const sessionKey = ["session-v2"] as const;
export type BrowserSession = components["schemas"]["SessionV2"] & { deadline?: number };

function deadlineFrom(response: Response, started: number) {
  const value = response.headers.get("X-Neiroot-Session-Remaining-Ms");
  if (value === null || !Number.isSafeInteger(Number(value))) return undefined;
  return Number(value) > 0 ? started + Number(value) : 0;
}

export async function readSession(signal: AbortSignal): Promise<BrowserSession> {
  const started = Date.now();
  let deadline: number | undefined;
  const session = await api<BrowserSession>("/api/v2/session", { signal }, (response) => {
    deadline = deadlineFrom(response, started);
  });
  return { ...session, deadline };
}

const interval = 30_000;
const interactions = ["pointerdown", "pointermove", "keydown", "input", "wheel", "touchmove"];

// Send the first interaction promptly, then coalesce continuous input. The
// trailing request reports the age of the last event, including any sleep.
export function useSessionActivity(csrf: string | undefined) {
  const client = useQueryClient();
  useEffect(() => {
    if (!csrf) return;
    const channel = typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel("neiroot-session");
    let pending: number | undefined;
    let nextSend = 0;
    let timer: number | undefined;
    let sending = false;
    let stopped = false;

    function current() {
      const value = client.getQueryData<BrowserSession>(sessionKey);
      return value?.authenticated && value.csrfToken === csrf ? value : undefined;
    }
    function reread() {
      void client.invalidateQueries({ queryKey: sessionKey });
    }
    channel?.addEventListener("message", reread);

    function schedule() {
      const deadline = current()?.deadline;
      if (stopped || sending || pending === undefined || !deadline || Date.now() >= deadline) return;
      const delay = nextSend - Date.now();
      if (delay <= 0) void send();
      else if (timer === undefined) timer = window.setTimeout(send, delay);
    }

    async function send() {
      window.clearTimeout(timer);
      timer = undefined;
      const started = Date.now();
      const deadline = current()?.deadline;
      if (stopped || sending || pending === undefined || !deadline || started >= deadline) return;
      const last = pending;
      pending = undefined;
      sending = true;
      nextSend = started + interval;
      try {
        let updated: number | undefined;
        await api<void>("/api/v2/session", {
          method: "POST", keepalive: true,
          headers: { "X-Neiroot-Activity-Age-Ms": String(Math.max(0, started - last)) },
        }, (response) => { updated = deadlineFrom(response, started); });
        if (stopped || !current()) return;
        // A read started before this write may still contain the old deadline.
        await client.cancelQueries({ queryKey: sessionKey });
        const active = current();
        if (active && updated !== undefined) {
          client.setQueryData<BrowserSession>(sessionKey, { ...active, deadline: updated });
          channel?.postMessage("changed");
        }
      } catch (error) {
        if (error instanceof APIError && error.status === 403) reread();
        if (!(error instanceof APIError) || error.status >= 500) {
          pending ??= last;
          if (!stopped) timer = window.setTimeout(send, interval);
        }
      } finally {
        sending = false;
        if (timer === undefined) schedule();
      }
    }

    function interact(event: Event) {
      if (!event.isTrusted || document.hidden) return;
      if (event instanceof PointerEvent && event.type === "pointermove" && !event.movementX && !event.movementY) return;
      pending = Date.now();
      schedule();
    }
    function flush() {
      if (document.hidden) void send();
    }
    for (const name of interactions) window.addEventListener(name, interact, { capture: true, passive: true });
    document.addEventListener("visibilitychange", flush);
    window.addEventListener("pagehide", send);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      channel?.close();
      for (const name of interactions) window.removeEventListener(name, interact, true);
      document.removeEventListener("visibilitychange", flush);
      window.removeEventListener("pagehide", send);
    };
  }, [client, csrf]);
}

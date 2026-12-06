import { useCallback, useEffect, useRef, useState } from 'react';
import { getToken } from './api';
import { useApp } from '../store/app';

/** Fetch-on-mount with reload; refetches when `deps` change or when a matching live event arrives. */
export function useData<T>(loader: () => Promise<T>, deps: unknown[] = [], liveEvents: string[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const loaderRef = useRef(loader);
  loaderRef.current = loader;
  const reload = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true);
    try {
      setData(await loaderRef.current());
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    void reload();
  }, deps); // eslint-disable-line react-hooks/exhaustive-deps
  const tick = useApp((s) => s.liveEventsTick);
  const last = useApp((s) => s.lastEvent);
  useEffect(() => {
    if (!tick || !last || !liveEvents.length) return;
    if (liveEvents.includes(last.event) || liveEvents.includes('*')) void reload(true);
  }, [tick]); // eslint-disable-line react-hooks/exhaustive-deps
  return { data, error, loading, reload, setData };
}

/** One SSE stream per signed-in user. Customers only receive their own events; staff receive all. */
export function useServerEvents(enabled: boolean) {
  const push = useApp((s) => s.pushEvent);
  useEffect(() => {
    if (!enabled) return;
    let es: EventSource | null = null;
    let retry = 0;
    let stopped = false;
    let timer: number | undefined;
    const names = ['ticket_updated', 'ticket_note', 'callback_updated', 'request_updated', 'handoff_updated', 'handoff_message', 'notification', 'action_pending', 'action_executed', 'inventory_updated', 'session_updated'];
    const open = () => {
      const t = getToken();
      if (!t || stopped) return;
      es = new EventSource(`/api/events?token=${encodeURIComponent(t)}`);
      es.addEventListener('connected', () => (retry = 0));
      for (const n of names) es.addEventListener(n, (ev) => {
        try {
          push(n, JSON.parse((ev as MessageEvent).data));
        } catch {
          push(n, {});
        }
      });
      es.onerror = () => {
        es?.close();
        if (stopped) return;
        retry = Math.min(retry + 1, 6);
        timer = window.setTimeout(open, 1000 * 2 ** retry);
      };
    };
    open();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      es?.close();
    };
  }, [enabled, push]);
}

export function useInterval(fn: () => void, ms: number | null) {
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => {
    if (ms === null) return;
    const id = window.setInterval(() => ref.current(), ms);
    return () => window.clearInterval(id);
  }, [ms]);
}

/**
 * Smoothly scrolls a chat/dialog container to the bottom when new content arrives,
 * without hijacking outer page scroll or pulling away when the user scrolled up to read.
 */
export function useSmartScroll(depKey: unknown) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const pinnedRef = useRef(true);
  const [showJump, setShowJump] = useState(false);

  const onScroll = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const dist = el.scrollHeight - el.scrollTop - el.clientHeight;
    const nearBottom = dist < 72;
    pinnedRef.current = nearBottom;
    setShowJump(!nearBottom);
  }, []);

  const jumpToBottom = useCallback((force = true) => {
    const el = scrollRef.current;
    if (!el) return;
    if (force) pinnedRef.current = true;
    el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
    setShowJump(false);
  }, []);

  useEffect(() => {
    if (pinnedRef.current) {
      const el = scrollRef.current;
      if (el) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
    }
  }, [depKey]);

  return { scrollRef, onScroll, showJump, jumpToBottom };
}

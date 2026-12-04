import { create } from 'zustand';
import { api, setToken } from '../lib/api';
import type { AuthUser, Meta } from '../lib/types';

export interface Toast {
  id: number;
  kind: 'success' | 'error' | 'info' | 'warning';
  title: string;
  body?: string;
}

interface AppState {
  user: AuthUser | null;
  booting: boolean;
  meta: Meta | null;
  health: { hasGeminiKey: boolean; models: Record<string, string>; counts: Record<string, number> } | null;
  toasts: Toast[];
  liveEventsTick: number; // bumps on every SSE event so views can refetch
  lastEvent: { event: string; payload: Record<string, unknown> } | null;
  setUser: (u: AuthUser | null) => void;
  setBooting: (b: boolean) => void;
  loadMeta: () => Promise<void>;
  toast: (kind: Toast['kind'], title: string, body?: string) => void;
  dismissToast: (id: number) => void;
  pushEvent: (event: string, payload: Record<string, unknown>) => void;
  logout: () => Promise<void>;
}

let toastId = 1;

export const useApp = create<AppState>((set, get) => ({
  user: null,
  booting: true,
  meta: null,
  health: null,
  toasts: [],
  liveEventsTick: 0,
  lastEvent: null,
  setUser: (user) => set({ user }),
  setBooting: (booting) => set({ booting }),
  loadMeta: async () => {
    if (get().meta) return;
    const [m, h] = await Promise.all([api.get<Meta & { ok: boolean }>('/meta'), api.get<{ hasGeminiKey: boolean; models: Record<string, string>; counts: Record<string, number> }>('/health').catch(() => null)]);
    set({ meta: m, health: h });
  },
  toast: (kind, title, body) => {
    const id = toastId++;
    set((s) => ({ toasts: [...s.toasts.slice(-3), { id, kind, title, body }] }));
    window.setTimeout(() => get().dismissToast(id), kind === 'error' ? 7000 : 4500);
  },
  dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),
  pushEvent: (event, payload) => set((s) => ({ liveEventsTick: s.liveEventsTick + 1, lastEvent: { event, payload } })),
  logout: async () => {
    try {
      await api.post('/auth/logout');
    } catch {
      /* ignore */
    }
    setToken(null);
    set({ user: null });
  },
}));

export const toast = (kind: Toast['kind'], title: string, body?: string) => useApp.getState().toast(kind, title, body);
export const toastError = (err: unknown, title = 'Something went wrong') => toast('error', title, err instanceof Error ? err.message : String(err));

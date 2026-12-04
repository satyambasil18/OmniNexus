import { create } from 'zustand';
import type { Row, TranscriptItem, TurnState } from '../lib/types';

/** State of the current assistant conversation (voice, video or text), shared by the studio panels. */
interface LiveState {
  sessionId: string | null;
  session: Row | null;
  mode: 'voice' | 'text';
  turnState: TurnState;
  inputRms: number;
  outputRms: number;
  interim: string;
  transcript: TranscriptItem[];
  latencies: number[];
  error: string | null;
  toastMsg: string | null;
  detectedLanguage: string;
  cameraOn: boolean;
  lastTools: string[];
  suggested: string[];
  bookedTicket: Row | null;
  setSession: (id: string | null, s?: Row | null) => void;
  applySession: (s: Row | null | undefined) => void;
  setMode: (m: 'voice' | 'text') => void;
  setTurn: (t: TurnState) => void;
  setLevels: (i: number, o: number) => void;
  setInterim: (t: string) => void;
  upsertTurn: (speaker: 'USER' | 'AI', text: string, final: boolean) => void;
  append: (item: Omit<TranscriptItem, 'id' | 'at'> & { id?: string }) => void;
  markCutOff: () => void;
  recordLatency: (ms: number) => void;
  setError: (e: string | null) => void;
  setToastMsg: (e: string | null) => void;
  setDetected: (l: string) => void;
  setCamera: (b: boolean) => void;
  setTools: (t: string[]) => void;
  setSuggested: (a: string[]) => void;
  setBooked: (t: Row | null) => void;
  reset: () => void;
}

const now = () => new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });
let seq = 0;

export const useLive = create<LiveState>((set) => ({
  sessionId: null,
  session: null,
  mode: 'voice',
  turnState: 'idle',
  inputRms: 0,
  outputRms: 0,
  interim: '',
  transcript: [],
  latencies: [],
  error: null,
  toastMsg: null,
  detectedLanguage: 'Auto',
  cameraOn: false,
  lastTools: [],
  suggested: [],
  bookedTicket: null,
  setSession: (sessionId, session = null) => set({ sessionId, session }),
  applySession: (s) => s && set((st) => ({ session: s, detectedLanguage: String(s.detected_language || st.detectedLanguage) })),
  setMode: (mode) => set({ mode }),
  setTurn: (turnState) => set({ turnState }),
  setLevels: (inputRms, outputRms) => set({ inputRms, outputRms }),
  setInterim: (interim) => set({ interim }),
  upsertTurn: (speaker, text, final) =>
    set((st) => {
      const list = [...st.transcript];
      const last = list[list.length - 1];
      if (last && last.speaker === speaker && !last.final) {
        list[list.length - 1] = { ...last, text: speaker === 'AI' ? last.text + text : last.text + text, final };
      } else if (text) {
        list.push({ id: `t${++seq}`, speaker, text, final, at: now() });
      }
      return { transcript: list.slice(-80) };
    }),
  append: (item) => set((st) => ({ transcript: [...st.transcript, { ...item, id: item.id || `t${++seq}`, at: now(), final: true }].slice(-80) })),
  markCutOff: () =>
    set((st) => {
      const list = [...st.transcript];
      for (let i = list.length - 1; i >= 0; i--) if (list[i].speaker === 'AI') {
        list[i] = { ...list[i], cutOff: true, final: true };
        break;
      }
      return { transcript: list };
    }),
  recordLatency: (ms) => set((st) => ({ latencies: [...st.latencies.slice(-19), Math.round(ms)] })),
  setError: (error) => set({ error }),
  setToastMsg: (toastMsg) => set({ toastMsg }),
  setDetected: (detectedLanguage) => set({ detectedLanguage }),
  setCamera: (cameraOn) => set({ cameraOn }),
  setTools: (lastTools) => set({ lastTools }),
  setSuggested: (suggested) => set({ suggested }),
  setBooked: (bookedTicket) => set({ bookedTicket }),
  reset: () => set({ transcript: [], interim: '', error: null, suggested: [], lastTools: [], bookedTicket: null, latencies: [], turnState: 'idle', detectedLanguage: 'Auto' }),
}));

import { AnimatePresence, motion } from 'framer-motion';
import { ArrowDown, AudioLines, Ban, Bot, CircleCheck, KeyRound, Maximize2, MicOff, Minimize2, Send, Sparkles, Timer, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { useSmartScroll } from '../lib/hooks';
import type { Row, TurnState } from '../lib/types';
import { adminLive } from '../live/GeminiLiveClient';
import { toast, useApp } from '../store/app';
import { Badge, Spinner } from '../components/ui';
import Markdown from '../components/Markdown';
import { VoiceDictateButton } from '../components/widgets';
import { useActions } from './actions';

interface Msg { id: number; who: 'me' | 'ai' | 'sys'; text: string; pending?: Row[]; tools?: string[]; mode?: string; ms?: number }
let n = 0;

const SAMPLES = [
  'Open tickets by city',
  'Show P1 tickets that breached SLA',
  'Top 5 technicians by rating this month',
  'Which brands have the most open tickets?',
  'Callbacks waiting today',
  'Summarise TKT-1001',
  'Mark TKT-1001 as in progress',
  'Daikin parts that need ordering',
];

/**
 * Support copilot. Reads from the live ticket database through tools.
 * Write actions (status, reassign, notes, callbacks, POs) are only proposed; they run after the staff password.
 */
export default function Copilot({ onClose, wide = false, onToggleWide }: { onClose: () => void; wide?: boolean; onToggleWide?: () => void }) {
  const health = useApp((s) => s.health);
  const user = useApp((s) => s.user)!;
  const { confirm, reject, executed, rejected } = useActions();
  const [msgs, setMsgs] = useState<Msg[]>([{ id: ++n, who: 'ai', text: `Hi ${user.displayName.split(' ')[0]}. Ask me anything about tickets, callbacks, technicians or stock. I can also update tickets; I'll ask for your password first.` }]);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [voice, setVoice] = useState<TurnState>('idle');
  const lastText = msgs[msgs.length - 1]?.text || '';
  const { scrollRef, onScroll, showJump, jumpToBottom } = useSmartScroll(`${msgs.length}:${lastText.length}:${busy}`);
  useEffect(() => () => void adminLive.stop(), []);

  const ask = async (q = text) => {
    if (!q.trim()) return;
    setText('');
    setMsgs((m) => [...m, { id: ++n, who: 'me', text: q }]);
    setBusy(true);
    try {
      const history = msgs.filter((m) => m.who !== 'sys').slice(-10).map((m) => ({
        role: (m.who === 'me' ? 'user' : 'assistant') as 'user' | 'assistant',
        text: m.text.slice(0, 1200),
      }));
      const out = await api.post<{ reply: string; mode: string; tools: Array<{ name: string }>; pendingActions: Row[]; latencyMs?: number }>('/admin/copilot', { message: q, history });
      setMsgs((m) => [...m, { id: ++n, who: 'ai', text: out.reply, pending: out.pendingActions, tools: out.tools.map((t) => t.name), mode: out.mode, ms: out.latencyMs }]);
      if (out.pendingActions?.length === 1) confirm({ action_id: String(out.pendingActions[0].action_id), summary: String(out.pendingActions[0].summary), action_type: String(out.pendingActions[0].action_type || '') });
    } catch (e) {
      setMsgs((m) => [...m, { id: ++n, who: 'sys', text: e instanceof Error ? e.message : String(e) }]);
    } finally {
      setBusy(false);
    }
  };

  const liveOn = !['idle', 'error'].includes(voice);
  const toggleLive = async () => {
    if (liveOn) return adminLive.stop();
    if (!health?.hasGeminiKey) {
      toast('warning', 'Live voice needs a Gemini key', 'Use the voice command button instead; it records and runs your command.');
      return;
    }
    let buf = { who: '' as 'me' | 'ai' | '', id: 0 };
    try {
      await adminLive.start({ role: 'ADMIN', withMic: true }, {
        onState: setVoice,
        onError: (m) => setMsgs((x) => [...x, { id: ++n, who: 'sys', text: m }]),
        onTranscript: (sp, t, fin) => {
          const who = sp === 'USER' ? 'me' : 'ai';
          setMsgs((x) => {
            if (buf.who === who) return x.map((mm) => (mm.id === buf.id ? { ...mm, text: mm.text + t } : mm));
            if (!t) return x;
            buf = { who, id: ++n };
            return [...x, { id: buf.id, who, text: t, mode: 'LIVE' }];
          });
          if (fin) buf = { who: '', id: 0 };
        },
        onTool: (name, result) => {
          if (result.status === 'password_required') confirm({ action_id: String(result.action_id), summary: String(result.summary), action_type: String(result.action_type || '') });
          setMsgs((x) => [...x, { id: ++n, who: 'sys', text: `Tool: ${name.replace(/_/g, ' ')}` }]);
        },
      });
    } catch (e) {
      setMsgs((x) => [...x, { id: ++n, who: 'sys', text: e instanceof Error ? e.message : String(e) }]);
    }
  };

  return (
    <div className="relative flex h-full flex-col">
      <div className="flex items-center gap-2 border-b border-slate-900/[0.07] px-4 py-3">
        <div className="grid h-8 w-8 place-items-center rounded-lg bg-gradient-to-br from-indigo-500 to-teal-500 text-white"><Sparkles className="h-4 w-4" /></div>
        <div className="flex-1"><div className="text-sm font-semibold text-slate-900">Support copilot</div><div className="text-[11px] text-slate-600">{health?.hasGeminiKey ? `Gemini · ${health.models?.text}` : 'Offline rules mode'} · answers from the ticket DB</div></div>
        {onToggleWide && <button onClick={onToggleWide} className="hidden rounded-lg p-1.5 text-slate-600 hover:bg-slate-100 hover:text-slate-900 sm:block" aria-label={wide ? 'Narrow copilot' : 'Widen copilot for tables'} title={wide ? 'Narrow' : 'Widen for tables'}>{wide ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}</button>}
        <button onClick={onClose} className="rounded-lg p-1.5 text-slate-600 hover:bg-slate-100 hover:text-slate-900" aria-label="Close copilot"><X className="h-4 w-4" /></button>
      </div>
      <div className="relative flex-1 min-h-0">
        <div ref={scrollRef} onScroll={onScroll} className="chat-scroll h-full space-y-3 overflow-y-auto p-4" aria-live="polite">
        {msgs.map((m) => (
          <motion.div key={m.id} initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} className={`flex gap-2 ${m.who === 'me' ? 'justify-end' : ''}`}>
            {m.who === 'ai' && <div className="mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-md bg-violet-400/20 text-violet-800"><Bot className="h-3.5 w-3.5" /></div>}
            <div className={`max-w-[94%] rounded-2xl px-3 py-2 text-[13px] ${m.who === 'me' ? 'bg-cyan-400/15 text-cyan-900' : m.who === 'sys' ? 'w-full bg-transparent text-center text-[11px] text-slate-500' : 'bg-slate-900/[0.05] text-slate-900'}`}>
              {m.who === 'ai' ? <Markdown text={m.text} /> : <div className="whitespace-pre-wrap">{m.text}</div>}
              {m.pending && m.pending.map((p) => {
                const actionId = String(p.action_id);
                if (executed.has(actionId)) {
                  return (
                    <div key={actionId} className="mt-2 flex w-full items-center gap-2 rounded-lg border border-light-success/30 bg-light-success-container/50 px-2.5 py-1.5 text-xs text-light-on-success-container">
                      <CircleCheck className="h-3.5 w-3.5 shrink-0" /><span className="flex-1">{String(p.summary)}</span><span className="font-semibold">Done</span>
                    </div>
                  );
                }
                if (rejected.has(actionId)) {
                  return (
                    <div key={actionId} className="mt-2 flex w-full items-center gap-2 rounded-lg border border-light-outline-variant bg-light-surface-container-low px-2.5 py-1.5 text-xs text-light-outline">
                      <Ban className="h-3.5 w-3.5 shrink-0" /><span className="flex-1 line-through">{String(p.summary)}</span><span className="font-semibold">Rejected</span>
                    </div>
                  );
                }
                return (
                  <div key={actionId} className="mt-2 rounded-lg border border-amber-attention/30 bg-amber-soft px-2.5 py-2 text-xs text-light-on-surface">
                    <div className="mb-1.5 flex items-center gap-1.5 font-medium"><KeyRound className="h-3.5 w-3.5 shrink-0 text-amber-attention" /><span>{String(p.summary)}</span></div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => confirm({ action_id: actionId, summary: String(p.summary), action_type: String(p.action_type || '') })}
                        className="btn-primary !min-h-[30px] flex-1 !px-2.5 !py-1 text-xs"
                      >
                        <KeyRound className="h-3 w-3" /> Confirm
                      </button>
                      <button
                        type="button"
                        onClick={() => void reject(actionId)}
                        className="btn-ghost !min-h-[30px] !border-light-error/30 !px-2.5 !py-1 text-xs text-light-error hover:!bg-light-error-container/40"
                      >
                        <Ban className="h-3 w-3" /> Reject
                      </button>
                    </div>
                  </div>
                );
              })}
              {(m.mode || m.tools?.length) && m.who === 'ai' && (
                <div className="mt-1 flex flex-wrap gap-1 text-[10px] text-slate-500">{m.mode && <span>{m.mode === 'GEMINI' ? 'Gemini' : m.mode === 'LIVE' ? 'Live voice' : 'Rules'}</span>}{m.ms ? <span className="flex items-center gap-0.5"><Timer className="h-2.5 w-2.5" />{m.ms}ms</span> : null}{m.tools?.map((t) => <span key={t} className="rounded bg-slate-900/5 px-1">{t.replace(/_/g, ' ')}</span>)}</div>
              )}
            </div>
          </motion.div>
        ))}
          {busy && <div className="flex items-center gap-2 text-xs text-slate-600"><Spinner className="h-3.5 w-3.5" />Querying tickets…</div>}
        </div>
        <AnimatePresence>
          {showJump && (
            <motion.button
              type="button"
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 6 }}
              onClick={() => jumpToBottom(true)}
              className="absolute bottom-3 right-4 z-20 inline-flex items-center gap-1 rounded-full border border-teal-500/30 bg-white/95 px-3 py-1 text-xs font-semibold text-teal-800 shadow-md backdrop-blur hover:bg-teal-50"
            >
              <ArrowDown className="h-3.5 w-3.5" /> Latest
            </motion.button>
          )}
        </AnimatePresence>
      </div>
      {msgs.length <= 2 && <div className="flex flex-wrap gap-1.5 px-4 pb-2">{SAMPLES.map((s) => <button key={s} onClick={() => ask(s)} className="chip border-slate-900/10 bg-slate-900/[0.03] text-slate-700 hover:text-slate-900">{s}</button>)}</div>}
      <div className="border-t border-slate-900/[0.07] p-3">
        <div className="mb-2 flex items-center gap-2">
          <VoiceDictateButton endpoint="/admin/transcribe" purpose="ADMIN_COMMAND" label="Voice command" onText={(t) => void ask(t)} />
          <button onClick={toggleLive} className={`btn-sm btn ${liveOn ? 'bg-rose-500/90 text-white' : 'border border-violet-400/30 bg-violet-400/10 text-violet-800 hover:bg-violet-400/20'}`}>{liveOn ? <><MicOff className="h-3.5 w-3.5" />End live</> : <><AudioLines className="h-3.5 w-3.5" />Live voice</>}</button>
          {liveOn && <Badge tone="violet">{voice}</Badge>}
        </div>
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); void ask(); }}>
          <input className="input text-sm" value={text} onChange={(e) => setText(e.target.value)} placeholder="Ask or command… e.g. resolve TKT-1001" aria-label="Copilot message" />
          <button className="btn-primary px-3" disabled={!text.trim() || busy} aria-label="Send"><Send className="h-4 w-4" /></button>
        </form>
      </div>
    </div>
  );
}

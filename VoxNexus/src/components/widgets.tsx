import { AnimatePresence, motion } from 'framer-motion';
import { KeyRound, Languages, Mail, MessageCircle, Mic, PhoneCall, ShieldCheck, Square } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { api, fileToDataUrl } from '../lib/api';
import { useApp, toastError } from '../store/app';
import { Modal, Spinner } from './ui';

type SR = { lang: string; interimResults: boolean; continuous: boolean; start: () => void; stop: () => void; onresult: ((e: { resultIndex: number; results: ArrayLike<{ 0: { transcript: string }; isFinal: boolean }> }) => void) | null; onend: (() => void) | null; onerror: ((e: { error: string }) => void) | null };

/**
 * Voice dictation for any text field.
 * With a Gemini key: records with MediaRecorder and sends to /transcribe (auto language, cleans filler words).
 * Without: falls back to the browser's speech recognition with live interim text.
 */
export function VoiceDictateButton({ onText, endpoint = '/me/transcribe', purpose = 'FORM_DESCRIPTION', lang = 'en-IN', label = 'Dictate', className = '' }: { onText: (text: string, language?: string) => void; endpoint?: string; purpose?: string; lang?: string; label?: string; className?: string }) {
  const hasKey = useApp((s) => Boolean(s.health?.hasGeminiKey));
  const [state, setState] = useState<'idle' | 'recording' | 'working'>('idle');
  const [secs, setSecs] = useState(0);
  const recRef = useRef<MediaRecorder | null>(null);
  const srRef = useRef<SR | null>(null);
  const timer = useRef<number>();

  useEffect(() => () => {
    window.clearInterval(timer.current);
    recRef.current?.stream.getTracks().forEach((t) => t.stop());
    srRef.current?.stop();
  }, []);

  const browserSR = (): SR | null => {
    const C = (window as unknown as { SpeechRecognition?: new () => SR; webkitSpeechRecognition?: new () => SR }).SpeechRecognition || (window as unknown as { webkitSpeechRecognition?: new () => SR }).webkitSpeechRecognition;
    return C ? new C() : null;
  };

  const startBrowser = () => {
    const sr = browserSR();
    if (!sr) {
      toastError(new Error('Voice typing is not supported in this browser. Try Chrome, or type instead.'), 'Dictation unavailable');
      return;
    }
    sr.lang = lang;
    sr.interimResults = false;
    sr.continuous = true;
    sr.onresult = (e) => {
      let t = '';
      for (let i = e.resultIndex; i < e.results.length; i++) if (e.results[i].isFinal) t += e.results[i][0].transcript;
      if (t.trim()) onText(t.trim());
    };
    sr.onend = () => {
      setState('idle');
      window.clearInterval(timer.current);
    };
    sr.onerror = (e) => e.error !== 'no-speech' && toastError(new Error(e.error), 'Dictation stopped');
    srRef.current = sr;
    sr.start();
    setState('recording');
  };

  const start = async () => {
    setSecs(0);
    timer.current = window.setInterval(() => setSecs((s) => s + 1), 1000);
    if (!hasKey) return startBrowser();
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
      const mime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus') ? 'audio/webm;codecs=opus' : MediaRecorder.isTypeSupported('audio/mp4') ? 'audio/mp4' : '';
      const rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
      const chunks: Blob[] = [];
      rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
      rec.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        window.clearInterval(timer.current);
        setState('working');
        try {
          const dataUrl = await fileToDataUrl(new Blob(chunks, { type: rec.mimeType || 'audio/webm' }));
          const out = await api.post<{ result: { transcript: string; language?: string } }>(endpoint, { dataUrl, purpose });
          if (out.result.transcript) onText(out.result.transcript, out.result.language);
        } catch (e) {
          toastError(e, 'Could not transcribe');
        } finally {
          setState('idle');
        }
      };
      recRef.current = rec;
      rec.start();
      setState('recording');
      window.setTimeout(() => rec.state === 'recording' && rec.stop(), 60000);
    } catch {
      window.clearInterval(timer.current);
      startBrowser();
    }
  };

  const stop = () => {
    if (recRef.current?.state === 'recording') recRef.current.stop();
    srRef.current?.stop();
  };

  return (
    <button type="button" onClick={state === 'recording' ? stop : state === 'idle' ? start : undefined} disabled={state === 'working'}
      className={`btn-sm btn ${state === 'recording' ? 'bg-rose-500/90 text-white' : 'border border-slate-900/10 bg-slate-900/[0.04] text-slate-800 hover:bg-slate-900/10'} ${className}`}
      aria-label={state === 'recording' ? 'Stop dictation' : 'Start voice dictation'}>
      {state === 'recording' ? (
        <>
          <span className="relative flex h-2.5 w-2.5"><span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-white opacity-75" /><span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-white" /></span>
          <Square className="h-3 w-3" /> Stop · {secs}s
        </>
      ) : state === 'working' ? (
        <><Spinner className="h-3.5 w-3.5" /> Transcribing…</>
      ) : (
        <><Mic className="h-3.5 w-3.5" /> {label}</>
      )}
    </button>
  );
}

/**
 * Every write action from the support console (status change, reassign, PO…) goes through this modal.
 * The server holds the action as PENDING and only executes it after the staff password is verified.
 */
export function PasswordConfirmModal({ action, onClose, onDone }: { action: { action_id: string; summary: string; action_type?: string } | null; onClose: () => void; onDone: (result: Record<string, unknown>) => void }) {
  const [pw, setPw] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    setPw('');
    setErr(null);
  }, [action?.action_id]);
  const confirm = async () => {
    if (!action || !pw) return;
    setBusy(true);
    setErr(null);
    try {
      const out = await api.post<Record<string, unknown>>(`/admin/actions/${action.action_id}/confirm`, { password: pw });
      onDone(out);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  const cancel = async () => {
    if (action) await api.post(`/admin/actions/${action.action_id}/cancel`).catch(() => {});
    onClose();
  };
  return (
    <Modal open={Boolean(action)} onClose={cancel} title="Confirm with your password" subtitle="Protected action. Nothing changes until you confirm." icon={<KeyRound className="h-5 w-5" />}>
      <div className="card-sub mb-4 p-3.5">
        <div className="text-[11px] font-semibold uppercase tracking-wider text-violet-700">{action?.action_type?.replace(/_/g, ' ') || 'Action'} · {action?.action_id}</div>
        <div className="mt-1 text-sm text-slate-900">{action?.summary}</div>
      </div>
      <form onSubmit={(e) => { e.preventDefault(); void confirm(); }}>
        <label className="label" htmlFor="pw">Your console password</label>
        <input id="pw" type="password" autoFocus autoComplete="current-password" className="input" value={pw} onChange={(e) => setPw(e.target.value)} placeholder="••••••" />
        <AnimatePresence>{err && <motion.p initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} className="mt-2 text-sm text-rose-700">{err}</motion.p>}</AnimatePresence>
        <p className="mt-2 flex items-center gap-1.5 text-xs text-slate-500"><ShieldCheck className="h-3.5 w-3.5" /> 3 attempts, expires in 10 minutes. Every attempt is written to the audit log.</p>
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" className="btn-ghost" onClick={cancel}>Cancel action</button>
          <button type="submit" className="btn-primary" disabled={!pw || busy}>{busy ? <Spinner /> : <ShieldCheck className="h-4 w-4" />} Confirm & run</button>
        </div>
      </form>
    </Modal>
  );
}

/** Always-visible helpline strip: call, WhatsApp, email. */
export function HelplineBar({ compact = false, onCallback, onHuman }: { compact?: boolean; onCallback?: () => void; onHuman?: () => void }) {
  const h = useApp((s) => s.meta?.helpline);
  if (!h) return null;
  if (compact)
    return (
      <a href={`tel:${h.helpline.replace(/[^0-9+]/g, '')}`} className="hidden items-center gap-2 whitespace-nowrap rounded-xl border border-emerald-400/25 bg-emerald-400/10 px-2.5 py-2 text-xs font-semibold text-emerald-800 hover:bg-emerald-400/20 md:inline-flex" title={`Helpline ${h.helpline} · ${h.hours}`} aria-label={`Call helpline ${h.helpline}`}>
        <PhoneCall className="h-3.5 w-3.5" /><span className="hidden xl:inline">{h.helpline}</span>
      </a>
    );
  return (
    <div className="card flex flex-wrap items-center gap-3 p-4">
      <div className="grid h-11 w-11 place-items-center rounded-xl bg-emerald-400/15 text-emerald-700"><PhoneCall className="h-5 w-5" /></div>
      <div className="mr-auto">
        <div className="text-xs uppercase tracking-wider text-slate-600">Toll-free helpline · {h.hours}</div>
        <a href={`tel:${h.helpline.replace(/[^0-9+]/g, '')}`} className="font-display text-xl font-bold text-slate-900 hover:text-emerald-700">{h.helpline}</a>
      </div>
      <a className="btn-ghost btn-sm" href={`https://wa.me/${h.whatsapp.replace(/[^0-9]/g, '')}`} target="_blank" rel="noreferrer"><MessageCircle className="h-4 w-4 text-emerald-700" /> WhatsApp</a>
      <a className="btn-ghost btn-sm" href={`mailto:${h.email}`}><Mail className="h-4 w-4" /> Email</a>
      {onCallback && <button className="btn-ghost btn-sm" onClick={onCallback}><PhoneCall className="h-4 w-4" /> Book callback</button>}
      {onHuman && <button className="btn-primary btn-sm" onClick={onHuman}>Talk to a person</button>}
      <p className="w-full text-[11px] text-slate-500">{h.emergency_note} <span className="text-slate-400">({h.demo_notice})</span></p>
    </div>
  );
}

export function LanguageSelect({ value, onChange, includeAuto = true, className = '' }: { value: string; onChange: (v: string) => void; includeAuto?: boolean; className?: string }) {
  const langs = useApp((s) => s.meta?.languages || []);
  const groups: Array<[string, string]> = [['AUTO', 'Automatic'], ['INDIA', 'Indian languages'], ['GLOBAL', 'Global languages']];
  return (
    <div className={`relative ${className}`}>
      <Languages className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-cyan-700" />
      <select className="input appearance-none pl-9" value={value} onChange={(e) => onChange(e.target.value)} aria-label="Language">
        {groups.map(([g, label]) => {
          const opts = langs.filter((l) => l.region === g && (includeAuto || l.code !== 'Auto'));
          return opts.length ? (
            <optgroup key={g} label={label}>
              {opts.map((l) => <option key={l.code} value={l.code}>{l.code === 'Auto' ? 'Auto-detect (any language)' : `${l.label} · ${l.nativeLabel}`}</option>)}
            </optgroup>
          ) : null;
        })}
      </select>
    </div>
  );
}

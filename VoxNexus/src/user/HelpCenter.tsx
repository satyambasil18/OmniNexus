import { motion } from 'framer-motion';
import { BookOpenCheck, Boxes, CircleCheck, FileText, Headset, Search, ShieldAlert, Sparkles, ThumbsDown, ThumbsUp, Timer, Wrench } from 'lucide-react';
import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { inr } from '../lib/format';
import { navigate, useRoute } from '../lib/router';
import type { Row } from '../lib/types';
import { toastError, useApp } from '../store/app';
import { Badge, Empty, SectionHeader, Spinner, StatusPill } from '../components/ui';
import { VoiceDictateButton } from '../components/widgets';

const ACTION: Record<string, { label: string; tone: 'emerald' | 'violet' | 'rose' | 'amber'; icon: JSX.Element }> = {
  SELF_FIX: { label: 'Safe to try yourself', tone: 'emerald', icon: <Sparkles className="h-3 w-3" /> },
  DISPATCH: { label: 'Technician recommended', tone: 'violet', icon: <Wrench className="h-3 w-3" /> },
  ESCALATE_TO_HUMAN: { label: 'Safety: specialist only', tone: 'rose', icon: <ShieldAlert className="h-3 w-3" /> },
  CLARIFY: { label: 'Need a bit more detail', tone: 'amber', icon: <Search className="h-3 w-3" /> },
};

const SAMPLES = [
  'Daikin AC E1 error, not cooling',
  'HP Smart Tank printer SmartPrint app mein offline dikha raha hai',
  'LG washing machine OE error, water not draining',
  'Samsung fridge freezer frost and ice build-up',
  'boAt earbuds one side not pairing',
  'Havells geyser trips the MCB',
];

export default function HelpCenter() {
  const { query } = useRoute();
  const meta = useApp((s) => s.meta);
  const [q, setQ] = useState(query.get('q') || '');
  const [brand, setBrand] = useState(query.get('brand') || '');
  const [type, setType] = useState(query.get('type') || '');
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<Row | null>(null);
  const [history, setHistory] = useState<string[]>([]);
  const [helpful, setHelpful] = useState<'yes' | 'no' | null>(null);

  const ask = async (text = q) => {
    if (text.trim().length < 2) return;
    setBusy(true);
    try {
      const out = await api.post<{ resolution: Row }>('/me/rag', { query: text, brand: brand || undefined, applianceType: type || undefined });
      setHelpful(null);
      setRes(out.resolution);
      setHistory((h) => [text, ...h.filter((x) => x !== text)].slice(0, 6));
    } catch (e) {
      toastError(e, 'Search failed');
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => {
    if (query.get('q')) void ask(query.get('q')!);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const a = res ? ACTION[String(res.recommendedAction)] || ACTION.DISPATCH : null;
  const det = res?.detected as Row | undefined;
  const ec = res?.matchedErrorCode as Row | null | undefined;
  const part = res?.partStock as Row | null | undefined;

  return (
    <div className="space-y-5">
      <SectionHeader icon={<BookOpenCheck className="h-4 w-4" />} title="Help center" subtitle="Ask about any error code or symptom. Answers come only from that brand's manual (or the FixNexus universal guide), with page and clause." />
      <div className="card p-4">
        <form className="flex flex-col gap-2 md:flex-row" onSubmit={(e) => { e.preventDefault(); void ask(); }}>
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
            <input className="input pl-9" value={q} onChange={(e) => setQ(e.target.value)} placeholder="e.g. Daikin AC E1 blinking, not cooling (any language)" aria-label="Your question" />
          </div>
          <VoiceDictateButton onText={(t) => setQ((x) => (x ? `${x} ${t}` : t))} label="Speak" className="!py-2.5" />
          <button className="btn-primary" disabled={busy || q.trim().length < 2}>{busy ? <Spinner /> : <Search className="h-4 w-4" />} Ask</button>
        </form>
        <div className="mt-3 grid gap-2 sm:grid-cols-2">
          <input className="input text-xs" list="hc-brands" value={brand} onChange={(e) => setBrand(e.target.value)} placeholder="Brand (optional, auto-detected)" />
          <datalist id="hc-brands">{meta?.brands.map((b) => <option key={b.name} value={b.name} />)}</datalist>
          <select className="input text-xs" value={type} onChange={(e) => setType(e.target.value)}>
            <option value="">Device type (optional, auto-detected)</option>
            {meta?.applianceTypes.map((t) => <option key={t.name}>{t.name}</option>)}
          </select>
        </div>
        <div className="mt-3 flex flex-wrap gap-1.5">
          {(history.length ? history : SAMPLES).map((s) => <button key={s} onClick={() => { setQ(s); void ask(s); }} className="chip border-slate-900/10 bg-slate-900/[0.03] text-slate-700 hover:text-slate-900">{s}</button>)}
        </div>
      </div>

      {busy && !res && <div className="grid h-40 place-items-center"><Spinner className="h-6 w-6" /></div>}
      {!res && !busy && <Empty icon={<BookOpenCheck className="h-6 w-6" />} title="921 manuals, 2,300+ error codes" body="Every answer cites the exact document, page and clause. If your brand isn't catalogued, the FixNexus universal guide is used, never another brand's manual." />}

      {res && a && (
        <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
          <div className="card p-5">
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <Badge tone={a.tone}>{a.icon}{a.label}</Badge>
              {det?.applianceType && <Badge tone="cyan">{det.brand || 'Any brand'} · {String(det.applianceType).split(' (')[0]}</Badge>}
              {det && !det.brandSpecific && det.applianceType && <Badge tone="amber">Universal guide</Badge>}
              <Badge><Timer className="h-3 w-3" />{res.latencyMs} ms · {res.mode === 'GEMINI_RAG' ? 'Gemini' : 'Local'}</Badge>
            </div>
            <p className="whitespace-pre-wrap text-[15px] leading-relaxed text-slate-900">{res.answer}</p>
            {(res.steps as string[]).length > 0 && res.recommendedAction !== 'ESCALATE_TO_HUMAN' && (
              <ol className="mt-4 space-y-2">
                {(res.steps as string[]).map((s, i) => (
                  <li key={i} className="flex gap-3 rounded-xl bg-slate-900/[0.03] p-3 text-sm text-slate-800"><span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-cyan-400/15 text-xs font-bold text-cyan-700">{i + 1}</span>{s.replace(/^\d+[.)]\s*/, '')}</li>
                ))}
              </ol>
            )}
            <div className="mt-4 flex flex-wrap gap-2">
              {res.recommendedAction !== 'SELF_FIX' && <button className="btn-primary btn-sm" onClick={() => navigate('assistant', '', { mode: 'text', q })}><Wrench className="h-4 w-4" /> Book a technician</button>}
              <button className="btn-ghost btn-sm" onClick={() => navigate('support', '', { open: 'chat' })}><Headset className="h-4 w-4" /> Ask a person</button>
              {(res.followUps as string[]).map((f) => <button key={f} className="chip border-light-secondary/25 bg-indigo-soft text-light-secondary" onClick={() => { setQ(f); void ask(f); }}>{f}</button>)}
            </div>

            <div className="mt-5 rounded-[12px] border border-light-outline-variant bg-light-surface-container-low p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-light-on-surface">Did this solve your issue?</span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setHelpful('yes')}
                    aria-pressed={helpful === 'yes'}
                    className={`chip ${helpful === 'yes' ? 'border-light-success bg-light-success text-white' : 'border-light-outline-variant bg-white text-light-on-surface-variant hover:border-light-success'}`}
                  >
                    <ThumbsUp className="h-3.5 w-3.5" /> Yes, worked
                  </button>
                  <button
                    type="button"
                    onClick={() => setHelpful('no')}
                    aria-pressed={helpful === 'no'}
                    className={`chip ${helpful === 'no' ? 'border-light-tertiary bg-light-tertiary text-white' : 'border-light-outline-variant bg-white text-light-on-surface-variant hover:border-light-tertiary'}`}
                  >
                    <ThumbsDown className="h-3.5 w-3.5" /> Still broken
                  </button>
                </div>
              </div>
              {helpful === 'yes' && (
                <p className="mt-2 text-xs font-medium text-light-success">Glad that helped! Remember to switch power off before touching any panels.</p>
              )}
              {helpful === 'no' && (
                <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-light-outline-variant pt-2.5 text-xs">
                  <span className="text-light-on-surface-variant">Let&apos;s send a specialist or open live chat:</span>
                  <div className="flex gap-2">
                    <button type="button" className="btn-primary btn-sm" onClick={() => navigate('assistant', '', { mode: 'text', q })}><Wrench className="h-3.5 w-3.5" /> Book technician</button>
                    <button type="button" className="btn-ghost btn-sm" onClick={() => navigate('support', '', { open: 'chat' })}><Headset className="h-3.5 w-3.5" /> Ask a person</button>
                  </div>
                </div>
              )}
            </div>
          </div>
          <div className="space-y-3">
            {ec && (
              <div className="card p-4 text-sm">
                <div className="mb-2 flex items-center gap-2 font-semibold text-slate-900"><CircleCheck className="h-4 w-4 text-cyan-700" /> Matched fault <span className="font-mono text-cyan-700">{ec.code}</span></div>
                <div className="text-slate-700">{ec.meaning}</div>
                <div className="mt-2 grid grid-cols-2 gap-2 text-xs"><div className="card-sub p-2"><div className="text-slate-500">Repair time</div><div className="text-slate-900">~{ec.estRepairMins} min</div></div><div className="card-sub p-2"><div className="text-slate-500">Turnaround</div><div className="text-slate-900">{ec.tatHours} h</div></div></div>
              </div>
            )}
            {part && (
              <div className="card p-4 text-sm">
                <div className="mb-2 flex items-center gap-2 font-semibold text-slate-900"><Boxes className="h-4 w-4 text-amber-700" /> Likely part</div>
                <div className="text-slate-800">{part.partName}</div>
                <div className="mt-1 flex items-center gap-2 text-xs"><StatusPill status={String(part.stockStatus)} /><span className="text-slate-600">{part.stockQty} in {part.warehouseCity}</span>{part.unitPriceInr ? <span className="text-slate-600">· {inr(part.unitPriceInr)}</span> : null}</div>
              </div>
            )}
            <div className="card p-4">
              <div className="mb-2 text-sm font-semibold text-slate-900">Sources</div>
              <ul className="space-y-2">
                {(res.citations as Row[]).slice(0, 4).map((c) => (
                  <li key={c.chunkId} className="rounded-xl border border-slate-900/[0.06] p-2.5">
                    <div className="flex items-center gap-1.5 text-[11px] text-cyan-800"><FileText className="h-3 w-3" /><span className="font-mono">{c.docId}</span> · p.{c.page} · {c.clauseId}</div>
                    <p className="mt-1 line-clamp-3 text-xs text-slate-600">{c.quote}</p>
                  </li>
                ))}
                {!(res.citations as Row[]).length && <li className="text-xs text-slate-500">No manual passage matched. Try adding the brand or error code.</li>}
              </ul>
            </div>
          </div>
        </motion.div>
      )}
    </div>
  );
}

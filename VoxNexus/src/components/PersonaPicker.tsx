import { AnimatePresence, motion } from 'framer-motion';
import { Building2, Check, ChevronDown, Crown, Languages, Search } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';

export interface PersonaOption { username: string; password: string; name: string; city: string; language: string; plan: string; tagline: string }

export const AVATAR = ['from-teal-500 to-cyan-500', 'from-indigo-500 to-violet-500', 'from-rose-400 to-orange-400', 'from-amber-400 to-orange-500', 'from-emerald-500 to-teal-500', 'from-sky-500 to-indigo-500'];
export const initials = (n: string) => n.split(' ').map((x) => x[0]).join('').slice(0, 2);

/** Compact demo-persona dropdown with search, keyboard support and a rich selected-state card. */
export default function PersonaPicker({ personas, value, onChange }: { personas: PersonaOption[]; value: string; onChange: (username: string) => void }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [hi, setHi] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const idx = Math.max(0, personas.findIndex((p) => p.username === value));
  const sel = personas[idx];
  const list = useMemo(() => personas.map((p, i) => ({ p, i })).filter(({ p }) => `${p.name} ${p.city} ${p.language} ${p.tagline}`.toLowerCase().includes(q.toLowerCase())), [personas, q]);

  useEffect(() => {
    const close = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, []);
  useEffect(() => { if (open) { setQ(''); setHi(0); } }, [open]);

  const pick = (u: string) => { onChange(u); setOpen(false); };
  if (!sel) return null;
  return (
    <div ref={box} className="relative">
      <button type="button" onClick={() => setOpen(!open)} aria-haspopup="listbox" aria-expanded={open} aria-label={`Demo persona: ${sel.name}. Change persona`}
        className="flex w-full items-center gap-3 rounded-2xl border border-slate-200 bg-white p-3 text-left transition hover:border-teal-300 hover:shadow-glow">
        <div className={`grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-gradient-to-br ${AVATAR[idx % AVATAR.length]} font-display text-sm font-bold text-white`}>{initials(sel.name)}</div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">{sel.name}{sel.plan !== 'FREE' && <Crown className="h-3.5 w-3.5 text-amber-500" aria-label={sel.plan} />}</div>
          <div className="flex items-center gap-1 text-[11px] text-slate-500"><Building2 className="h-3 w-3" />{sel.city}<span className="mx-0.5">·</span><Languages className="h-3 w-3" />{sel.language}</div>
          <div className="truncate text-[11px] text-slate-500">{sel.tagline}</div>
        </div>
        <ChevronDown className={`h-4 w-4 shrink-0 text-slate-400 transition ${open ? 'rotate-180' : ''}`} />
      </button>
      <AnimatePresence>
        {open && (
          <motion.div initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -4 }} transition={{ duration: 0.12 }}
            className="absolute left-0 right-0 z-30 mt-2 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xl">
            <div className="flex items-center gap-2 border-b border-slate-100 px-3 py-2">
              <Search className="h-4 w-4 text-slate-400" />
              <input autoFocus value={q} onChange={(e) => { setQ(e.target.value); setHi(0); }} placeholder="Search name, city or language"
                className="w-full bg-transparent text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none" aria-label="Search personas"
                onKeyDown={(e) => {
                  if (e.key === 'ArrowDown') { e.preventDefault(); setHi((h) => Math.min(h + 1, list.length - 1)); }
                  if (e.key === 'ArrowUp') { e.preventDefault(); setHi((h) => Math.max(h - 1, 0)); }
                  if (e.key === 'Enter' && list[hi]) { e.preventDefault(); pick(list[hi].p.username); }
                  if (e.key === 'Escape') setOpen(false);
                }} />
            </div>
            <ul role="listbox" className="max-h-72 overflow-y-auto p-1.5">
              {list.map(({ p, i }, k) => (
                <li key={p.username} role="option" aria-selected={p.username === value}>
                  <button type="button" onMouseEnter={() => setHi(k)} onClick={() => pick(p.username)}
                    className={`flex w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left ${k === hi ? 'bg-teal-50' : ''}`}>
                    <div className={`grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-gradient-to-br ${AVATAR[i % AVATAR.length]} text-[11px] font-bold text-white`}>{initials(p.name)}</div>
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[13px] font-semibold text-slate-900">{p.name}</div>
                      <div className="truncate text-[11px] text-slate-500">{p.city} · {p.language} · {p.tagline}</div>
                    </div>
                    {p.username === value && <Check className="h-4 w-4 text-teal-600" />}
                  </button>
                </li>
              ))}
              {!list.length && <li className="px-3 py-4 text-center text-xs text-slate-500">No persona matches “{q}”.</li>}
            </ul>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

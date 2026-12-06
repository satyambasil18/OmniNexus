import { AnimatePresence, motion } from 'framer-motion';
import { Building2, Check, ChevronDown, Crown, Languages, Search } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';

export interface PersonaOption { username: string; password: string; name: string; city: string; language: string; plan: string; tagline: string }

export const AVATAR = ['bg-teal-soft text-light-primary border-light-primary/30', 'bg-indigo-soft text-light-secondary border-light-secondary/30', 'bg-amber-soft text-light-tertiary border-amber-attention/40'];
export const initials = (n: string) => n.split(' ').map((x) => x[0]).join('').slice(0, 2);

/** Stitch-styled demo-persona dropdown with search, keyboard support, and Switch button. */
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
      <div className="flex items-start justify-between gap-3 rounded-[14px] border border-light-primary bg-teal-soft/50 p-3.5 ring-1 ring-light-primary">
        <div className="flex min-w-0 items-start gap-3">
          <div className={`grid h-9 w-9 shrink-0 place-items-center rounded-full border font-display text-xs font-bold ${AVATAR[idx % AVATAR.length]}`}>{initials(sel.name)}</div>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-semibold text-light-on-surface">{sel.name}</span>
              {sel.plan !== 'FREE' && <Crown className="h-3.5 w-3.5 text-amber-attention" aria-label={sel.plan} />}
              <span className="rounded-full border border-light-outline-variant bg-light-surface-container-lowest px-2 py-0.5 text-[11px] font-semibold text-light-on-surface-variant">
                {sel.city} · {sel.language}
              </span>
            </div>
            <p className="mt-1 truncate text-xs text-light-on-surface-variant">{sel.tagline}</p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setOpen(!open)}
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-label={`Switch demo persona (current: ${sel.name})`}
          className="inline-flex min-h-[36px] shrink-0 items-center gap-1 rounded-[10px] border border-light-outline-variant bg-light-surface-container-lowest px-2.5 py-1.5 text-xs font-semibold text-light-on-surface hover:bg-light-surface-container-low"
        >
          <span>Switch</span>
          <ChevronDown className={`h-4 w-4 text-light-on-surface-variant transition ${open ? 'rotate-180' : ''}`} />
        </button>
      </div>

      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0, y: -4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.14 }}
            className="absolute left-0 right-0 z-30 mt-1.5 overflow-hidden rounded-[14px] border border-light-outline-variant bg-light-surface-container-lowest shadow-xl"
          >
            <div className="flex items-center gap-2 border-b border-light-outline-variant/60 px-3 py-2">
              <Search className="h-4 w-4 text-light-outline" />
              <input
                autoFocus
                value={q}
                onChange={(e) => { setQ(e.target.value); setHi(0); }}
                placeholder="Search name, city or language"
                className="w-full bg-transparent text-sm text-light-on-surface placeholder:text-light-outline focus:outline-none"
                aria-label="Search personas"
                onKeyDown={(e) => {
                  if (e.key === 'ArrowDown') { e.preventDefault(); setHi((h) => Math.min(h + 1, list.length - 1)); }
                  if (e.key === 'ArrowUp') { e.preventDefault(); setHi((h) => Math.max(h - 1, 0)); }
                  if (e.key === 'Enter' && list[hi]) { e.preventDefault(); pick(list[hi].p.username); }
                  if (e.key === 'Escape') setOpen(false);
                }}
              />
            </div>
            <ul role="listbox" aria-label="Select demo persona" className="max-h-72 overflow-y-auto p-1.5">
              {list.map(({ p, i }, k) => (
                <li key={p.username} role="option" aria-selected={p.username === value}>
                  <button
                    type="button"
                    onMouseEnter={() => setHi(k)}
                    onClick={() => pick(p.username)}
                    className={`flex w-full items-center gap-3 rounded-[10px] px-2.5 py-2 text-left transition ${p.username === value ? 'bg-teal-soft/60' : k === hi ? 'bg-light-surface-container-low' : ''}`}
                  >
                    <div className={`grid h-8 w-8 shrink-0 place-items-center rounded-full border text-xs font-bold ${AVATAR[i % AVATAR.length]}`}>{initials(p.name)}</div>
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm font-semibold text-light-on-surface">{p.name}</div>
                      <div className="flex items-center gap-1 truncate text-xs text-light-on-surface-variant">
                        <Building2 className="h-3 w-3 shrink-0" />{p.city} · <Languages className="h-3 w-3 shrink-0" />{p.language} · {p.tagline}
                      </div>
                    </div>
                    {p.username === value && <Check className="h-4 w-4 shrink-0 text-light-primary" />}
                  </button>
                </li>
              ))}
              {!list.length && <li className="px-3 py-4 text-center text-xs text-light-on-surface-variant">No persona matches “{q}”.</li>}
            </ul>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

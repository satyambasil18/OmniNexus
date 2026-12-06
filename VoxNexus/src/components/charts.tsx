import { motion } from 'framer-motion';

const PALETTE = ['#0891B2', '#6366F1', '#F97360', '#10B981', '#F59E0B', '#3B82F6', '#F43F5E', '#65A30D', '#F97316', '#14B8A6', '#A855F7', '#94A3B8'];
export const colorAt = (i: number) => PALETTE[i % PALETTE.length];

/** Two-series area/line chart (e.g. created vs resolved per day). */
export function TrendChart({ data, height = 180 }: { data: Array<{ date: string; created: number; resolved: number }>; height?: number }) {
  const w = 640;
  const pad = { l: 28, r: 10, t: 12, b: 24 };
  const max = Math.max(4, ...data.map((d) => Math.max(d.created, d.resolved)));
  const x = (i: number) => pad.l + (i * (w - pad.l - pad.r)) / Math.max(1, data.length - 1);
  const y = (v: number) => pad.t + (1 - v / max) * (height - pad.t - pad.b);
  const path = (k: 'created' | 'resolved') => data.map((d, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(d[k]).toFixed(1)}`).join(' ');
  const area = (k: 'created' | 'resolved') => `${path(k)} L${x(data.length - 1)},${height - pad.b} L${x(0)},${height - pad.b} Z`;
  const ticks = [0, Math.round(max / 2), max];
  return (
    <svg viewBox={`0 0 ${w} ${height}`} className="h-auto w-full" role="img" aria-label="Tickets created and resolved per day">
      <defs>
        <linearGradient id="gc" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor="#0891B2" stopOpacity=".35" /><stop offset="1" stopColor="#0891B2" stopOpacity="0" /></linearGradient>
        <linearGradient id="gr" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor="#10B981" stopOpacity=".28" /><stop offset="1" stopColor="#10B981" stopOpacity="0" /></linearGradient>
      </defs>
      {ticks.map((t) => (
        <g key={t}>
          <line x1={pad.l} x2={w - pad.r} y1={y(t)} y2={y(t)} stroke="rgba(100,116,139,.22)" strokeDasharray="3 4" />
          <text x={pad.l - 6} y={y(t) + 3} textAnchor="end" fontSize="10" fill="#475569">{t}</text>
        </g>
      ))}
      <path d={area('created')} fill="url(#gc)" />
      <path d={area('resolved')} fill="url(#gr)" />
      <motion.path d={path('created')} fill="none" stroke="#0891B2" strokeWidth="2.2" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 1.2 }} />
      <motion.path d={path('resolved')} fill="none" stroke="#10B981" strokeWidth="2.2" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 1.2, delay: 0.2 }} />
      {data.map((d, i) => (i % 2 === 0 || i === data.length - 1) && (
        <text key={d.date} x={x(i)} y={height - 6} textAnchor="middle" fontSize="10" fill="#475569">{d.date.slice(8)}/{d.date.slice(5, 7)}</text>
      ))}
      {data.map((d, i) => <circle key={`c${i}`} cx={x(i)} cy={y(d.created)} r="2.5" fill="#0891B2"><title>{`${d.date}: ${d.created} created, ${d.resolved} resolved`}</title></circle>)}
    </svg>
  );
}

/** Horizontal labelled bars, sorted. */
export function BarList({ data, format = (v: number) => String(v), max: maxIn, onClick }: { data: Array<{ k: string | number | null; c: number }>; format?: (v: number) => string; max?: number; onClick?: (k: string) => void }) {
  const max = maxIn ?? Math.max(1, ...data.map((d) => Number(d.c)));
  return (
    <ul className="space-y-2">
      {data.map((d, i) => (
        <li key={String(d.k) + i}>
          <button disabled={!onClick} onClick={() => onClick?.(String(d.k))} className="group w-full text-left disabled:cursor-default">
            <div className="mb-1 flex justify-between text-xs"><span className="truncate text-slate-700 group-hover:text-slate-900">{d.k ?? '—'}</span><span className="font-mono text-slate-600">{format(Number(d.c))}</span></div>
            <div className="h-2 overflow-hidden rounded-full bg-slate-900/[0.05]">
              <motion.div className="h-full rounded-full" style={{ background: `linear-gradient(90deg, ${colorAt(i)}, ${colorAt(i)}99)` }} initial={{ width: 0 }} animate={{ width: `${(Number(d.c) / max) * 100}%` }} transition={{ duration: 0.8, delay: i * 0.04 }} />
            </div>
          </button>
        </li>
      ))}
    </ul>
  );
}

/** Donut with legend. */
export function Donut({ data, size = 150, center, colors }: { data: Array<{ k: string; c: number }>; size?: number; center?: { value: string | number; label: string }; colors?: string[] }) {
  const total = data.reduce((s, d) => s + Number(d.c), 0) || 1;
  const r = size / 2 - 12;
  const c = 2 * Math.PI * r;
  let acc = 0;
  return (
    <div className="flex flex-wrap items-center gap-4">
      <svg width={size} height={size} className="-rotate-90 shrink-0" role="img" aria-label="Distribution">
        <circle cx={size / 2} cy={size / 2} r={r} stroke="rgba(15,23,42,.07)" strokeWidth="14" fill="none" />
        {data.map((d, i) => {
          const len = (Number(d.c) / total) * c;
          const el = (
            <motion.circle key={d.k} cx={size / 2} cy={size / 2} r={r} fill="none" stroke={colors?.[i] || colorAt(i)} strokeWidth="14"
              strokeDasharray={`${len} ${c - len}`} strokeDashoffset={-acc} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: i * 0.08 }}>
              <title>{`${d.k}: ${d.c}`}</title>
            </motion.circle>
          );
          acc += len;
          return el;
        })}
        {center && (
          <g className="rotate-90" style={{ transformOrigin: 'center' }}>
            <text x="50%" y="48%" textAnchor="middle" fill="#0F172A" fontSize="22" fontWeight="700" fontFamily="Space Grotesk">{center.value}</text>
            <text x="50%" y="62%" textAnchor="middle" fill="#475569" fontSize="10">{center.label}</text>
          </g>
        )}
      </svg>
      <ul className="min-w-[120px] flex-1 space-y-1.5 text-xs">
        {data.map((d, i) => (
          <li key={d.k} className="flex items-center gap-2">
            <span className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: colors?.[i] || colorAt(i) }} />
            <span className="truncate text-slate-700">{d.k}</span>
            <span className="ml-auto pl-2 font-mono text-slate-600">{d.c}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Small audio level meter bars (mic / speaker). */
export function LevelBars({ level, bars = 18, color = '#0891B2' }: { level: number; bars?: number; color?: string }) {
  const v = Math.min(1, level * 9);
  return (
    <div className="flex h-7 items-end gap-[3px]" aria-hidden="true">
      {Array.from({ length: bars }, (_, i) => {
        const shape = Math.sin((i / (bars - 1)) * Math.PI);
        const h = Math.max(0.14, 0.14 + v * shape * (0.7 + 0.3 * Math.sin(i * 1.7 + Date.now() / 160)));
        return (
          <span
            key={i}
            className="h-full w-[3px] origin-bottom rounded-full transition-transform duration-75 will-change-transform"
            style={{ transform: `scaleY(${h.toFixed(3)})`, background: color, opacity: 0.35 + v * 0.65 }}
          />
        );
      })}
    </div>
  );
}

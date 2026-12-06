import { AnimatePresence, motion } from 'framer-motion';
import { CircleAlert, CircleCheck, Eye, EyeOff, Info, Loader2, TriangleAlert, X } from 'lucide-react';
import { Component, useEffect, useState, type ErrorInfo, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { maskOtp, PRIORITY_STYLE, STATUS_STYLE } from '../lib/format';
import { useApp } from '../store/app';

export function Spinner({ className = 'h-4 w-4' }: { className?: string }) {
  return <Loader2 className={`${className} animate-spin`} aria-label="Loading" />;
}

export function StatusPill({ status, className = '' }: { status?: string; className?: string }) {
  const s = STATUS_STYLE[String(status)] || { label: String(status || '—'), cls: 'border-slate-900/10 bg-slate-900/5 text-slate-700', dot: 'bg-slate-400' };
  return (
    <span className={`chip ${s.cls} ${className}`}>
      <span className={`h-1.5 w-1.5 rounded-full ${s.dot}`} />
      {s.label}
    </span>
  );
}

export function PriorityPill({ p }: { p?: string }) {
  return <span className={`chip ${PRIORITY_STYLE[String(p)] || PRIORITY_STYLE.P4}`}>{p || 'P4'}</span>;
}

/** Masked 4-digit visit OTP with an accessible Show / Hide toggle. */
export function OtpReveal({
  otp,
  active = true,
  compact = false,
  className = '',
}: {
  otp?: unknown;
  active?: boolean;
  compact?: boolean;
  className?: string;
}) {
  const [show, setShow] = useState(false);
  useEffect(() => {
    setShow(false);
  }, [otp]);
  const hasOtp = active && Boolean(otp);
  const display = hasOtp ? (show ? String(otp) : maskOtp(otp)) : '—';
  return (
    <span className={`inline-flex items-center gap-2 ${className}`}>
      <span className={`font-mono font-bold tracking-widest ${compact ? 'text-[11px]' : 'text-lg text-slate-900'}`}>{display}</span>
      {hasOtp && (
        <button
          type="button"
          onClick={() => setShow((v) => !v)}
          aria-pressed={show}
          aria-label={show ? 'Hide OTP' : 'Show OTP'}
          className={`inline-flex items-center gap-1 rounded-[6px] border border-light-outline-variant bg-white font-medium text-light-primary transition hover:border-light-primary/50 hover:bg-teal-soft/50 ${
            compact ? 'px-1.5 py-0.5 text-[10px]' : 'px-2 py-0.5 text-xs'
          }`}
        >
          {show ? <EyeOff className="h-3 w-3" /> : <Eye className="h-3 w-3" />}
          <span>{show ? 'Hide' : 'Show'}</span>
        </button>
      )}
    </span>
  );
}

export function Badge({ children, tone = 'slate', className = '' }: { children: ReactNode; tone?: 'slate' | 'cyan' | 'violet' | 'emerald' | 'amber' | 'rose' | 'pink'; className?: string }) {
  const tones: Record<string, string> = {
    slate: 'border-slate-900/10 bg-slate-900/5 text-slate-700',
    cyan: 'border-cyan-400/30 bg-cyan-400/10 text-cyan-700',
    violet: 'border-violet-400/30 bg-violet-400/10 text-violet-700',
    emerald: 'border-emerald-400/30 bg-emerald-400/10 text-emerald-700',
    amber: 'border-amber-400/30 bg-amber-400/10 text-amber-700',
    rose: 'border-rose-400/30 bg-rose-400/10 text-rose-700',
    pink: 'border-pink-400/30 bg-pink-400/10 text-pink-700',
  };
  return <span className={`chip ${tones[tone]} ${className}`}>{children}</span>;
}

/** Circular health gauge (0-100) used across the wallet and device drawer. */
export function HealthRing({ score, color, size = 64, stroke = 7, label }: { score: number; color: string; size?: number; stroke?: number; label?: string }) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const pct = Math.max(0, Math.min(100, score)) / 100;
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }} role="img" aria-label={`Health score ${score} out of 100`}>
      <svg width={size} height={size} className="-rotate-90">
        <circle cx={size / 2} cy={size / 2} r={r} stroke="rgba(15,23,42,.08)" strokeWidth={stroke} fill="none" />
        <motion.circle
          cx={size / 2} cy={size / 2} r={r} stroke={color} strokeWidth={stroke} fill="none" strokeLinecap="round"
          strokeDasharray={c} initial={{ strokeDashoffset: c }} animate={{ strokeDashoffset: c * (1 - pct) }} transition={{ duration: 1.1, ease: 'easeOut' }}
          style={{ filter: `drop-shadow(0 0 6px ${color}66)` }}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center leading-none">
        <span className="font-display font-bold text-slate-900" style={{ fontSize: size * 0.28 }}>{score}</span>
        {label && <span className="mt-0.5 text-[9px] uppercase tracking-wider text-slate-600">{label}</span>}
      </div>
    </div>
  );
}

export function Modal({ open, onClose, title, subtitle, children, width = 'max-w-lg', icon }: { open: boolean; onClose: () => void; title: ReactNode; subtitle?: ReactNode; children: ReactNode; width?: string; icon?: ReactNode }) {
  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [open, onClose]);
  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div className="fixed inset-0 z-[60] flex items-end justify-center bg-slate-900/70 p-0 backdrop-blur-sm sm:items-center sm:p-4" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
          <motion.div role="dialog" aria-modal="true" className={`card flex max-h-[92vh] w-full ${width} flex-col overflow-hidden rounded-b-none sm:rounded-2xl`} initial={{ y: 30, opacity: 0, scale: 0.98 }} animate={{ y: 0, opacity: 1, scale: 1 }} exit={{ y: 20, opacity: 0 }}>
            <div className="flex shrink-0 items-start gap-3 border-b border-slate-900/[0.07] px-5 py-4 sm:px-6">
              {icon && <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-gradient-to-br from-cyan-400/20 to-violet-500/20 text-cyan-800">{icon}</div>}
              <div className="min-w-0 flex-1">
                <h3 className="font-display text-lg font-semibold text-slate-900">{title}</h3>
                {subtitle && <p className="mt-0.5 text-sm text-slate-600">{subtitle}</p>}
              </div>
              <button className="rounded-lg p-1.5 text-slate-600 hover:bg-slate-900/5 hover:text-slate-900" onClick={onClose} aria-label="Close"><X className="h-5 w-5" /></button>
            </div>
            <div className="chat-scroll flex-1 overflow-y-auto px-5 py-4 sm:px-6">{children}</div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body
  );
}

export function Drawer({ open, onClose, title, subtitle, children, width = 'max-w-2xl', actions }: { open: boolean; onClose: () => void; title: ReactNode; subtitle?: ReactNode; children: ReactNode; width?: string; actions?: ReactNode }) {
  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [open, onClose]);
  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div className="fixed inset-0 z-50 flex justify-end bg-black/50 backdrop-blur-[2px]" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
          <motion.aside role="dialog" aria-modal="true" className={`flex h-full w-full ${width} flex-col border-l border-slate-900/10 bg-white/95 shadow-2xl backdrop-blur-xl`} initial={{ x: 60, opacity: 0 }} animate={{ x: 0, opacity: 1 }} exit={{ x: 60, opacity: 0 }} transition={{ type: 'spring', damping: 28, stiffness: 260 }}>
            <header className="flex items-start gap-3 border-b border-slate-900/[0.07] px-5 py-4">
              <div className="min-w-0 flex-1">
                <div className="font-display text-lg font-semibold text-slate-900">{title}</div>
                {subtitle && <div className="mt-0.5 text-sm text-slate-600">{subtitle}</div>}
              </div>
              {actions}
              <button className="rounded-lg p-1.5 text-slate-600 hover:bg-slate-900/5 hover:text-slate-900" onClick={onClose} aria-label="Close"><X className="h-5 w-5" /></button>
            </header>
            <div className="flex-1 overflow-y-auto p-5">{children}</div>
          </motion.aside>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body
  );
}

export function Toasts() {
  const toasts = useApp((s) => s.toasts);
  const dismiss = useApp((s) => s.dismissToast);
  const icon = { success: <CircleCheck className="h-5 w-5 text-emerald-700" />, error: <CircleAlert className="h-5 w-5 text-rose-700" />, info: <Info className="h-5 w-5 text-cyan-700" />, warning: <TriangleAlert className="h-5 w-5 text-amber-700" /> };
  return (
    <div className="pointer-events-none fixed bottom-4 right-4 z-[80] flex w-[min(380px,calc(100vw-2rem))] flex-col gap-2" aria-live="polite">
      <AnimatePresence>
        {toasts.map((t) => (
          <motion.div key={t.id} layout initial={{ opacity: 0, y: 20, scale: 0.96 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, x: 40 }} className="card pointer-events-auto flex gap-3 p-3.5">
            {icon[t.kind]}
            <div className="min-w-0 flex-1">
              <div className="text-sm font-semibold text-slate-900">{t.title}</div>
              {t.body && <div className="mt-0.5 text-xs text-slate-600">{t.body}</div>}
            </div>
            <button onClick={() => dismiss(t.id)} className="text-slate-500 hover:text-slate-900" aria-label="Dismiss"><X className="h-4 w-4" /></button>
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
}

export function Empty({ icon, title, body, action }: { icon: ReactNode; title: string; body?: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-slate-900/10 px-6 py-12 text-center">
      <div className="mb-3 grid h-12 w-12 place-items-center rounded-2xl bg-slate-900/5 text-slate-600">{icon}</div>
      <div className="font-semibold text-slate-900">{title}</div>
      {body && <p className="mt-1 max-w-sm text-sm text-slate-600">{body}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function Stat({ icon, label, value, hint, tone = 'cyan', onClick }: { icon: ReactNode; label: string; value: ReactNode; hint?: ReactNode; tone?: 'cyan' | 'violet' | 'emerald' | 'amber' | 'rose' | 'pink'; onClick?: () => void }) {
  const tones: Record<string, string> = {
    cyan: 'from-cyan-400/20 text-cyan-700', violet: 'from-violet-400/20 text-violet-700', emerald: 'from-emerald-400/20 text-emerald-700',
    amber: 'from-amber-400/20 text-amber-700', rose: 'from-rose-400/20 text-rose-700', pink: 'from-pink-400/20 text-pink-700',
  };
  const Comp = onClick ? 'button' : 'div';
  return (
    <Comp onClick={onClick} className={`card ${onClick ? 'card-hover text-left' : ''} relative overflow-hidden p-4`}>
      <div className={`pointer-events-none absolute -right-6 -top-6 h-24 w-24 rounded-full bg-gradient-to-br ${tones[tone]} to-transparent blur-2xl`} />
      <div className="flex items-center gap-2 text-xs font-medium uppercase tracking-wider text-slate-600">
        <span className={tones[tone].split(' ')[1]}>{icon}</span>
        {label}
      </div>
      <div className="mt-2 font-display text-2xl font-bold text-slate-900">{value}</div>
      {hint && <div className="mt-0.5 text-xs text-slate-600">{hint}</div>}
    </Comp>
  );
}

export function Segmented<T extends string>({ value, onChange, options, size = 'md' }: { value: T; onChange: (v: T) => void; options: Array<{ value: T; label: ReactNode; count?: number }>; size?: 'sm' | 'md' }) {
  return (
    <div className="inline-flex flex-wrap gap-1 rounded-[10px] border border-fx-line bg-fx-low p-1" role="tablist">
      {options.map((o) => (
        <button type="button" key={o.value} role="tab" aria-selected={value === o.value} onClick={() => onChange(o.value)}
          className={`relative rounded-lg ${size === 'sm' ? 'px-2.5 py-1 text-xs' : 'px-3 py-1.5 text-sm'} font-medium transition ${value === o.value ? 'text-teal-800' : 'text-slate-600 hover:text-slate-900'}`}>
          {value === o.value && <motion.span layoutId={`seg-${options.map((x) => x.value).join('')}`} className="absolute inset-0 rounded-lg bg-white shadow-sm ring-1 ring-slate-200" transition={{ type: 'spring', damping: 26, stiffness: 300 }} />}
          <span className="relative flex items-center gap-1.5">{o.label}{o.count !== undefined && <span className={`rounded-full px-1.5 text-[10px] ${value === o.value ? 'bg-teal-100 text-teal-800' : 'bg-slate-900/10'}`}>{o.count}</span>}</span>
        </button>
      ))}
    </div>
  );
}

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: ReactNode }) {
  return (
    <label className="block">
      <span className="label">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-slate-600">{hint}</span>}
    </label>
  );
}

export function SectionHeader({ icon, title, subtitle, right }: { icon?: ReactNode; title: ReactNode; subtitle?: ReactNode; right?: ReactNode }) {
  return (
    <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
      <div className="flex min-w-0 items-center gap-3">
        {icon && <div className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-gradient-to-br from-cyan-400/20 to-violet-500/20 text-cyan-700">{icon}</div>}
        <div className="min-w-0">
          <h2 className="section-title">{title}</h2>
          {subtitle && <p className="text-sm text-slate-600">{subtitle}</p>}
        </div>
      </div>
      {right}
    </div>
  );
}

export function Skeleton({ className = 'h-24' }: { className?: string }) {
  return <div className={`skeleton ${className}`} />;
}

/** Keeps one broken widget (e.g. WebGL lost) from blanking the whole page. */
export class ErrorBoundary extends Component<{ children: ReactNode; fallback?: ReactNode; label?: string }, { err: Error | null }> {
  state = { err: null as Error | null };
  static getDerivedStateFromError(err: Error) {
    return { err };
  }
  componentDidCatch(err: Error, info: ErrorInfo) {
    console.warn(`[FixNexus] ${this.props.label || 'view'} failed`, err, info.componentStack);
  }
  render() {
    if (this.state.err)
      return this.props.fallback ?? (
        <div className="rounded-2xl border border-amber-400/25 bg-amber-500/10 p-4 text-sm text-amber-800">
          This section hit a problem ({this.state.err.message}).{' '}
          <button className="underline" onClick={() => this.setState({ err: null })}>Try again</button>
        </div>
      );
    return this.props.children;
  }
}

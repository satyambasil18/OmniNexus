export const inr = (n: unknown) => `₹${Math.round(Number(n || 0)).toLocaleString('en-IN')}`;

export function timeAgo(iso?: unknown): string {
  if (!iso) return '';
  const t = new Date(String(iso)).getTime();
  if (Number.isNaN(t)) return String(iso);
  const s = Math.round((Date.now() - t) / 1000);
  if (s < 0) {
    const f = -s;
    if (f < 3600) return `in ${Math.round(f / 60)} min`;
    if (f < 86400) return `in ${Math.round(f / 3600)} h`;
    return `in ${Math.round(f / 86400)} d`;
  }
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  if (s < 86400 * 30) return `${Math.round(s / 86400)} d ago`;
  return new Date(t).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}

export const fmtDate = (d?: unknown) => (d ? new Date(String(d).length === 10 ? `${d}T00:00:00` : String(d)).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '—');
export const fmtDateTime = (d?: unknown) => (d ? new Date(String(d)).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—');
/** Masks a visit OTP as `****` when present, or `—` when absent. */
export const maskOtp = (otp?: unknown): string => (otp ? '****' : '—');

export const STATUS_STYLE: Record<string, { label: string; cls: string; dot: string }> = {
  NEW: { label: 'New', cls: 'border-sky-400/30 bg-sky-400/10 text-sky-700', dot: 'bg-sky-400' },
  BOOKED: { label: 'Booked', cls: 'border-cyan-400/30 bg-cyan-400/10 text-cyan-700', dot: 'bg-cyan-400' },
  ASSIGNED: { label: 'Assigned', cls: 'border-indigo-400/30 bg-indigo-400/10 text-indigo-700', dot: 'bg-indigo-400' },
  ON_THE_WAY: { label: 'On the way', cls: 'border-violet-400/30 bg-violet-400/10 text-violet-700', dot: 'bg-violet-400' },
  IN_PROGRESS: { label: 'In progress', cls: 'border-amber-400/30 bg-amber-400/10 text-amber-700', dot: 'bg-amber-400' },
  AWAITING_PARTS: { label: 'Awaiting parts', cls: 'border-orange-400/30 bg-orange-400/10 text-orange-700', dot: 'bg-orange-400' },
  RESOLVED: { label: 'Resolved', cls: 'border-emerald-400/30 bg-emerald-400/10 text-emerald-700', dot: 'bg-emerald-400' },
  CLOSED: { label: 'Closed', cls: 'border-slate-400/30 bg-slate-400/10 text-slate-700', dot: 'bg-slate-400' },
  CANCELLED: { label: 'Cancelled', cls: 'border-slate-500/30 bg-slate-500/10 text-slate-600', dot: 'bg-slate-500' },
  ESCALATED: { label: 'Escalated', cls: 'border-rose-400/30 bg-rose-400/10 text-rose-700', dot: 'bg-rose-400' },
  // queues
  REQUESTED: { label: 'Requested', cls: 'border-sky-400/30 bg-sky-400/10 text-sky-700', dot: 'bg-sky-400' },
  SCHEDULED: { label: 'Scheduled', cls: 'border-indigo-400/30 bg-indigo-400/10 text-indigo-700', dot: 'bg-indigo-400' },
  CALLED: { label: 'Called', cls: 'border-emerald-400/30 bg-emerald-400/10 text-emerald-700', dot: 'bg-emerald-400' },
  COMPLETED: { label: 'Completed', cls: 'border-emerald-400/30 bg-emerald-400/10 text-emerald-700', dot: 'bg-emerald-400' },
  NO_ANSWER: { label: 'No answer', cls: 'border-amber-400/30 bg-amber-400/10 text-amber-700', dot: 'bg-amber-400' },
  IN_REVIEW: { label: 'In review', cls: 'border-amber-400/30 bg-amber-400/10 text-amber-700', dot: 'bg-amber-400' },
  CONVERTED: { label: 'Converted', cls: 'border-emerald-400/30 bg-emerald-400/10 text-emerald-700', dot: 'bg-emerald-400' },
  WAITING: { label: 'Waiting', cls: 'border-amber-400/30 bg-amber-400/10 text-amber-700', dot: 'bg-amber-400' },
  ACTIVE: { label: 'Live', cls: 'border-emerald-400/30 bg-emerald-400/10 text-emerald-700', dot: 'bg-emerald-400' },
  PENDING: { label: 'Pending', cls: 'border-amber-400/30 bg-amber-400/10 text-amber-700', dot: 'bg-amber-400' },
  EXECUTED: { label: 'Executed', cls: 'border-emerald-400/30 bg-emerald-400/10 text-emerald-700', dot: 'bg-emerald-400' },
  IN_STOCK: { label: 'In stock', cls: 'border-emerald-400/30 bg-emerald-400/10 text-emerald-700', dot: 'bg-emerald-400' },
  LOW_STOCK: { label: 'Low stock', cls: 'border-amber-400/30 bg-amber-400/10 text-amber-700', dot: 'bg-amber-400' },
  CALLBACK_SCHEDULED: { label: 'Callback set', cls: 'border-indigo-400/30 bg-indigo-400/10 text-indigo-700', dot: 'bg-indigo-400' },
  CALLBACK: { label: 'Moved to callback', cls: 'border-indigo-400/30 bg-indigo-400/10 text-indigo-700', dot: 'bg-indigo-400' },
  ORDERED: { label: 'Ordered', cls: 'border-sky-400/30 bg-sky-400/10 text-sky-700', dot: 'bg-sky-400' },
  IN_TRANSIT: { label: 'In transit', cls: 'border-violet-400/30 bg-violet-400/10 text-violet-700', dot: 'bg-violet-400' },
  RECEIVED: { label: 'Received', cls: 'border-emerald-400/30 bg-emerald-400/10 text-emerald-700', dot: 'bg-emerald-400' },
  EXPIRED: { label: 'Expired', cls: 'border-slate-500/30 bg-slate-500/10 text-slate-600', dot: 'bg-slate-500' },
  FAILED: { label: 'Failed', cls: 'border-rose-400/30 bg-rose-400/10 text-rose-700', dot: 'bg-rose-400' },
  NEEDS_ORDER: { label: 'Needs order', cls: 'border-rose-400/30 bg-rose-400/10 text-rose-700', dot: 'bg-rose-400' },
};

export const PRIORITY_STYLE: Record<string, string> = {
  P1: 'border-rose-400/40 bg-rose-500/15 text-rose-700',
  P2: 'border-amber-400/40 bg-amber-500/15 text-amber-700',
  P3: 'border-sky-400/40 bg-sky-500/15 text-sky-700',
  P4: 'border-slate-400/30 bg-slate-500/10 text-slate-700',
};

export const SLA_STYLE: Record<string, string> = {
  ON_TRACK: 'text-emerald-700',
  AT_RISK: 'text-amber-700',
  BREACHED: 'text-rose-700',
  MET: 'text-emerald-700',
  MISSED: 'text-rose-700',
  CLOSED: 'text-slate-600',
};

export const HEALTH_COLOR: Record<string, string> = { EXCELLENT: '#10B981', GOOD: '#0891B2', FAIR: '#F59E0B', AT_RISK: '#F43F5E' };

export function slaText(sla?: { state?: string; minutesLeft?: number }) {
  if (!sla?.state) return '';
  const m = Number(sla.minutesLeft ?? 0);
  if (sla.state === 'BREACHED') return `Breached ${fmtMins(-m)} ago`;
  if (['MET', 'MISSED', 'CLOSED'].includes(sla.state)) return sla.state === 'MET' ? 'SLA met' : sla.state === 'MISSED' ? 'SLA missed' : 'Closed';
  return `${fmtMins(m)} left`;
}
export const fmtMins = (m: number) => (Math.abs(m) >= 60 * 24 ? `${Math.round(m / 1440)}d` : Math.abs(m) >= 60 ? `${Math.floor(m / 60)}h ${Math.abs(m) % 60}m` : `${Math.max(0, m)}m`);

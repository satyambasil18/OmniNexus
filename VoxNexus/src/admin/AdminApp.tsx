import { AnimatePresence, motion } from 'framer-motion';
import { Boxes, ClipboardList, Download, Gauge, Library, LogOut, ReceiptText, ScrollText, Search, Sparkles, Ticket, Users, Wrench } from 'lucide-react';
import { lazy, Suspense, useEffect, useState } from 'react';
import { api } from '../lib/api';
import { useData } from '../lib/hooks';
import { navigate, useRoute } from '../lib/router';
import type { Row } from '../lib/types';
import { useApp } from '../store/app';
import { ErrorBoundary, Spinner } from '../components/ui';
import { ActionProvider } from './actions';
import Copilot from './Copilot';
import Overview from './Overview';
import DeviceReviews from './DeviceReviews';
import { toast as pushToast, toastError } from '../store/app';

const TicketsBoard = lazy(() => import('./TicketsBoard'));
const Queues = lazy(() => import('./Queues'));
const Ops = lazy(() => import('./Ops'));

export default function AdminApp() {
  const { section } = useRoute();
  const user = useApp((s) => s.user)!;
  const logout = useApp((s) => s.logout);
  const last = useApp((s) => s.lastEvent);
  const tick = useApp((s) => s.liveEventsTick);
  const toast = useApp((s) => s.toast);
  const [copilot, setCopilot] = useState(() => window.innerWidth >= 1280);
  const [wide, setWide] = useState(false);
  const { data: ov, reload } = useData(() => api.get<{ stats: Row }>('/admin/overview'), [], ['ticket_updated', 'callback_updated', 'request_updated', 'handoff_updated', 'action_executed']);
  const st = ov?.stats || {};
  const { data: pending, reload: reloadReviews } = useData(() => api.get<{ reviews: Row[] }>('/admin/device-reviews'), [], ['action_executed', 'notification']);
  const [q, setQ] = useState('');
  const exportCsv = async () => {
    try {
      const out = await api.get<{ tickets: Row[] }>('/admin/tickets?status=');
      const cols = ['ticket_id', 'status', 'priority', 'customer_name', 'customer_city', 'brand', 'appliance_type', 'issue_summary', 'provider_type', 'final_price_inr', 'created_at'];
      const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
      const csv = [cols.join(','), ...out.tickets.map((t) => cols.map((c) => esc(t[c])).join(','))].join('\n');
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
      a.download = `fixnexus-tickets-${new Date().toISOString().slice(0, 10)}.csv`;
      a.click();
      pushToast('success', 'Exported', `${out.tickets.length} tickets saved as CSV`);
    } catch (e) {
      toastError(e, 'Export failed');
    }
  };
  useEffect(() => {
    if (!section) navigate('overview');
  }, [section]);
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); document.getElementById('global-search')?.focus(); } };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, []);
  useEffect(() => {
    if (!last) return;
    if (last.event === 'handoff_updated' && last.payload.status === 'WAITING') toast('warning', 'Customer waiting for an agent', `${last.payload.customer_name || ''} · ${last.payload.reason || ''}`);
    if (last.event === 'callback_updated' && last.payload.status === 'REQUESTED') toast('info', 'New callback request', `${last.payload.customer_name || ''} · ${last.payload.preferred_window || ''}`);
    if (last.event === 'request_updated' && last.payload.status === 'NEW') toast('info', 'New support request', `${last.payload.customer_name || ''} · ${last.payload.urgency || ''}`);
  }, [tick]); // eslint-disable-line react-hooks/exhaustive-deps

  const isAdmin = user.role === 'ADMIN';
  const NAV = isAdmin
    ? [
        { key: 'overview', label: 'Overview', icon: Gauge },
        { key: 'tickets', label: 'Tickets', icon: Ticket, badge: st.p1_open, tone: 'rose' },
        { key: 'queues', label: 'Queues', icon: ClipboardList, badge: Number(st.callbacks_waiting || 0) + Number(st.requests_new || 0) + Number(st.handoffs_waiting || 0), tone: 'amber' },
        { key: 'reviews', label: 'Invoice reviews', icon: ReceiptText, badge: pending?.reviews?.length, tone: 'violet' },
        { key: 'technicians', label: 'Technicians', icon: Wrench },
        { key: 'inventory', label: 'Inventory', icon: Boxes, badge: st.parts_needs_order, tone: 'violet' },
        { key: 'customers', label: 'Customers', icon: Users },
        { key: 'knowledge', label: 'Knowledge', icon: Library },
        { key: 'audit', label: 'Audit log', icon: ScrollText },
      ]
    : [
        { key: 'overview', label: 'My Overview', icon: Gauge },
        { key: 'tickets', label: 'My Tickets', icon: Ticket, badge: st.p1_open, tone: 'rose' },
        { key: 'queues', label: 'My Queues', icon: ClipboardList, badge: Number(st.callbacks_waiting || 0) + Number(st.requests_new || 0) + Number(st.handoffs_waiting || 0), tone: 'amber' },
        { key: 'knowledge', label: 'Knowledge', icon: Library },
      ];
  const active = NAV.some((x) => x.key === section) ? section : 'overview';

  return (
    <ActionProvider onExecuted={() => { reload(true); reloadReviews(true); }}>
      <div className="relative flex min-h-[100dvh]">
        <div className="aurora" />
        <aside className="stage-ctx sticky top-0 z-30 hidden h-[100dvh] w-64 shrink-0 flex-col border-r border-stage-border bg-stage-navy text-stage-on lg:flex">
          <div className="flex items-center gap-2.5 px-5 py-4">
            <img src="/voxnexus_logo.png" alt="VoxNexus logo" className="h-9 w-9 rounded-[10px] object-cover ring-1 ring-stage-border" />
            <div><div className="font-display font-bold text-white">FixNexus Ops</div><div className="text-[11px] text-stage-muted">Support console</div></div>
          </div>
          <nav className="flex-1 space-y-0.5 px-3" aria-label="Console">
            {NAV.map((x) => (
              <button key={x.key} onClick={() => navigate(x.key)} className={`relative flex w-full items-center gap-3 rounded-[10px] px-3 py-2.5 text-sm font-medium ${active === x.key ? 'text-stage-teal' : 'text-stage-muted hover:bg-stage-surface hover:text-white'}`} aria-current={active === x.key ? 'page' : undefined}>
                {active === x.key && <motion.span layoutId="anav" className="absolute inset-0 rounded-[10px] bg-stage-surface" />}
                <x.icon className="relative h-4 w-4" /><span className="relative flex-1 text-left">{x.label}</span>
                {Number(x.badge) > 0 && <span className={`relative rounded-full px-1.5 py-0.5 text-[10px] font-bold ${x.tone === 'rose' ? 'bg-rose-500/80 text-white' : x.tone === 'amber' ? 'bg-amber-400 text-ink-950' : 'bg-violet-500/80 text-white'}`}>{x.badge}</span>}
              </button>
            ))}
          </nav>
          <div className="border-t border-stage-border p-3">
            <div className="flex items-center gap-2.5"><div className="grid h-9 w-9 place-items-center rounded-full bg-stage-surface text-xs font-bold text-stage-indigo ring-1 ring-stage-border">{user.displayName.split(' ').map((x) => x[0]).join('').slice(0, 2)}</div><div className="min-w-0"><div className="truncate text-sm font-semibold text-white">{user.displayName}</div><div className="text-[11px] text-stage-muted">{user.role === 'ADMIN' ? 'Support Lead' : 'Support agent'} · {user.username}</div></div></div>
            <button onClick={logout} className="btn-ghost mt-3 w-full"><LogOut className="h-4 w-4" />Sign out</button>
          </div>
        </aside>

        <div className="relative z-10 flex min-w-0 flex-1 flex-col">
          <header className="sticky top-0 z-20 flex items-center gap-2 border-b border-light-outline-variant bg-light-surface-bright/95 px-4 py-3 backdrop-blur-md">
            <img src="/voxnexus_logo.png" alt="VoxNexus logo" className="h-7 w-7 shrink-0 rounded-[8px] object-cover ring-1 ring-light-outline-variant lg:hidden" />
            <select className="input w-auto lg:hidden" value={active} onChange={(e) => navigate(e.target.value)} aria-label="Section">{NAV.map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}</select>
            <div className="hidden text-sm text-slate-600 lg:block">{new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' })} · <span className="text-emerald-700">● live</span> · <span className="font-medium text-slate-800">{isAdmin ? 'Admin Command Center (All Data)' : `Agent Workspace · ${user.displayName.split(' (')[0]} (Assigned Only)`}</span></div>
            <form className="relative ml-2 hidden w-64 md:block" onSubmit={(e) => { e.preventDefault(); if (q.trim()) navigate('tickets', '', { q: q.trim() }); }}>
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-fx-outline" />
              <input id="global-search" className="input pl-9 pr-10 text-sm" placeholder="Search tickets, customers…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Global search" />
              <span className="kbd pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2">⌘K</span>
            </form>
            <div className="ml-auto flex items-center gap-2">
              <button onClick={exportCsv} className="btn-ghost btn-sm" title="Download all tickets as CSV"><Download className="h-4 w-4" />Export</button>
              <span className="hidden text-xs text-slate-600 sm:inline">{st.open_tickets ?? '…'} open · <span className="text-rose-700">{st.sla_breached ?? '…'} breached</span></span>
              <button onClick={() => setCopilot(!copilot)} className={copilot ? 'btn-ghost btn-sm' : 'btn-primary btn-sm'}><Sparkles className="h-4 w-4" />Copilot</button>
              <button onClick={logout} className="rounded-xl border border-slate-900/10 p-2 text-slate-600 hover:text-slate-900 lg:hidden" aria-label="Sign out"><LogOut className="h-4 w-4" /></button>
            </div>
          </header>
          <main className="min-w-0 flex-1 p-4 lg:p-6">
            <Suspense fallback={<div className="grid h-64 place-items-center"><Spinner className="h-6 w-6" /></div>}>
              <AnimatePresence mode="wait" initial={false}>
                <motion.div
                  key={active}
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -4 }}
                  transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
                >
                  <ErrorBoundary key={active} label={active}>
                  {active === 'overview' && <Overview />}
                  {active === 'tickets' && <TicketsBoard />}
                  {active === 'queues' && <Queues />}
                  {isAdmin && active === 'reviews' && <DeviceReviews />}
                  {(isAdmin ? ['technicians', 'inventory', 'customers', 'knowledge', 'audit'] : ['knowledge']).includes(active) && <Ops view={active as 'technicians'} />}
                  </ErrorBoundary>
                </motion.div>
              </AnimatePresence>
            </Suspense>
          </main>
        </div>

        <AnimatePresence>
          {copilot && (
            <motion.aside initial={{ x: 40, opacity: 0 }} animate={{ x: 0, opacity: 1 }} exit={{ x: 40, opacity: 0 }} className={`fixed inset-y-0 right-0 z-40 w-full ${wide ? 'max-w-2xl' : 'max-w-md'} border-l border-slate-900/10 bg-white/95 backdrop-blur-xl xl:sticky xl:top-0 xl:h-[100dvh] xl:shrink-0 transition-[max-width]`}>
              <Copilot onClose={() => setCopilot(false)} wide={wide} onToggleWide={() => setWide(!wide)} />
            </motion.aside>
          )}
        </AnimatePresence>
      </div>
    </ActionProvider>
  );
}

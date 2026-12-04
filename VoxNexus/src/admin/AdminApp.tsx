import { AnimatePresence, motion } from 'framer-motion';
import { Boxes, ClipboardList, Gauge, Library, LogOut, ScrollText, Sparkles, Ticket, Users, Wrench } from 'lucide-react';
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
  useEffect(() => {
    if (!section) navigate('overview');
  }, [section]);
  useEffect(() => {
    if (!last) return;
    if (last.event === 'handoff_updated' && last.payload.status === 'WAITING') toast('warning', 'Customer waiting for an agent', `${last.payload.customer_name || ''} · ${last.payload.reason || ''}`);
    if (last.event === 'callback_updated' && last.payload.status === 'REQUESTED') toast('info', 'New callback request', `${last.payload.customer_name || ''} · ${last.payload.preferred_window || ''}`);
    if (last.event === 'request_updated' && last.payload.status === 'NEW') toast('info', 'New support request', `${last.payload.customer_name || ''} · ${last.payload.urgency || ''}`);
  }, [tick]); // eslint-disable-line react-hooks/exhaustive-deps

  const NAV = [
    { key: 'overview', label: 'Overview', icon: Gauge },
    { key: 'tickets', label: 'Tickets', icon: Ticket, badge: st.p1_open, tone: 'rose' },
    { key: 'queues', label: 'Queues', icon: ClipboardList, badge: Number(st.callbacks_waiting || 0) + Number(st.requests_new || 0) + Number(st.handoffs_waiting || 0), tone: 'amber' },
    { key: 'technicians', label: 'Technicians', icon: Wrench },
    { key: 'inventory', label: 'Inventory', icon: Boxes, badge: st.parts_needs_order, tone: 'violet' },
    { key: 'customers', label: 'Customers', icon: Users },
    { key: 'knowledge', label: 'Knowledge', icon: Library },
    { key: 'audit', label: 'Audit log', icon: ScrollText },
  ];
  const active = NAV.some((x) => x.key === section) ? section : 'overview';

  return (
    <ActionProvider onExecuted={() => reload(true)}>
      <div className="relative flex min-h-screen">
        <div className="aurora" />
        <aside className="sticky top-0 z-30 hidden h-screen w-60 shrink-0 flex-col border-r border-slate-900/[0.06] bg-white/85 backdrop-blur-xl lg:flex">
          <div className="flex items-center gap-2.5 px-5 py-4">
            <img src="/voxnexus_logo.png" alt="" className="h-8 w-8 rounded-lg" />
            <div><div className="font-display font-bold text-slate-900">FixNexus <span className="text-gradient">Ops</span></div><div className="text-[10px] uppercase tracking-wider text-slate-500">Support console</div></div>
          </div>
          <nav className="flex-1 space-y-0.5 px-3" aria-label="Console">
            {NAV.map((x) => (
              <button key={x.key} onClick={() => navigate(x.key)} className={`relative flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium ${active === x.key ? 'text-slate-900' : 'text-slate-600 hover:bg-slate-900/[0.04] hover:text-slate-900'}`} aria-current={active === x.key ? 'page' : undefined}>
                {active === x.key && <motion.span layoutId="anav" className="absolute inset-0 rounded-xl border border-violet-400/25 bg-violet-400/10" />}
                <x.icon className="relative h-4 w-4" /><span className="relative flex-1 text-left">{x.label}</span>
                {Number(x.badge) > 0 && <span className={`relative rounded-full px-1.5 py-0.5 text-[10px] font-bold ${x.tone === 'rose' ? 'bg-rose-500/80 text-white' : x.tone === 'amber' ? 'bg-amber-400 text-ink-950' : 'bg-violet-500/80 text-white'}`}>{x.badge}</span>}
              </button>
            ))}
          </nav>
          <div className="m-3 rounded-xl border border-slate-900/[0.06] bg-slate-900/[0.03] p-3">
            <div className="text-sm font-semibold text-slate-900">{user.displayName}</div>
            <div className="text-[11px] text-slate-600">{user.role} · {user.username}</div>
            <button onClick={logout} className="mt-2 flex items-center gap-1.5 text-xs text-slate-600 hover:text-slate-900"><LogOut className="h-3.5 w-3.5" />Sign out</button>
          </div>
        </aside>

        <div className="relative z-10 flex min-w-0 flex-1 flex-col">
          <header className="sticky top-0 z-20 flex items-center gap-2 border-b border-slate-900/[0.06] bg-white/80 px-4 py-3 backdrop-blur-xl">
            <select className="input w-auto lg:hidden" value={active} onChange={(e) => navigate(e.target.value)} aria-label="Section">{NAV.map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}</select>
            <div className="hidden text-sm text-slate-600 lg:block">{new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' })} · <span className="text-emerald-700">● live</span></div>
            <div className="ml-auto flex items-center gap-2">
              <span className="hidden text-xs text-slate-600 sm:inline">{st.open_tickets ?? '…'} open · <span className="text-rose-700">{st.sla_breached ?? '…'} breached</span></span>
              <button onClick={() => setCopilot(!copilot)} className={copilot ? 'btn-ghost btn-sm' : 'btn-primary btn-sm'}><Sparkles className="h-4 w-4" />Copilot</button>
              <button onClick={logout} className="rounded-xl border border-slate-900/10 p-2 text-slate-600 hover:text-slate-900 lg:hidden" aria-label="Sign out"><LogOut className="h-4 w-4" /></button>
            </div>
          </header>
          <main className="min-w-0 flex-1 p-4 lg:p-6">
            <Suspense fallback={<div className="grid h-64 place-items-center"><Spinner className="h-6 w-6" /></div>}>
              <>
                <motion.div key={active} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.15 }}>
                  <ErrorBoundary key={active} label={active}>
                  {active === 'overview' && <Overview />}
                  {active === 'tickets' && <TicketsBoard />}
                  {active === 'queues' && <Queues />}
                  {['technicians', 'inventory', 'customers', 'knowledge', 'audit'].includes(active) && <Ops view={active as 'technicians'} />}
                  </ErrorBoundary>
                </motion.div>
              </>
            </Suspense>
          </main>
        </div>

        <AnimatePresence>
          {copilot && (
            <motion.aside initial={{ x: 40, opacity: 0 }} animate={{ x: 0, opacity: 1 }} exit={{ x: 40, opacity: 0 }} className={`fixed inset-y-0 right-0 z-40 w-full ${wide ? 'max-w-2xl' : 'max-w-md'} border-l border-slate-900/10 bg-white/95 backdrop-blur-xl xl:sticky xl:top-0 xl:h-screen xl:shrink-0 transition-[max-width]`}>
              <Copilot onClose={() => setCopilot(false)} wide={wide} onToggleWide={() => setWide(!wide)} />
            </motion.aside>
          )}
        </AnimatePresence>
      </div>
    </ActionProvider>
  );
}

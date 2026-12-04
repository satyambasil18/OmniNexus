import { AnimatePresence, motion } from 'framer-motion';
import { Bell, BookOpenCheck, Crown, Headset, LayoutDashboard, LogOut, Sparkles, Ticket } from 'lucide-react';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { api } from '../lib/api';
import { timeAgo } from '../lib/format';
import { useData } from '../lib/hooks';
import { navigate, useRoute } from '../lib/router';
import type { Row } from '../lib/types';
import { useApp } from '../store/app';
import { ErrorBoundary, Spinner } from '../components/ui';
import { HelplineBar } from '../components/widgets';
import Home from './Home';

const Assistant = lazy(() => import('./Assistant'));
const HelpCenter = lazy(() => import('./HelpCenter'));
const Tickets = lazy(() => import('./Tickets'));
const Support = lazy(() => import('./Support'));
const Plans = lazy(() => import('./Plans'));

const NAV = [
  { key: 'home', label: 'Home', short: 'Home', icon: LayoutDashboard },
  { key: 'assistant', label: 'Fix with AI', short: 'Fix it', icon: Sparkles },
  { key: 'help', label: 'Help center', short: 'Help', icon: BookOpenCheck },
  { key: 'tickets', label: 'My tickets', short: 'Tickets', icon: Ticket },
  { key: 'support', label: 'Support', short: 'Support', icon: Headset },
  { key: 'plans', label: 'Plans', short: 'Plans', icon: Crown },
];

function Notifications() {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const { data, reload } = useData(() => api.get<{ notifications: Row[] }>('/me/notifications'), [], ['notification', 'ticket_updated', 'handoff_updated', 'callback_updated']);
  const unread = data?.notifications.filter((n) => !n.is_read).length ?? 0;
  const last = useApp((s) => s.lastEvent);
  const toast = useApp((s) => s.toast);
  useEffect(() => {
    if (last?.event === 'notification' && last.payload.title) toast('info', String(last.payload.title), String(last.payload.body || ''));
  }, [last, toast]);
  useEffect(() => {
    const close = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, []);
  const markAll = async () => {
    await api.post('/me/notifications/read', {});
    void reload(true);
  };
  return (
    <div className="relative" ref={ref}>
      <button onClick={() => setOpen(!open)} className="relative rounded-xl border border-slate-900/10 bg-slate-900/[0.04] p-2 text-slate-700 hover:text-slate-900" aria-label={`Notifications, ${unread} unread`}>
        <Bell className="h-5 w-5" />
        {unread > 0 && <span className="absolute -right-1 -top-1 grid h-5 min-w-5 place-items-center rounded-full bg-pink-500 px-1 text-[10px] font-bold text-white">{unread}</span>}
      </button>
      <AnimatePresence>
        {open && (
          <motion.div initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} className="card absolute right-0 z-50 mt-2 w-[min(380px,90vw)] p-2">
            <div className="flex items-center justify-between px-2 py-1.5">
              <div className="text-sm font-semibold text-slate-900">Notifications</div>
              <button onClick={markAll} className="text-xs text-cyan-700 hover:underline">Mark all read</button>
            </div>
            <ul className="max-h-96 overflow-y-auto">
              {(data?.notifications || []).slice(0, 25).map((n) => (
                <li key={n.notification_id}>
                  <button onClick={() => { setOpen(false); const l = String(n.link || ''); if (l.startsWith('/tickets/')) navigate('tickets', l.split('/')[2]); else if (l.startsWith('/support')) navigate('support'); else if (l.startsWith('/plans')) navigate('plans'); }}
                    className={`flex w-full gap-3 rounded-xl px-2.5 py-2 text-left hover:bg-slate-900/5 ${n.is_read ? 'opacity-70' : ''}`}>
                    <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${n.is_read ? 'bg-slate-600' : 'bg-cyan-400'}`} />
                    <span className="min-w-0">
                      <span className="block text-sm font-medium text-slate-900">{n.title}</span>
                      <span className="block text-xs text-slate-600">{n.body}</span>
                      <span className="block text-[10px] text-slate-500">{timeAgo(n.created_at)}</span>
                    </span>
                  </button>
                </li>
              ))}
              {!data?.notifications.length && <li className="px-3 py-6 text-center text-sm text-slate-500">You're all caught up.</li>}
            </ul>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

export default function UserApp() {
  const { section } = useRoute();
  const user = useApp((s) => s.user)!;
  const logout = useApp((s) => s.logout);
  const active = NAV.some((n) => n.key === section) ? section : 'home';
  useEffect(() => {
    if (!section) navigate('home');
  }, [section]);
  const c = user.customer || {};
  return (
    <div className="relative min-h-screen pb-20 md:pb-6">
      <div className="aurora" />
      <div className="grid-fade" />
      <header className="sticky top-0 z-40 border-b border-slate-900/[0.06] bg-white/80 backdrop-blur-xl">
        <div className="mx-auto flex max-w-7xl items-center gap-3 px-4 py-3">
          <button onClick={() => navigate('home')} className="flex items-center gap-2.5">
            <img src="/voxnexus_logo.png" alt="" className="h-8 w-8 rounded-lg" />
            <span className="hidden whitespace-nowrap font-display text-lg font-bold text-slate-900 sm:inline">FixNexus <span className="text-gradient">AI</span></span>
          </button>
          <nav className="ml-2 hidden items-center gap-0.5 md:flex lg:ml-4" aria-label="Main">
            {NAV.map((n) => (
              <button key={n.key} onClick={() => navigate(n.key)} className={`relative flex items-center gap-2 whitespace-nowrap rounded-xl px-2.5 py-2 text-sm font-medium transition lg:px-3 ${active === n.key ? 'text-slate-900' : 'text-slate-600 hover:text-slate-900'}`} aria-current={active === n.key ? 'page' : undefined} title={n.label} aria-label={n.label}>
                {active === n.key && <motion.span layoutId="nav" className="absolute inset-0 rounded-xl border border-teal-500/25 bg-teal-50" />}
                <n.icon className="relative h-4 w-4" /><span className="relative hidden lg:inline">{n.label}</span>
              </button>
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-2">
            <HelplineBar compact />
            <Notifications />
            <div className="hidden items-center gap-2 rounded-xl border border-slate-900/10 bg-slate-900/[0.04] p-1 sm:flex xl:pr-3">
              <div className="grid h-7 w-7 place-items-center rounded-lg text-xs font-bold text-white" style={{ background: String(c.avatar_color || '#0891B2') }}>{user.displayName.split(' ').map((x) => x[0]).join('').slice(0, 2)}</div>
              <div className="hidden leading-tight xl:block">
                <div className="whitespace-nowrap text-xs font-semibold text-slate-900">{user.displayName}</div>
                <div className="text-[10px] text-slate-600">{String(c.city || '')} · {String(c.plan_tier || 'FREE').replace('_', ' ')}</div>
              </div>
            </div>
            <button onClick={logout} className="rounded-xl border border-slate-900/10 bg-slate-900/[0.04] p-2 text-slate-600 hover:text-slate-900" aria-label="Sign out" title="Sign out"><LogOut className="h-5 w-5" /></button>
          </div>
        </div>
      </header>

      <main className="relative z-10 mx-auto max-w-7xl px-4 py-5">
        <Suspense fallback={<div className="grid h-64 place-items-center text-slate-500"><Spinner className="h-6 w-6" /></div>}>
          <>
            <motion.div key={active} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.18 }}>
              <ErrorBoundary key={active} label={active}>
              {active === 'home' && <Home />}
              {active === 'assistant' && <Assistant />}
              {active === 'help' && <HelpCenter />}
              {active === 'tickets' && <Tickets />}
              {active === 'support' && <Support />}
              {active === 'plans' && <Plans />}
              </ErrorBoundary>
            </motion.div>
          </>
        </Suspense>
      </main>

      <nav className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-6 border-t border-slate-200 bg-white/95 pb-[env(safe-area-inset-bottom)] shadow-[0_-4px_16px_-8px_rgba(15,23,42,.15)] backdrop-blur-xl md:hidden" aria-label="Mobile">
        {NAV.map((n) => (
          <button key={n.key} onClick={() => navigate(n.key)} className={`flex flex-col items-center gap-0.5 py-2 text-[10px] font-medium ${active === n.key ? 'text-teal-700' : 'text-slate-500'}`}>
            <n.icon className="h-5 w-5" />{n.short}
          </button>
        ))}
      </nav>
    </div>
  );
}

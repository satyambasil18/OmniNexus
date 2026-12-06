import { AnimatePresence, motion } from 'framer-motion';
import { Bell, BookOpenCheck, Check, Crown, Headset, Languages, LayoutDashboard, LogOut, Mic, Sparkles, Ticket, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { api } from '../lib/api';
import { timeAgo } from '../lib/format';
import { useData } from '../lib/hooks';
import { navigate, useRoute } from '../lib/router';
import type { Row } from '../lib/types';
import { toast, toastError, useApp } from '../store/app';
import { ErrorBoundary, Spinner } from '../components/ui';
import { HelplineBar, LanguageSelect } from '../components/widgets';
import Home from './Home';
import Assistant from './Assistant';
import HelpCenter from './HelpCenter';
import Tickets from './Tickets';
import Support from './Support';
import Plans from './Plans';

const NAV = [
  { key: 'home', label: 'Home', short: 'Home', icon: LayoutDashboard },
  { key: 'assistant', label: 'Fix with AI', short: 'Fix AI', icon: Sparkles },
  { key: 'help', label: 'Help Center', short: 'Help', icon: BookOpenCheck },
  { key: 'tickets', label: 'My Tickets', short: 'Tickets', icon: Ticket },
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
    try {
      await api.post('/me/notifications/read', {});
      void reload(true);
    } catch (e) {
      toastError(e);
    }
  };
  return (
    <div className="relative" ref={ref}>
      <button onClick={() => setOpen(!open)} className="relative flex h-9 w-9 items-center justify-center rounded-[10px] border border-light-outline-variant bg-light-surface-bright text-light-on-surface-variant transition hover:border-light-outline hover:text-light-on-surface" aria-label={`Notifications, ${unread} unread`}>
        <Bell className="h-4 w-4" />
        {unread > 0 && <span className="absolute -right-1 -top-1 grid h-4 min-w-4 place-items-center rounded-full bg-light-error px-1 text-[10px] font-bold text-white">{unread}</span>}
      </button>
      <AnimatePresence>
        {open && (
          <motion.div initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} className="absolute right-0 z-50 mt-2 w-[min(380px,92vw)] rounded-[14px] border border-light-outline-variant bg-light-surface-bright p-2 shadow-xl">
            <div className="flex items-center justify-between border-b border-light-outline-variant/60 px-2.5 py-2">
              <div className="text-sm font-semibold text-light-on-surface">Notifications</div>
              <button onClick={markAll} className="text-xs font-medium text-light-primary hover:underline">Mark all read</button>
            </div>
            <ul className="max-h-96 overflow-y-auto pt-1">
              {(data?.notifications || []).slice(0, 25).map((n) => (
                <li key={n.notification_id}>
                  <button onClick={() => { setOpen(false); const l = String(n.link || ''); if (l.startsWith('/tickets/')) navigate('tickets', l.split('/')[2]); else if (l.startsWith('/support')) navigate('support'); else if (l.startsWith('/plans')) navigate('plans'); }}
                    className={`flex w-full gap-3 rounded-[10px] px-2.5 py-2 text-left transition hover:bg-light-surface-container-low ${n.is_read ? 'opacity-65' : ''}`}>
                    <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${n.is_read ? 'bg-light-outline' : 'bg-light-primary'}`} />
                    <span className="min-w-0">
                      <span className="block text-sm font-medium text-light-on-surface">{n.title}</span>
                      <span className="block text-xs text-light-on-surface-variant">{n.body}</span>
                      <span className="mt-0.5 block text-[11px] text-light-outline">{timeAgo(n.created_at)}</span>
                    </span>
                  </button>
                </li>
              ))}
              {!data?.notifications.length && <li className="px-3 py-6 text-center text-sm text-light-outline">You're all caught up.</li>}
            </ul>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

/** Popover for updating saved voice language and service address via PATCH /api/me/profile. */
function ProfilePrefsPopover({ customer }: { customer: Row }) {
  const user = useApp((s) => s.user);
  const meta = useApp((s) => s.meta);
  const setUser = useApp((s) => s.setUser);
  const [open, setOpen] = useState(false);
  const currentLang = String(customer.preferred_language || 'Auto');
  const [lang, setLang] = useState(currentLang);
  const [addr, setAddr] = useState(String(customer.address || ''));
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  const labelFor = (code: string) => meta?.languages.find((l) => l.code === code)?.label || (code === 'Auto' ? 'Auto · Hinglish' : code);

  useEffect(() => {
    setLang(currentLang);
    setAddr(String(customer.address || ''));
  }, [currentLang, customer.address]);

  useEffect(() => {
    const onDown = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey); };
  }, []);

  const save = async () => {
    setBusy(true);
    try {
      const out = await api.patch<{ ok: boolean; customer: Row }>('/me/profile', {
        preferred_language: lang,
        address: addr.trim() || undefined,
      });
      if (user) setUser({ ...user, customer: out.customer });
      toast('success', 'Preferences updated', `Voice language set to ${labelFor(lang)}`);
      setOpen(false);
    } catch (e) {
      toastError(e, 'Could not update profile');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="hidden items-center gap-1.5 whitespace-nowrap rounded-full border border-light-outline-variant bg-light-surface-container-low px-2.5 py-1 text-xs font-medium text-light-on-surface-variant transition hover:border-light-primary/40 hover:text-light-on-surface sm:inline-flex"
        title="Voice language & service address"
        aria-expanded={open}
      >
        <Languages className="h-3.5 w-3.5 text-light-primary" />
        <span>{labelFor(currentLang)}</span>
      </button>
      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            className="absolute right-0 z-50 mt-2 w-[min(320px,90vw)] rounded-[14px] border border-light-outline-variant bg-light-surface-bright p-4 shadow-xl"
          >
            <div className="mb-3 flex items-center justify-between">
              <div className="text-sm font-semibold text-light-on-surface">Profile preferences</div>
              <button type="button" onClick={() => setOpen(false)} className="rounded-md p-1 text-light-outline hover:bg-light-surface-container-low hover:text-light-on-surface" aria-label="Close"><X className="h-4 w-4" /></button>
            </div>
            <div className="space-y-3">
              <div>
                <div className="label">Voice assistant language</div>
                <LanguageSelect value={lang} onChange={setLang} />
              </div>
              <div>
                <label className="label" htmlFor="pref-addr">Default service address</label>
                <input id="pref-addr" className="input" value={addr} onChange={(e) => setAddr(e.target.value)} placeholder="House / flat, street, landmark" />
              </div>
              <div className="flex items-center justify-between pt-1">
                <button type="button" onClick={() => { setOpen(false); navigate('plans'); }} className="text-xs font-semibold text-light-primary hover:underline">Manage plan</button>
                <button type="button" onClick={save} disabled={busy} className="btn-primary !min-h-[36px] !px-3.5 !py-1.5 text-xs">
                  {busy ? <Spinner className="h-3.5 w-3.5" /> : <Check className="h-3.5 w-3.5" />}Save
                </button>
              </div>
            </div>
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
  const c = (user.customer || {}) as Row;
  const initials = user.displayName.split(' ').map((x) => x[0]).join('').slice(0, 2);
  return (
    <div className="relative min-h-[100dvh] bg-light-surface pb-24 text-light-on-surface md:pb-8">
      <div className="aurora" />
      <header className="sticky top-0 z-40 border-b border-light-outline-variant bg-light-surface-bright/95 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-7xl items-center gap-3 px-4 sm:px-6">
          <button onClick={() => navigate('home')} className="flex shrink-0 items-center gap-2.5 text-left">
            <img src="/voxnexus_logo.png" alt="VoxNexus logo" className="h-8 w-8 rounded-[8px] object-cover ring-1 ring-light-outline-variant" />
            <div className="hidden leading-tight sm:block">
              <div className="font-display text-base font-bold tracking-tight text-light-on-surface">FixNexus <span className="text-gradient">AI</span></div>
              <div className="text-[10px] font-medium text-light-outline">Voice &amp; Vision Repair</div>
            </div>
          </button>

          <nav className="ml-2 hidden items-center gap-1 md:flex lg:ml-4" aria-label="Main">
            {NAV.map((n) => {
              const isActive = active === n.key;
              return (
                <button
                  key={n.key}
                  onClick={() => navigate(n.key)}
                  className={`relative flex items-center gap-1.5 whitespace-nowrap rounded-[10px] px-2.5 py-1.5 text-sm font-medium transition lg:px-3 ${
                    isActive
                      ? 'border border-light-primary/20 bg-teal-soft font-semibold text-light-primary'
                      : 'text-light-on-surface-variant hover:bg-light-surface-container-low hover:text-light-on-surface'
                  }`}
                  aria-current={isActive ? 'page' : undefined}
                  title={n.label}
                  aria-label={n.label}
                >
                  <n.icon className="h-4 w-4" />
                  <span className="hidden lg:inline">{n.label}</span>
                </button>
              );
            })}
          </nav>

          <div className="ml-auto flex items-center gap-2">
            <ProfilePrefsPopover customer={c} />
            <HelplineBar compact />
            <button
              onClick={() => navigate('plans')}
              className="relative flex h-9 w-9 items-center justify-center rounded-[10px] border border-light-outline-variant bg-light-surface-bright text-light-on-surface-variant transition hover:text-light-primary md:hidden"
              aria-label="Protection plans"
              title="Protection plans"
            >
              <Crown className="h-4 w-4" />
            </button>
            <Notifications />
            <div className="hidden items-center gap-2 rounded-[10px] border border-light-outline-variant bg-light-surface-container-low p-1 sm:flex xl:pr-3">
              <div className="grid h-7 w-7 place-items-center rounded-[7px] text-xs font-bold text-white" style={{ background: String(c.avatar_color || '#0B57D0') }}>{initials}</div>
              <div className="hidden leading-tight xl:block">
                <div className="whitespace-nowrap text-xs font-semibold text-light-on-surface">{user.displayName}</div>
                <div className="text-[10px] text-light-outline">{String(c.city || '')} · {String(c.plan_tier || 'FREE').replace(/_/g, ' ')}</div>
              </div>
            </div>
            <button onClick={logout} className="flex h-9 w-9 items-center justify-center rounded-[10px] border border-light-outline-variant bg-light-surface-bright text-light-on-surface-variant transition hover:border-light-error/40 hover:text-light-error" aria-label="Sign out" title="Sign out">
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </div>
      </header>

      <main className="relative z-10 mx-auto w-full max-w-7xl px-3 py-4 sm:px-6 sm:py-6">
        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={active}
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
          >
            <ErrorBoundary key={active} label={active}>
              {active === 'home' && <Home />}
              {active === 'assistant' && <Assistant />}
              {active === 'help' && <HelpCenter />}
              {active === 'tickets' && <Tickets />}
              {active === 'support' && <Support />}
              {active === 'plans' && <Plans />}
            </ErrorBoundary>
          </motion.div>
        </AnimatePresence>
      </main>

      <nav className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-5 items-end border-t border-light-outline-variant bg-light-surface-bright/95 pb-[env(safe-area-inset-bottom)] shadow-[0_-6px_20px_-8px_rgba(15,23,42,.15)] backdrop-blur-xl md:hidden" aria-label="Mobile">
        <button onClick={() => navigate('home')} className={`flex flex-col items-center gap-0.5 py-2 text-[11px] font-medium ${active === 'home' ? 'text-light-primary font-semibold' : 'text-light-outline'}`}>
          <LayoutDashboard className="h-5 w-5" /><span>Home</span>
        </button>
        <button onClick={() => navigate('tickets')} className={`flex flex-col items-center gap-0.5 py-2 text-[11px] font-medium ${active === 'tickets' ? 'text-light-primary font-semibold' : 'text-light-outline'}`}>
          <Ticket className="h-5 w-5" /><span>Tickets</span>
        </button>
        <div className="flex flex-col items-center pb-1.5">
          <button
            onClick={() => navigate('assistant', '', { mode: 'voice' })}
            className="google-ring -mt-5 grid h-12 w-12 place-items-center rounded-full bg-stage-navy text-white shadow-lg ring-4 ring-light-surface-bright transition active:scale-95"
            aria-label="Fix with AI voice assistant"
          >
            <Mic className="h-5 w-5" />
          </button>
          <span className={`mt-0.5 text-[10px] font-semibold ${active === 'assistant' ? 'text-light-primary' : 'text-light-on-surface-variant'}`}>Fix AI</span>
        </div>
        <button onClick={() => navigate('help')} className={`flex flex-col items-center gap-0.5 py-2 text-[11px] font-medium ${active === 'help' ? 'text-light-primary font-semibold' : 'text-light-outline'}`}>
          <BookOpenCheck className="h-5 w-5" /><span>Help</span>
        </button>
        <button onClick={() => navigate('support')} className={`flex flex-col items-center gap-0.5 py-2 text-[11px] font-medium ${active === 'support' ? 'text-light-primary font-semibold' : 'text-light-outline'}`}>
          <Headset className="h-5 w-5" /><span>Support</span>
        </button>
      </nav>
    </div>
  );
}

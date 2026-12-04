import { motion } from 'framer-motion';
import { ArrowRight, BadgeCheck, Camera, ChevronDown, Headset, KeyRound, Languages, LogIn, Mic, ShieldCheck, Sparkles, UserRound, Wrench } from 'lucide-react';
import { lazy, Suspense, useState } from 'react';
import { api, setToken } from '../lib/api';
import type { AuthUser } from '../lib/types';
import { toastError, useApp } from '../store/app';
import { ErrorBoundary, Field, Segmented, Spinner } from '../components/ui';
import FlowStrip from '../components/FlowStrip';
import { HelplineBar, LanguageSelect } from '../components/widgets';
import PersonaPicker from '../components/PersonaPicker';

const Flow3D = lazy(() => import('../components/Flow3D'));


export default function Login() {
  const meta = useApp((s) => s.meta);
  const setUser = useApp((s) => s.setUser);
  const [tab, setTab] = useState<'USER' | 'STAFF' | 'SIGNUP'>('USER');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [persona, setPersona] = useState('satyam');
  const [showForm, setShowForm] = useState(false);
  const [signup, setSignup] = useState({ name: '', username: '', password: '', city: 'Gurugram', language: 'Auto', phone: '' });

  const doLogin = async (u: string, p: string, portal: 'USER' | 'STAFF') => {
    setBusy(u || 'form');
    setError(null);
    try {
      const out = await api.post<{ token: string; user: AuthUser }>('/auth/login', { username: u, password: p, portal });
      setToken(out.token);
      setUser(out.user);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  const doSignup = async () => {
    setBusy('signup');
    try {
      const out = await api.post<{ token: string; user: AuthUser }>('/auth/signup', signup);
      setToken(out.token);
      setUser(out.user);
    } catch (e) {
      toastError(e, 'Could not create account');
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="relative min-h-screen">
      <div className="aurora" />
      <div className="grid-fade" />
      <div className="relative z-10 mx-auto grid max-w-7xl gap-8 px-4 py-6 lg:grid-cols-[1.1fr_1fr] lg:py-10">
        {/* Story side */}
        <section className="flex flex-col">
          <div className="flex items-center gap-3">
            <img src="/voxnexus_logo.png" alt="" className="h-10 w-10 rounded-xl" />
            <div>
              <div className="font-display text-xl font-bold text-slate-900">FixNexus <span className="text-gradient">AI</span></div>
              <div className="text-xs text-slate-600">by VoxNexus · Built with Gemini</div>
            </div>
          </div>
          <motion.h1 initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="mt-8 font-display text-4xl font-bold leading-tight text-slate-900 md:text-5xl">
            Show it. Say it.<br /><span className="text-gradient">Sorted.</span>
          </motion.h1>
          <p className="mt-4 max-w-xl text-base text-slate-700">
            Point your phone at the broken device and describe the problem in Hinglish, Tamil, Marathi or 28 other languages. Gemini Live understands, checks the brand manual and your warranty, and books the right technician at the right price.
          </p>
          <div className="mt-5 flex flex-wrap gap-2">
            {[
              [<Camera key="c" className="h-3.5 w-3.5" />, 'Live camera + sticker read'],
              [<Mic key="m" className="h-3.5 w-3.5" />, 'Voice, auto language switch'],
              [<ShieldCheck key="s" className="h-3.5 w-3.5" />, 'Warranty-aware pricing'],
              [<Wrench key="w" className="h-3.5 w-3.5" />, '120+ brands, 45 device types'],
              [<Headset key="h" className="h-3.5 w-3.5" />, 'Human agent in one tap'],
            ].map(([i, t]) => <span key={String(t)} className="chip border-slate-900/10 bg-slate-900/5 text-slate-800">{i}{t}</span>)}
          </div>
          <div className="card mt-6 overflow-hidden">
            <img src="/hero-home.svg" alt="FixNexus at home: voice chat on a phone, appliances and a confirmed technician booking" className="block w-full bg-teal-50/40" width={640} height={380} />
            <div className="border-t border-slate-100">
              <ErrorBoundary label="3D flow" fallback={<FlowStrip active={2} />}>
                <Suspense fallback={<FlowStrip active={2} />}>
                  <Flow3D active={2} height={170} />
                </Suspense>
              </ErrorBoundary>
            </div>
          </div>
        </section>

        {/* Auth side */}
        <div className="space-y-4 self-start lg:sticky lg:top-6">
        <section className="card p-5 sm:p-6">
          <Segmented value={tab} onChange={(v) => { setTab(v); setError(null); }} options={[
            { value: 'USER', label: <><UserRound className="h-4 w-4" /> Customer</> },
            { value: 'STAFF', label: <><Headset className="h-4 w-4" /> Support console</> },
            { value: 'SIGNUP', label: <><Sparkles className="h-4 w-4" /> New account</> },
          ]} />

          {tab === 'USER' && meta?.demoMode && meta.personas.length > 0 && (
            <div className="mt-5 space-y-3">
              <div className="flex items-center justify-between">
                <span className="label !mb-0">Demo customer</span>
                <span className="text-[11px] text-slate-500">{meta.personas.length} personas · {meta.cities.length} cities</span>
              </div>
              <PersonaPicker personas={meta.personas} value={persona} onChange={setPersona} />
              <button type="button" className="btn-primary w-full" disabled={Boolean(busy)} onClick={() => { const p = meta.personas.find((x) => x.username === persona); if (p) void doLogin(p.username, p.password, 'USER'); }}>
                {busy === persona ? <Spinner /> : <LogIn className="h-4 w-4" />} Sign in as {meta.personas.find((x) => x.username === persona)?.name.split(' ')[0] ?? 'persona'}
              </button>
              {error && !showForm && <p className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700" role="alert">{error}</p>}
              <button type="button" onClick={() => setShowForm(!showForm)} className="flex w-full items-center justify-center gap-1.5 pt-1 text-xs font-medium text-slate-500 hover:text-teal-700" aria-expanded={showForm}>
                or sign in with a username <ChevronDown className={`h-3.5 w-3.5 transition ${showForm ? 'rotate-180' : ''}`} />
              </button>
            </div>
          )}
          {tab !== 'SIGNUP' ? (
            (tab === 'STAFF' || showForm || !meta?.demoMode) && (
            <form className="mt-4 space-y-3" onSubmit={(e) => { e.preventDefault(); void doLogin(username, password, tab); }}>
              <Field label="Username"><input className="input" autoComplete="username" value={username} onChange={(e) => setUsername(e.target.value)} placeholder={tab === 'STAFF' ? 'admin' : 'satyam'} /></Field>
              <Field label="Password"><input className="input" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="••••••" /></Field>
              {error && <p className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700" role="alert">{error}</p>}
              <button className={tab === 'STAFF' ? 'btn-primary w-full' : 'btn-ghost w-full'} disabled={!username || !password || Boolean(busy)}>{busy === 'form' ? <Spinner /> : <KeyRound className="h-4 w-4" />} Sign in</button>
              {tab === 'USER' && <p className="text-center text-[11px] text-slate-500">Try <span className="kbd">satyam</span> / <span className="kbd">satyam123</span></p>}
            </form>
            )
          ) : (
            <form className="mt-5 grid gap-3 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); void doSignup(); }}>
              <Field label="Full name"><input className="input" value={signup.name} onChange={(e) => setSignup({ ...signup, name: e.target.value })} /></Field>
              <Field label="Mobile (optional)"><input className="input" inputMode="tel" value={signup.phone} onChange={(e) => setSignup({ ...signup, phone: e.target.value })} /></Field>
              <Field label="Username"><input className="input" value={signup.username} onChange={(e) => setSignup({ ...signup, username: e.target.value })} /></Field>
              <Field label="Password" hint="At least 6 characters"><input className="input" type="password" value={signup.password} onChange={(e) => setSignup({ ...signup, password: e.target.value })} /></Field>
              <Field label="City">
                <select className="input" value={signup.city} onChange={(e) => setSignup({ ...signup, city: e.target.value })}>
                  {meta?.cities.map((c) => <option key={c.city}>{c.city}</option>)}
                </select>
              </Field>
              <Field label="Preferred language"><LanguageSelect value={signup.language} onChange={(v) => setSignup({ ...signup, language: v })} /></Field>
              <button className="btn-primary sm:col-span-2" disabled={Boolean(busy) || signup.name.length < 2 || signup.username.length < 3 || signup.password.length < 6}>{busy === 'signup' ? <Spinner /> : <Sparkles className="h-4 w-4" />} Create account</button>
            </form>
          )}

          {meta?.demoMode && tab === 'STAFF' && (
            <div className="mt-6 space-y-2">
              <div className="text-xs font-semibold uppercase tracking-wider text-slate-600">Demo staff</div>
              {meta.staff.map((s) => (
                <button key={s.username} onClick={() => doLogin(s.username, s.password, 'STAFF')} disabled={Boolean(busy)} className="card-sub card-hover flex w-full items-center gap-3 p-3 text-left">
                  <div className="grid h-9 w-9 place-items-center rounded-xl bg-gradient-to-br from-indigo-500 to-teal-500 text-white">{busy === s.username ? <Spinner /> : s.role === 'ADMIN' ? <BadgeCheck className="h-4 w-4" /> : <Headset className="h-4 w-4" />}</div>
                  <div className="flex-1">
                    <div className="text-sm font-semibold text-slate-900">{s.displayName}</div>
                    <div className="text-[11px] text-slate-600">{s.role} · <span className="font-mono">{s.username}</span> / <span className="font-mono">{s.password}</span></div>
                  </div>
                  <ArrowRight className="h-4 w-4 text-slate-500" />
                </button>
              ))}
              <p className="text-[11px] text-slate-500">Status changes, reassignments and purchase orders ask for this password again before they run.</p>
            </div>
          )}
        </section>
        <div className="grid grid-cols-3 gap-3">
          {[
            [<Languages key="l" className="h-4 w-4" />, `${meta?.languages.filter((l) => l.region !== 'AUTO').length ?? 31}`, 'languages, auto-switch', 'text-teal-700 bg-teal-50'],
            [<Wrench key="w" className="h-4 w-4" />, '126', 'brands · 1,000+ models', 'text-indigo-700 bg-indigo-50'],
            [<ShieldCheck key="s" className="h-4 w-4" />, '20%', 'cheaper than brand visits', 'text-orange-700 bg-orange-50'],
          ].map(([icon, big, small, tone]) => (
            <div key={String(small)} className="card p-3.5">
              <span className={`grid h-8 w-8 place-items-center rounded-lg ${tone}`}>{icon}</span>
              <div className="mt-2 font-display text-xl font-bold text-slate-900">{big}</div>
              <div className="text-[11px] leading-tight text-slate-500">{small}</div>
            </div>
          ))}
        </div>
        <HelplineBar />
        </div>
      </div>
    </div>
  );
}

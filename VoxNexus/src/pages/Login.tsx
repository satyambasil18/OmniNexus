import { AnimatePresence, motion } from 'framer-motion';
import {
  AlertCircle, ArrowRight, BadgeCheck, BookOpenCheck, Eye, EyeOff, Headset, Languages,
  Phone, Shield, ShieldCheck, Sparkles, Wind, Wrench,
} from 'lucide-react';
import { lazy, Suspense, useState } from 'react';
import { api, setToken } from '../lib/api';
import { useInterval } from '../lib/hooks';
import type { AuthUser } from '../lib/types';
import { toastError, useApp } from '../store/app';
import { ErrorBoundary, Field, Spinner } from '../components/ui';
import FlowStrip, { FLOW_STEPS } from '../components/FlowStrip';
import { LanguageSelect } from '../components/widgets';
import PersonaPicker from '../components/PersonaPicker';

const Flow3D = lazy(() => import('../components/Flow3D'));

export default function Login() {
  const meta = useApp((s) => s.meta);
  const setUser = useApp((s) => s.setUser);
  const [tab, setTab] = useState<'USER' | 'STAFF' | 'SIGNUP'>('USER');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [persona, setPersona] = useState('satyam');
  const [uiLang, setUiLang] = useState('Auto');
  const [selectedStaff, setSelectedStaff] = useState('admin');
  const [signup, setSignup] = useState({ name: '', username: '', password: '', city: 'Gurugram', language: 'Auto', phone: '' });
  const [flowStep, setFlowStep] = useState(3);
  const [flowPaused, setFlowPaused] = useState(false);

  const reduceMotion = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  useInterval(() => setFlowStep((s) => (s + 1) % FLOW_STEPS.length), flowPaused || reduceMotion ? null : 3200);
  const curStep = FLOW_STEPS[flowStep];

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
    setError(null);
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

  const selectedPersona = meta?.personas.find((x) => x.username === persona);
  const staffList = meta?.staff || [];
  const activeStaff = staffList.find((x) => x.username === selectedStaff) || staffList[0];

  return (
    <div className="relative flex min-h-[100dvh] flex-col bg-light-surface bg-dot-grid text-light-on-surface">
      <div className="aurora" aria-hidden="true" />

      {/* Top Brand Strip (Stitch) */}
      <header className="relative z-10 w-full border-b border-light-outline-variant bg-light-surface-container-lowest/95 backdrop-blur">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-5 py-3.5">
          <div className="flex items-center gap-3">
            <img src="/voxnexus_logo.png" alt="VoxNexus logo" className="h-9 w-9 rounded-full border border-light-outline-variant object-cover shadow-sm" />
            <div className="flex items-baseline gap-2">
              <span className="font-headline text-lg font-bold tracking-tight text-light-on-surface">FixNexus AI</span>
              <span className="text-xs font-medium text-light-on-surface-variant">by VoxNexus</span>
            </div>
          </div>
          <div className="flex items-center gap-2.5">
            <a
              href={`tel:${(meta?.helpline.helpline || '1800-000-3496').replace(/[^0-9+]/g, '')}`}
              className="inline-flex items-center gap-1.5 rounded-full border border-light-outline-variant bg-light-surface-container-low px-3 py-1 text-light-on-surface-variant hover:border-light-primary hover:text-light-primary"
            >
              <Phone className="h-3.5 w-3.5 text-light-primary" aria-hidden="true" />
              <span className="font-mono text-xs tabular-nums">{meta?.helpline.helpline || '1800-000-3496'}</span>
            </a>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-teal-soft px-3 py-1 text-xs font-semibold text-light-primary">
              <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Demo data is synthetic</span>
            </span>
          </div>
        </div>
      </header>

      {/* Main Two-Column Layout (Stitch 7 / 5 split) */}
      <main className="relative z-10 mx-auto grid w-full max-w-7xl flex-1 grid-cols-1 items-start gap-8 px-5 py-6 lg:grid-cols-12 lg:py-8">
        {/* Left Story Area (7 cols) */}
        <section className="flex flex-col gap-5 lg:col-span-7">
          <div className="flex flex-col gap-3">
            <motion.h1 initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="font-headline text-[30px] font-bold leading-tight tracking-tight text-light-on-surface sm:text-[40px]">
              Show it. Say it. <span className="text-gradient">Sorted.</span>
            </motion.h1>
            <p className="max-w-prose text-base text-light-on-surface-variant">
              Point your phone at a broken appliance, speak in Hinglish, Tamil, or 28 more languages, and get brand-manual answers, warranty-aware pricing, and a confirmed technician visit.
            </p>
            <div className="flex flex-wrap items-center gap-2 pt-1">
              {[
                [<Languages key="l" className="h-3.5 w-3.5 text-light-primary" aria-hidden="true" />, `${meta?.languages.filter((l) => l.region !== 'AUTO').length ?? 30} languages`],
                [<BookOpenCheck key="b" className="h-3.5 w-3.5 text-light-secondary" aria-hidden="true" />, 'Brand manual citations'],
                [<ShieldCheck key="s" className="h-3.5 w-3.5 text-light-success" aria-hidden="true" />, 'Warranty-aware pricing'],
                [<Headset key="h" className="h-3.5 w-3.5 text-light-coral-accent" aria-hidden="true" />, 'Human help anytime'],
              ].map(([icon, text]) => (
                <span key={String(text)} className="inline-flex items-center gap-1.5 rounded-full border border-light-outline-variant bg-light-surface-container-lowest px-3 py-1.5 text-xs font-semibold text-light-on-surface">
                  {icon}
                  <span>{text}</span>
                </span>
              ))}
            </div>
          </div>

          {/* Stitch Home-Repair Hero Illustration + Floating Appliance Chip */}
          <div className="overflow-hidden rounded-[18px] border border-light-outline-variant bg-light-surface-container-lowest shadow-sm">
            <div className="grid grid-cols-1 items-center sm:grid-cols-12">
              <div className="relative sm:col-span-7">
                <img
                  src="/stitch-login-hero.png"
                  alt="Smartphone scanning a split air conditioner with Gemini Live assistant and confirmed technician visit"
                  className="h-48 w-full object-cover sm:h-56"
                />
                <div className="absolute bottom-3 left-3 hidden items-center gap-2 rounded-full border border-stage-teal-glow/40 bg-stage-navy/90 px-3 py-1.5 text-stage-on-navy shadow-md sm:flex">
                  <Wind className="h-3.5 w-3.5 text-stage-teal-glow" aria-hidden="true" />
                  <span className="font-mono text-xs">DAIKIN · E1</span>
                </div>
              </div>
              <div className="flex flex-col gap-2.5 p-5 sm:col-span-5">
                <div className="inline-flex items-center gap-2 text-xs font-semibold text-light-primary">
                  <BadgeCheck className="h-4 w-4" aria-hidden="true" />
                  <span>Verified by FixNexus</span>
                </div>
                <p className="text-base font-semibold leading-snug text-light-on-surface">
                  Camera sticker read → Manual grounded → Free warranty visit
                </p>
                <p className="text-xs leading-relaxed text-light-on-surface-variant">
                  Every repair step cites the exact brand manual clause, and no booking is created until you confirm.
                </p>
              </div>
            </div>
          </div>

          {/* Signature Midnight-Slate Interactive AI Journey Stage */}
          <section
            aria-label="Interactive AI Repair Journey"
            onMouseEnter={() => setFlowPaused(true)}
            onMouseLeave={() => setFlowPaused(false)}
            className="stage-grid relative overflow-hidden rounded-[18px] border border-stage-navy-border bg-stage-navy p-4 text-stage-on-navy shadow-md sm:p-5"
          >
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="h-2 w-2 rounded-full bg-stage-teal-glow" />
                <span className="text-xs font-semibold uppercase tracking-wider text-stage-teal-glow">AI Repair Journey</span>
              </div>
              <span className="text-xs text-stage-on-navy-muted">Click any stage to inspect</span>
            </div>

            <ErrorBoundary label="Repair flow" fallback={<FlowStrip theme="navy" active={flowStep} onSelectStep={(i) => { setFlowStep(i); setFlowPaused(true); }} />}>
              <Suspense fallback={<FlowStrip theme="navy" active={flowStep} onSelectStep={(i) => { setFlowStep(i); setFlowPaused(true); }} />}>
                <Flow3D theme="navy" active={flowStep} height={175} onSelectStep={(i) => { setFlowStep(i); setFlowPaused(true); }} />
              </Suspense>
            </ErrorBoundary>

            <div className="mt-2 flex flex-col gap-3 border-t border-stage-navy-border pt-3.5 sm:flex-row sm:items-center sm:justify-between">
              <AnimatePresence mode="wait">
                <motion.div
                  key={curStep.key}
                  initial={{ opacity: 0, y: 4 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -4 }}
                  transition={{ duration: 0.15 }}
                  className="flex min-w-0 flex-1 flex-col gap-2 sm:flex-row sm:items-center"
                >
                  <span className="self-start whitespace-nowrap rounded-full border border-stage-indigo-glow bg-stage-navy-surface px-2.5 py-1 text-xs font-semibold text-stage-indigo-glow sm:self-auto">
                    Stage {flowStep + 1} · {curStep.label}
                  </span>
                  <p className="text-sm text-stage-on-navy">{curStep.detail}</p>
                </motion.div>
              </AnimatePresence>
              <div className="flex shrink-0 items-center gap-1" role="group" aria-label="Journey stage selector">
                {FLOW_STEPS.map((st, idx) => (
                  <button
                    key={st.key}
                    type="button"
                    onClick={() => { setFlowStep(idx); setFlowPaused(true); }}
                    aria-label={`Inspect stage ${idx + 1}: ${st.label}`}
                    aria-pressed={idx === flowStep}
                    className={`h-2 rounded-full transition-all ${idx === flowStep ? 'w-5 bg-stage-teal-glow' : 'w-2 bg-stage-navy-border hover:bg-stage-on-navy-muted'}`}
                  />
                ))}
              </div>
            </div>
          </section>

          {/* Summary KPI strip + attribution */}
          <div className="grid grid-cols-3 gap-3">
            {[
              [<Languages key="l" className="h-4 w-4 text-light-primary" />, `${meta?.languages.filter((l) => l.region !== 'AUTO').length ?? 31}`, 'languages, auto-switch', 'bg-teal-soft'],
              [<Wrench key="w" className="h-4 w-4 text-light-secondary" />, '126', 'brands · 1,000+ models', 'bg-indigo-soft'],
              [<ShieldCheck key="s" className="h-4 w-4 text-light-tertiary" />, '20%', 'cheaper than brand visits', 'bg-amber-soft'],
            ].map(([icon, big, small, tone]) => (
              <div key={String(small)} className="card p-3.5">
                <span className={`grid h-8 w-8 place-items-center rounded-lg ${tone}`}>{icon}</span>
                <div className="mt-2 font-headline text-xl font-bold tabular-nums text-light-on-surface">{big}</div>
                <div className="text-[11px] leading-tight text-light-on-surface-variant">{small}</div>
              </div>
            ))}
          </div>

          <div className="flex items-center justify-between px-1 text-xs text-light-on-surface-variant">
            <span className="inline-flex items-center gap-1.5"><Sparkles className="h-3.5 w-3.5 text-light-secondary" aria-hidden="true" /> Built with Google Gemini</span>
            <span>Synthetic demo · Demo data</span>
          </div>
        </section>

        {/* Right Auth Card (5 cols) */}
        <section className="flex flex-col gap-5 rounded-[18px] border border-light-outline-variant bg-light-surface-container-lowest p-5 shadow-sm sm:p-6 lg:sticky lg:top-6 lg:col-span-5 lg:max-h-[calc(100dvh-3rem)] lg:overflow-y-auto">
          <div role="tablist" aria-label="Sign in mode" className="grid grid-cols-3 gap-1 rounded-[10px] border border-light-outline-variant bg-light-surface-container p-1">
            {[
              ['USER', 'Customer'] as const,
              ['STAFF', 'Support console'] as const,
              ['SIGNUP', 'New account'] as const,
            ].map(([k, label]) => (
              <button
                key={k}
                type="button"
                role="tab"
                aria-selected={tab === k}
                onClick={() => { setTab(k); setError(null); }}
                className={`rounded-[6px] px-2.5 py-2 text-xs font-semibold transition ${
                  tab === k ? 'bg-light-surface-container-lowest text-light-on-surface shadow-sm' : 'text-light-on-surface-variant hover:text-light-on-surface'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {tab === 'USER' && (
            <div role="tabpanel" className="flex flex-col gap-4">
              {meta?.demoMode && meta.personas.length > 0 && (
                <>
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <h2 className="text-lg font-semibold text-light-on-surface">Customer demo</h2>
                      <p className="text-xs text-light-on-surface-variant">One tap to explore the live repair flow.</p>
                    </div>
                    <select
                      aria-label="Interface language"
                      value={uiLang}
                      onChange={(e) => setUiLang(e.target.value)}
                      className="rounded-[10px] border border-light-outline-variant bg-light-surface-container-lowest px-2.5 py-1.5 text-xs font-medium text-light-on-surface"
                    >
                      <option value="Auto">Auto</option>
                      <option value="Hinglish">Hinglish</option>
                      <option value="English">English</option>
                      <option value="Tamil">Tamil</option>
                      <option value="Marathi">Marathi</option>
                    </select>
                  </div>

                  <PersonaPicker personas={meta.personas} value={persona} onChange={setPersona} />

                  <button
                    type="button"
                    className="btn-primary w-full"
                    disabled={Boolean(busy)}
                    onClick={() => { if (selectedPersona) void doLogin(selectedPersona.username, selectedPersona.password, 'USER'); }}
                  >
                    {busy === persona ? <Spinner /> : null}
                    <span>Sign in as {selectedPersona?.name ?? 'customer'}</span>
                    <ArrowRight className="h-4 w-4" aria-hidden="true" />
                  </button>
                </>
              )}

              <form
                className="flex flex-col gap-3 border-t border-light-outline-variant pt-4"
                onSubmit={(e) => { e.preventDefault(); void doLogin(username, password, 'USER'); }}
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-light-on-surface-variant">Or sign in with password</span>
                  <span className="text-[11px] text-light-on-surface-variant">Try <span className="kbd">satyam</span> / <span className="kbd">satyam123</span></span>
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <Field label="Username">
                    <input className="input" autoComplete="username" value={username} onChange={(e) => setUsername(e.target.value)} placeholder="satyam" />
                  </Field>
                  <Field label="Password">
                    <div className="relative">
                      <input
                        className="input pr-10"
                        type={showPw ? 'text' : 'password'}
                        autoComplete="current-password"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="••••••"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPw(!showPw)}
                        aria-label={showPw ? 'Hide password' : 'Show password'}
                        className="absolute inset-y-0 right-2.5 flex items-center text-light-on-surface-variant hover:text-light-on-surface"
                      >
                        {showPw ? <EyeOff className="h-4 w-4" aria-hidden="true" /> : <Eye className="h-4 w-4" aria-hidden="true" />}
                      </button>
                    </div>
                  </Field>
                </div>
                {error && (
                  <p className="flex items-center gap-1.5 rounded-lg border border-light-error/30 bg-light-error-container px-3 py-2 text-xs font-medium text-light-on-error-container" role="alert">
                    <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>{error}</span>
                  </p>
                )}
                <button type="submit" className="btn-ghost w-full border-light-primary text-light-primary hover:bg-teal-soft/40" disabled={!username || !password || Boolean(busy)}>
                  {busy === 'form' ? <Spinner /> : null} Sign in
                </button>
              </form>
            </div>
          )}

          {tab === 'STAFF' && (
            <div role="tabpanel" className="flex flex-col gap-4">
              <div>
                <h2 className="text-lg font-semibold text-light-on-surface">{meta?.demoMode ? 'Support console demo staff' : 'Support console sign in'}</h2>
                <p className="text-xs text-light-on-surface-variant">{meta?.demoMode ? 'Access live queues, dispatch operations, invoice reviews, and the Gemini copilot.' : 'Sign in with your staff username and password.'}</p>
              </div>
              {meta?.demoMode && staffList.length > 0 && (
                <>
                  <div className="space-y-2">
                    {staffList.map((s) => {
                      const sel = activeStaff?.username === s.username;
                      return (
                        <button
                          key={s.username}
                          type="button"
                          onClick={() => setSelectedStaff(s.username)}
                          className={`flex w-full items-center justify-between gap-3 rounded-[14px] border p-3.5 text-left transition ${
                            sel ? 'border-light-secondary bg-indigo-soft/60 ring-1 ring-light-secondary' : 'border-light-outline-variant bg-light-surface-container-lowest hover:bg-light-surface-container-low'
                          }`}
                        >
                          <div className="flex items-center gap-3">
                            <div className="grid h-9 w-9 shrink-0 place-items-center rounded-full border border-light-secondary/30 bg-light-surface-container-lowest text-light-secondary">
                              {s.role === 'ADMIN' ? <BadgeCheck className="h-4 w-4" /> : <Headset className="h-4 w-4" />}
                            </div>
                            <div>
                              <div className="text-sm font-semibold text-light-on-surface">{s.displayName}</div>
                              <div className="text-xs text-light-on-surface-variant">{s.role} · <span className="font-mono">{s.username}</span> / <span className="font-mono">{s.password}</span></div>
                            </div>
                          </div>
                          {sel && <span className="rounded-full bg-light-secondary px-2.5 py-1 text-[11px] font-semibold text-light-on-secondary">Selected</span>}
                        </button>
                      );
                    })}
                  </div>
                  {activeStaff && (
                    <button
                      type="button"
                      className="btn-secondary w-full"
                      disabled={Boolean(busy)}
                      onClick={() => void doLogin(activeStaff.username, activeStaff.password, 'STAFF')}
                    >
                      {busy === activeStaff.username ? <Spinner /> : <Shield className="h-4 w-4" aria-hidden="true" />}
                      <span>Staff sign in as {activeStaff.displayName}</span>
                    </button>
                  )}
                </>
              )}

              <form className="flex flex-col gap-3 border-t border-light-outline-variant pt-4" onSubmit={(e) => { e.preventDefault(); void doLogin(username, password, 'STAFF'); }}>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <Field label="Staff username"><input className="input" autoComplete="username" value={username} onChange={(e) => setUsername(e.target.value)} placeholder="admin" /></Field>
                  <Field label="Password">
                    <div className="relative">
                      <input className="input pr-10" type={showPw ? 'text' : 'password'} autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="••••••" />
                      <button type="button" onClick={() => setShowPw(!showPw)} aria-label={showPw ? 'Hide password' : 'Show password'} className="absolute inset-y-0 right-2.5 flex items-center text-light-on-surface-variant"><Eye className="h-4 w-4" /></button>
                    </div>
                  </Field>
                </div>
                {error && <p className="rounded-lg border border-light-error/30 bg-light-error-container px-3 py-2 text-xs font-medium text-light-on-error-container" role="alert">{error}</p>}
                <button type="submit" className="btn-ghost w-full" disabled={!username || !password || Boolean(busy)}>Sign in to console</button>
                <p className="text-[11px] text-light-on-surface-variant">Status changes, invoice approvals, reassignments and purchase orders ask for this password again before running.</p>
              </form>
            </div>
          )}

          {tab === 'SIGNUP' && (
            <form role="tabpanel" className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); void doSignup(); }}>
              <div>
                <h2 className="text-lg font-semibold text-light-on-surface">Create a FixNexus account</h2>
                <p className="text-xs text-light-on-surface-variant">Save your appliances, track warranty days, and book verified visits.</p>
              </div>
              <Field label="Full name"><input className="input" value={signup.name} onChange={(e) => setSignup({ ...signup, name: e.target.value })} placeholder="Karthik Subramanian" /></Field>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Field label="Mobile (optional)"><input className="input" inputMode="tel" value={signup.phone} onChange={(e) => setSignup({ ...signup, phone: e.target.value })} placeholder="+91 98765 43210" /></Field>
                <Field label="Username"><input className="input" value={signup.username} onChange={(e) => setSignup({ ...signup, username: e.target.value })} placeholder="karthik" /></Field>
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Field label="Password" hint="At least 6 characters">
                  <div className="relative">
                    <input className="input pr-10" type={showPw ? 'text' : 'password'} value={signup.password} onChange={(e) => setSignup({ ...signup, password: e.target.value })} />
                    <button type="button" onClick={() => setShowPw(!showPw)} aria-label={showPw ? 'Hide password' : 'Show password'} className="absolute inset-y-0 right-2.5 flex items-center text-light-on-surface-variant">{showPw ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}</button>
                  </div>
                </Field>
                <Field label="City">
                  <select className="input" value={signup.city} onChange={(e) => setSignup({ ...signup, city: e.target.value })}>
                    {meta?.cities.map((c) => <option key={c.city}>{c.city}</option>)}
                  </select>
                </Field>
              </div>
              <Field label="Preferred language"><LanguageSelect value={signup.language} onChange={(v) => setSignup({ ...signup, language: v })} /></Field>
              <button type="submit" className="btn-primary mt-1 w-full" disabled={Boolean(busy) || signup.name.length < 2 || signup.username.length < 3 || signup.password.length < 6}>
                {busy === 'signup' ? <Spinner /> : <Sparkles className="h-4 w-4" aria-hidden="true" />}
                <span>Create account</span>
              </button>
            </form>
          )}
        </section>
      </main>
    </div>
  );
}

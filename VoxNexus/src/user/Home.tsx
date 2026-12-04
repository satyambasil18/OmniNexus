import { motion } from 'framer-motion';
import { ArrowRight, BellRing, BookOpenCheck, Camera, CircleAlert, Gauge, Headset, IndianRupee, Mic, PhoneCall, Plus, ShieldCheck, Sparkles, Ticket, Wallet } from 'lucide-react';
import { lazy, Suspense, useState } from 'react';
import { api } from '../lib/api';
import { fmtDate, HEALTH_COLOR, inr, timeAgo } from '../lib/format';
import { useData } from '../lib/hooks';
import { navigate } from '../lib/router';
import type { Row } from '../lib/types';
import { useApp } from '../store/app';
import { ApplianceIcon, tintFor } from '../components/icons';
import { ErrorBoundary, Badge, Empty, HealthRing, SectionHeader, Skeleton, Stat, StatusPill } from '../components/ui';
import FlowStrip from '../components/FlowStrip';
import DeviceDrawer, { AddDeviceModal } from './DeviceDrawer';

const Flow3D = lazy(() => import('../components/Flow3D'));

function greeting() {
  const h = Number(new Date().toLocaleString('en-IN', { hour: 'numeric', hour12: false, timeZone: 'Asia/Kolkata' }));
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
}

export function WarrantyBar({ d }: { d: Row }) {
  const start = new Date(String(d.purchase_date)).getTime();
  const end = new Date(String(d.extended_warranty_end_date || d.warranty_end_date)).getTime();
  const left = Number(d.warranty_days_left);
  const pct = left <= 0 ? 0 : Math.max(3, Math.min(100, ((end - Date.now()) / Math.max(1, end - start)) * 100));
  const color = left <= 0 ? 'bg-slate-600' : left <= 30 ? 'bg-gradient-to-r from-rose-400 to-amber-400' : left <= 90 ? 'bg-amber-400' : 'bg-gradient-to-r from-emerald-400 to-cyan-400';
  return (
    <div>
      <div className="mb-1 flex justify-between text-[11px]">
        <span className="flex items-center gap-1 text-slate-600"><ShieldCheck className="h-3 w-3" />{d.extended_warranty_provider ? `Extended · ${d.extended_warranty_provider}` : 'Warranty'}</span>
        <span className={left <= 0 ? 'text-slate-500' : left <= 30 ? 'font-semibold text-rose-700' : 'text-slate-700'}>{left <= 0 ? `Expired ${Math.abs(left)}d ago` : `${left} days left`}</span>
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-slate-900/[0.06]"><motion.div className={`h-full rounded-full ${color}`} initial={{ width: 0 }} animate={{ width: `${pct}%` }} transition={{ duration: 0.9 }} /></div>
    </div>
  );
}

export default function Home() {
  const user = useApp((s) => s.user)!;
  const { data, loading, reload } = useData(() => api.get<Row>('/me/dashboard'), [], ['ticket_updated', 'notification']);
  const [openDevice, setOpenDevice] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [filter, setFilter] = useState('ALL');

  if (loading && !data) return <div className="grid gap-4"><Skeleton className="h-28" /><div className="grid grid-cols-2 gap-4 md:grid-cols-4">{[1, 2, 3, 4].map((i) => <Skeleton key={i} className="h-24" />)}</div><Skeleton className="h-72" /></div>;
  if (!data) return null;
  const s = data.stats as Row;
  const devices = data.devices as Row[];
  const categories = ['ALL', ...Array.from(new Set(devices.map((d) => String(d.category))))];
  const shown = filter === 'ALL' ? devices : devices.filter((d) => d.category === filter);
  const plan = data.plan as Row | null;
  const openTickets = (data.tickets as Row[]).filter((t) => !['RESOLVED', 'CLOSED', 'CANCELLED'].includes(String(t.status)));

  return (
    <div className="space-y-5">
      {/* Hero */}
      <section className="card relative overflow-hidden p-5 md:p-6">
        <div className="pointer-events-none absolute -right-20 -top-24 h-64 w-64 rounded-full bg-violet-500/20 blur-3xl" />
        <div className="relative grid items-center gap-4 md:grid-cols-[1.3fr_1fr]">
          <div>
            <div className="text-sm text-slate-600">{greeting()},</div>
            <h1 className="font-display text-3xl font-bold text-slate-900">{user.displayName.split(' ')[0]} <span className="inline-block">👋</span></h1>
            <p className="mt-2 max-w-lg text-sm text-slate-700">
              {s.expiringSoon ? <>Your <b className="text-amber-700">{(data.alerts as Row[]).find((a) => a.kind === 'WARRANTY')?.title?.split(':')[0] || 'device'}</b> warranty is ending soon. Book a free check-up while it's covered.</> : 'Everything you own, its health and warranty, in one place. Something acting up? Just show it and say it.'}
            </p>
            <div className="mt-4 flex flex-wrap gap-2">
              <button className="btn-primary" onClick={() => navigate('assistant', '', { mode: 'voice', start: '1' })}><Mic className="h-4 w-4" /> Talk to FixNexus</button>
              <button className="btn-ghost" onClick={() => navigate('assistant', '', { mode: 'voice', camera: '1', start: '1' })}><Camera className="h-4 w-4" /> Show the problem</button>
              <button className="btn-ghost" onClick={() => navigate('help')}><BookOpenCheck className="h-4 w-4" /> Search manuals</button>
            </div>
            {plan && <div className="mt-3"><Badge tone="amber"><ShieldCheck className="h-3 w-3" /> {plan.plan_name} active · {plan.free_visits_per_year} free visits a year · {plan.priority_sla_hours}h priority SLA</Badge></div>}
          </div>
          <div className="hidden overflow-hidden rounded-2xl border border-slate-900/5 bg-white/70 md:block">
            <ErrorBoundary label="3D flow" fallback={<FlowStrip active={openTickets.length ? 6 : 2} />}><Suspense fallback={<div className="h-[210px]" />}><Flow3D active={openTickets.length ? 6 : 2} height={210} /></Suspense></ErrorBoundary>
          </div>
        </div>
      </section>

      {/* Stats */}
      <section className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat icon={<Wallet className="h-4 w-4" />} label="Devices" value={s.devices} hint={`${s.warrantiesActive} under warranty`} tone="cyan" />
        <Stat icon={<Gauge className="h-4 w-4" />} label="Avg health" value={<span style={{ color: s.avgHealth >= 80 ? HEALTH_COLOR.EXCELLENT : s.avgHealth >= 60 ? HEALTH_COLOR.GOOD : HEALTH_COLOR.FAIR }}>{s.avgHealth}<span className="text-base text-slate-600">/100</span></span>} hint="Across your wallet" tone="emerald" />
        <Stat icon={<Ticket className="h-4 w-4" />} label="Open tickets" value={s.openTickets} hint={`${s.resolvedTickets} resolved so far`} tone="violet" onClick={() => navigate('tickets')} />
        <Stat icon={<IndianRupee className="h-4 w-4" />} label="Saved with FixNexus" value={inr(s.totalSavedInr)} hint="Warranty + 20% service savings" tone="pink" />
      </section>

      <div className="grid gap-5 lg:grid-cols-[1fr_340px]">
        {/* Wallet */}
        <section>
          <SectionHeader icon={<Wallet className="h-4 w-4" />} title="Device wallet" subtitle="Health score, warranty countdown and quick fixes for every device"
            right={<button className="btn-ghost btn-sm" onClick={() => setAdding(true)}><Plus className="h-4 w-4" /> Add device</button>} />
          <div className="mb-3 flex gap-1.5 overflow-x-auto pb-1">
            {categories.map((c) => (
              <button key={c} onClick={() => setFilter(c)} className={`chip shrink-0 ${filter === c ? 'border-cyan-400/40 bg-cyan-400/15 text-cyan-800' : 'border-slate-900/10 bg-slate-900/[0.03] text-slate-600 hover:text-slate-900'}`}>
                {c === 'ALL' ? `All (${devices.length})` : c}
              </button>
            ))}
          </div>
          {!devices.length ? (
            <Empty icon={<Wallet className="h-6 w-6" />} title="No devices yet" body="Add a device or scan an invoice to start tracking warranty and health." action={<button className="btn-primary" onClick={() => setAdding(true)}><Plus className="h-4 w-4" /> Add your first device</button>} />
          ) : (
            <div className="grid gap-3 sm:grid-cols-2">
              {shown.map((d, i) => (
                <motion.button key={d.order_id} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.04 }}
                  onClick={() => setOpenDevice(String(d.order_id))} className="card card-hover group p-4 text-left">
                  <div className="flex items-start gap-3">
                    <div className={`grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-gradient-to-br ${tintFor(String(d.category))}`}><ApplianceIcon name={String(d.icon)} className="h-6 w-6" /></div>
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-semibold text-slate-900">{d.nickname}</div>
                      <div className="truncate text-xs text-slate-600">{d.brand} · {d.model_number}</div>
                      <div className="mt-1 flex flex-wrap gap-1">
                        <span className="text-[10px] text-slate-500">{d.room}</span>
                        {d.open_ticket && <StatusPill status={String((d.open_ticket as Row).status)} className="!py-0 !text-[10px]" />}
                        {!d.authorised_network && <Badge tone="pink" className="!py-0 !text-[10px]">FixNexus only</Badge>}
                      </div>
                    </div>
                    <HealthRing score={Number((d.health as Row).score)} color={String((d.health as Row).color)} size={54} stroke={6} />
                  </div>
                  <div className="mt-3"><WarrantyBar d={d} /></div>
                  <div className="mt-3 flex items-center justify-between text-xs">
                    <span className="text-slate-500">Next service {fmtDate((d.health as Row).nextServiceDue)}</span>
                    <span className="flex items-center gap-1 text-cyan-700 opacity-0 transition group-hover:opacity-100">Details <ArrowRight className="h-3 w-3" /></span>
                  </div>
                </motion.button>
              ))}
            </div>
          )}
        </section>

        {/* Right rail */}
        <aside className="space-y-4">
          <div className="card p-4">
            <div className="mb-3 flex items-center gap-2 text-sm font-semibold text-slate-900"><BellRing className="h-4 w-4 text-amber-700" /> Needs attention</div>
            {(data.alerts as Row[]).length === 0 ? <p className="text-sm text-slate-500">Nothing urgent. Nice!</p> : (
              <ul className="space-y-2">
                {(data.alerts as Row[]).slice(0, 5).map((a, i) => (
                  <li key={i} className={`rounded-xl border p-3 ${a.severity === 'high' ? 'border-rose-400/25 bg-rose-500/[0.07]' : 'border-amber-400/20 bg-amber-500/[0.05]'}`}>
                    <div className="flex items-start gap-2">
                      <CircleAlert className={`mt-0.5 h-4 w-4 shrink-0 ${a.severity === 'high' ? 'text-rose-700' : 'text-amber-700'}`} />
                      <div className="min-w-0 flex-1">
                        <div className="text-sm text-slate-900">{a.title}</div>
                        <button className="mt-1 text-xs font-semibold text-cyan-700 hover:underline" onClick={() => navigate('assistant', '', { order: String(a.order_id), mode: 'text' })}>{a.action} →</button>
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="card p-4">
            <div className="mb-3 flex items-center justify-between"><div className="flex items-center gap-2 text-sm font-semibold text-slate-900"><Ticket className="h-4 w-4 text-violet-700" /> Active repairs</div><button className="text-xs text-cyan-700" onClick={() => navigate('tickets')}>All</button></div>
            {openTickets.length === 0 ? <p className="text-sm text-slate-500">No active repairs.</p> : (
              <ul className="space-y-2">
                {openTickets.slice(0, 4).map((t) => (
                  <li key={t.ticket_id}>
                    <button onClick={() => navigate('tickets', String(t.ticket_id))} className="card-sub w-full p-3 text-left hover:bg-slate-900/[0.06]">
                      <div className="flex items-center justify-between"><span className="font-mono text-xs text-slate-600">{t.ticket_id}</span><StatusPill status={String(t.status)} /></div>
                      <div className="mt-1 text-sm text-slate-900">{t.brand} {String(t.appliance_type).split(' (')[0]}</div>
                      <div className="text-xs text-slate-600">{t.tech_name ? `${t.tech_name} · ` : ''}{t.slot_date ? `${fmtDate(t.slot_date)} ${t.slot_window}` : timeAgo(t.created_at)}</div>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="card p-4">
            <div className="mb-2 text-sm font-semibold text-slate-900">Need a person?</div>
            <div className="grid grid-cols-2 gap-2">
              <button className="btn-ghost btn-sm" onClick={() => navigate('support', '', { open: 'chat' })}><Headset className="h-4 w-4" /> Live agent</button>
              <button className="btn-ghost btn-sm" onClick={() => navigate('support', '', { open: 'callback' })}><PhoneCall className="h-4 w-4" /> Callback</button>
              <button className="btn-ghost btn-sm col-span-2" onClick={() => navigate('support', '', { open: 'form' })}><Sparkles className="h-4 w-4" /> Describe it in a form</button>
            </div>
          </div>
        </aside>
      </div>

      <DeviceDrawer orderId={openDevice} onClose={() => setOpenDevice(null)} onChanged={() => reload(true)} />
      <AddDeviceModal open={adding} onClose={() => setAdding(false)} onAdded={() => { setAdding(false); void reload(true); }} />
    </div>
  );
}

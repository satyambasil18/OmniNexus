import { motion } from 'framer-motion';
import { Boxes, Clock, Headset, IndianRupee, PhoneIncoming, Siren, Star, Ticket, TriangleAlert, Zap } from 'lucide-react';
import { api } from '../lib/api';
import { inr, SLA_STYLE, slaText, timeAgo } from '../lib/format';
import { useData } from '../lib/hooks';
import { navigate } from '../lib/router';
import { useApp } from '../store/app';
import type { Row } from '../lib/types';
import { BarList, Donut, TrendChart } from '../components/charts';
import { PriorityPill, SectionHeader, Skeleton, Stat, StatusPill } from '../components/ui';

export default function Overview() {
  const user = useApp((s) => s.user);
  const isAdmin = user?.role === 'ADMIN';
  const { data, loading } = useData(() => api.get<Row>('/admin/overview'), [], ['ticket_updated', 'callback_updated', 'request_updated', 'handoff_updated', 'action_executed']);
  const { data: techs } = useData(() => (isAdmin ? api.get<{ technicians: Row[] }>('/admin/technicians') : Promise.resolve({ technicians: [] })), [isAdmin], ['ticket_updated']);
  const { data: parts } = useData(() => (isAdmin ? api.get<{ items: Row[] }>('/admin/inventory?status=NEEDS_ORDER') : Promise.resolve({ items: [] })), [isAdmin], ['action_executed']);
  if (loading && !data) return <div className="grid gap-4"><div className="grid grid-cols-2 gap-3 md:grid-cols-4">{Array.from({ length: 8 }, (_, i) => <Skeleton key={i} className="h-24" />)}</div><Skeleton className="h-72" /></div>;
  if (!data) return null;
  const s = data.stats as Row;
  const sla = data.slaMix as Record<string, number>;
  return (
    <div className="space-y-5">
      <SectionHeader icon={<Zap className="h-4 w-4" />} title={isAdmin ? 'Operations overview' : `My overview · ${user?.displayName.split(' (')[0]}`} subtitle={isAdmin ? 'Live across 15 cities, 53 device types and 133 brands. Updates as tickets move.' : 'Your assigned cases, callbacks, and live SLA queue.'} />
      <div className={`grid grid-cols-2 gap-3 md:grid-cols-4 ${isAdmin ? '2xl:grid-cols-8' : '2xl:grid-cols-7'}`}>
        <Stat icon={<Ticket className="h-4 w-4" />} label="Open" value={s.open_tickets} hint={`${s.total_tickets} total`} tone="cyan" onClick={() => navigate('tickets')} />
        <Stat icon={<TriangleAlert className="h-4 w-4" />} label="SLA breached" value={s.sla_breached} hint={`${s.sla_at_risk} at risk`} tone="rose" onClick={() => navigate('tickets', '', { sla: 'BREACHED' })} />
        <Stat icon={<Siren className="h-4 w-4" />} label="P1 open" value={s.p1_open} hint="Safety / escalated" tone="rose" onClick={() => navigate('tickets', '', { priority: 'P1' })} />
        <Stat icon={<Clock className="h-4 w-4" />} label="Today" value={s.created_today} hint={`${s.resolved_today} resolved`} tone="violet" />
        <Stat icon={<PhoneIncoming className="h-4 w-4" />} label="Callbacks" value={s.callbacks_waiting} hint="waiting" tone="amber" onClick={() => navigate('queues', '', { tab: 'callbacks' })} />
        <Stat icon={<Headset className="h-4 w-4" />} label="Live chats" value={s.handoffs_waiting} hint={`${s.handoffs_active} active`} tone="amber" onClick={() => navigate('queues', '', { tab: 'handoffs' })} />
        {isAdmin && <Stat icon={<Boxes className="h-4 w-4" />} label="Parts to order" value={s.parts_needs_order} hint={`${s.parts_low} low`} tone="violet" onClick={() => navigate('inventory')} />}
        <Stat icon={<Star className="h-4 w-4" />} label="CSAT" value={Number(s.avg_rating).toFixed(2)} hint={`${inr(s.total_saved_inr)} saved for customers`} tone="emerald" />
      </div>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        <div className="card p-4">
          <div className="mb-2 flex items-center justify-between"><div className="flex items-center gap-2 text-sm font-semibold text-slate-900">Daily ticket volume · last 14 days<span className="inline-flex items-center gap-1 rounded-full bg-fx-tealSoft px-2 py-0.5 text-[10px] font-bold text-teal-800"><span className="h-1.5 w-1.5 animate-pulse rounded-full bg-teal-600" />Live</span></div><div className="flex gap-3 text-[11px]"><span className="flex items-center gap-1 text-cyan-700"><span className="h-2 w-2 rounded-full bg-cyan-400" />Created</span><span className="flex items-center gap-1 text-emerald-700"><span className="h-2 w-2 rounded-full bg-emerald-400" />Resolved</span></div></div>
          <TrendChart height={230} data={data.trend as Array<{ date: string; created: number; resolved: number }>} />
        </div>
        <div className="card p-4">
          <div className="mb-3 text-sm font-semibold text-slate-900">SLA health of open tickets</div>
          <Donut data={[{ k: 'On track', c: sla.ON_TRACK || 0 }, { k: 'At risk', c: sla.AT_RISK || 0 }, { k: 'Breached', c: sla.BREACHED || 0 }]} colors={['#10B981', '#F59E0B', '#F43F5E']} center={{ value: s.open_tickets, label: 'open' }} />
          <div className="mt-4 text-sm font-semibold text-slate-900">By status</div>
          <div className="mt-2 flex flex-wrap gap-1.5">{(data.byStatus as Row[]).map((x) => <button key={x.k} onClick={() => navigate('tickets', '', { status: String(x.k) })}><StatusPill status={String(x.k)} className="!pr-1.5" /><span className="sr-only">{x.c}</span><span className="ml-1 font-mono text-[11px] text-slate-600">{x.c}</span></button>)}</div>
        </div>
      </div>

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <div className="card p-4"><div className="mb-3 text-sm font-semibold text-slate-900">By city</div><BarList data={(data.byCity as Row[]).slice(0, 8) as Array<{ k: string; c: number }>} onClick={(k) => navigate('tickets', '', { city: k })} /></div>
        <div className="card p-4"><div className="mb-3 text-sm font-semibold text-slate-900">Customer language</div><BarList data={(data.byLanguage as Row[]).slice(0, 8) as Array<{ k: string; c: number }>} /></div>
        <div className="card p-4"><div className="mb-3 text-sm font-semibold text-slate-900">Top brands</div><BarList data={data.byBrand as Array<{ k: string; c: number }>} onClick={(k) => navigate('tickets', '', { brand: k })} /></div>
        <div className="card p-4">
          <div className="mb-3 text-sm font-semibold text-slate-900">Channel</div>
          <Donut size={120} data={data.byChannel as Array<{ k: string; c: number }>} />
          <div className="mt-4 mb-2 text-sm font-semibold text-slate-900">Ratings</div>
          <div className="flex items-end gap-1.5">{(data.ratingMix as Row[]).map((r) => { const max = Math.max(...(data.ratingMix as Row[]).map((x) => Number(x.c))); return <div key={r.k} className="flex flex-1 flex-col items-center gap-1"><motion.div className="w-full rounded-t bg-gradient-to-t from-amber-500/40 to-amber-300" initial={{ height: 0 }} animate={{ height: `${(Number(r.c) / max) * 60}px` }} /><span className="text-[10px] text-slate-600">{r.k}★</span></div>; })}</div>
        </div>
      </div>

      {isAdmin && (
        <div className="grid gap-4 md:grid-cols-2">
          <div className="card p-4">
            <div className="mb-3 flex items-center justify-between"><div className="text-sm font-semibold text-slate-900">Top technicians</div><button className="text-xs font-semibold text-teal-700 hover:underline" onClick={() => navigate('technicians')}>View all</button></div>
            <ul className="space-y-2">{(techs?.technicians || []).slice().sort((a, b) => Number(b.rating) - Number(a.rating) || Number(b.jobs_completed ?? 0) - Number(a.jobs_completed ?? 0)).slice(0, 5).map((t) => (
              <li key={String(t.tech_id)} className="flex items-center gap-3 text-sm"><span className="grid h-8 w-8 place-items-center rounded-full bg-fx-tealSoft text-xs font-bold text-teal-800">{String(t.name).split(' ').map((x: string) => x[0]).join('').slice(0, 2)}</span><span className="min-w-0 flex-1 truncate text-fx-ink">{String(t.name)}<span className="block text-[11px] text-fx-variant">{String(t.city)} · {String(t.provider_type) === 'AUTHORISED' ? 'Brand-authorised' : 'FixNexus'}</span></span><span className="flex items-center gap-1 font-semibold"><Star className="h-3.5 w-3.5 fill-amber-400 text-amber-500" />{Number(t.rating).toFixed(1)}</span></li>
            ))}</ul>
          </div>
          <div className="card p-4">
            <div className="mb-3 flex items-center justify-between"><div className="text-sm font-semibold text-slate-900">Parts to reorder</div><button className="text-xs font-semibold text-teal-700 hover:underline" onClick={() => navigate('inventory')}>Open inventory</button></div>
            {(parts?.items || []).length === 0 ? <p className="text-sm text-fx-variant">Stock is healthy.</p> : <ul className="space-y-2">{(parts?.items || []).slice(0, 5).map((p) => (
              <li key={String(p.sku)} className="flex items-center gap-3 text-sm"><Boxes className="h-4 w-4 text-amber-600" /><span className="min-w-0 flex-1 truncate text-fx-ink">{String(p.part_name)}<span className="block font-mono text-[11px] text-fx-variant">{String(p.sku)}</span></span><span className="rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800">{String(p.qty_on_hand ?? p.stock_qty ?? 0)} left</span></li>
            ))}</ul>}
          </div>
        </div>
      )}

      <div className="card p-4">
        <div className="mb-3 flex items-center justify-between"><div className="flex items-center gap-2 text-sm font-semibold text-slate-900"><Siren className="h-4 w-4 text-rose-700" />Needs action now</div><button className="text-xs text-cyan-700" onClick={() => navigate('tickets')}>Open board →</button></div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr className="text-left text-[11px] uppercase tracking-wider text-slate-500"><th className="pb-2 pr-3">Ticket</th><th className="pb-2 pr-3">Customer</th><th className="pb-2 pr-3">Device</th><th className="pb-2 pr-3">Status</th><th className="pb-2 pr-3">SLA</th><th className="pb-2">Created</th></tr></thead>
            <tbody>
              {(data.urgent as Row[]).map((t) => (
                <tr key={t.ticket_id} onClick={() => navigate('tickets', String(t.ticket_id))} className="cursor-pointer border-t border-slate-900/[0.05] hover:bg-slate-900/[0.03]">
                  <td className="py-2 pr-3"><div className="flex items-center gap-2"><PriorityPill p={String(t.priority)} /><span className="font-mono text-xs text-slate-700">{t.ticket_id}</span></div></td>
                  <td className="py-2 pr-3 text-slate-800">{t.customer_name}<div className="text-[11px] text-slate-500">{t.customer_city} · {t.customer_language}</div></td>
                  <td className="py-2 pr-3 text-slate-700">{t.brand} {String(t.appliance_type).split(' (')[0]}</td>
                  <td className="py-2 pr-3"><StatusPill status={String(t.status)} /></td>
                  <td className={`py-2 pr-3 text-xs font-semibold ${SLA_STYLE[String((t.sla as Row).state)]}`}>{slaText(t.sla as Row)}</td>
                  <td className="py-2 text-xs text-slate-500">{timeAgo(t.created_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

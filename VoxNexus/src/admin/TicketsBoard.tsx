import { motion } from 'framer-motion';
import { Columns3, Filter, KeyRound, Languages, List, MapPin, MessageSquareText, PhoneCall, Search, ShieldCheck, Star, UserRound, Wrench } from 'lucide-react';
import { useMemo, useState } from 'react';
import { api } from '../lib/api';
import { fmtDate, fmtDateTime, inr, SLA_STYLE, slaText, STATUS_STYLE, timeAgo } from '../lib/format';
import { useData } from '../lib/hooks';
import { navigate, useRoute } from '../lib/router';
import type { Row } from '../lib/types';
import { useApp } from '../store/app';
import { Badge, Drawer, Empty, OtpReveal, PriorityPill, SectionHeader, Segmented, Skeleton, Spinner, StatusPill } from '../components/ui';
import { VoiceDictateButton } from '../components/widgets';
import { useActions } from './actions';

const OPEN = ['NEW', 'BOOKED', 'ASSIGNED', 'ON_THE_WAY', 'IN_PROGRESS', 'AWAITING_PARTS', 'ESCALATED'];

function TicketDrawer({ id, onClose }: { id: string | null; onClose: () => void }) {
  const { propose } = useActions();
  const { data, loading } = useData(() => (id ? api.get<Row>(`/admin/tickets/${id}`) : Promise.resolve(null)), [id], ['ticket_updated', 'ticket_note', 'action_executed']);
  const [note, setNote] = useState('');
  const [visible, setVisible] = useState(true);
  const [statusNote, setStatusNote] = useState('');
  const [tech, setTech] = useState('');
  const t = data?.ticket as Row | undefined;
  return (
    <Drawer open={Boolean(id)} onClose={onClose} width="max-w-3xl" title={t ? <span className="flex items-center gap-2"><span className="font-mono">{t.ticket_id}</span><StatusPill status={String(t.status)} /><PriorityPill p={String(t.priority)} /></span> : 'Ticket'} subtitle={t ? `${t.brand} ${t.appliance_type} · ${t.model_number || ''}` : ''}>
      {loading || !t || !data ? <div className="grid h-40 place-items-center"><Spinner className="h-6 w-6" /></div> : (
        <div className="space-y-5">
          <div className="grid gap-3 sm:grid-cols-4">
            <div className="card-sub p-3"><div className="text-[11px] text-slate-600">SLA</div><div className={`text-sm font-semibold ${SLA_STYLE[String((t.sla as Row).state)]}`}>{OPEN.includes(String(t.status)) ? slaText(t.sla as Row) : (t.sla as Row).state === 'MET' ? 'Met' : 'Missed'}</div><div className="text-[10px] text-slate-500">{t.tat_hours}h target</div></div>
            <div className="card-sub p-3"><div className="text-[11px] text-slate-600">Price</div><div className="text-sm font-semibold text-slate-900">{Number(t.final_price_inr) === 0 ? 'Free (warranty)' : inr(t.final_price_inr)}</div><div className="text-[10px] text-slate-500">{t.provider_type}</div></div>
            <div className="card-sub p-3"><div className="text-[11px] text-slate-600">Warranty</div><div className="text-sm font-semibold text-slate-900">{String(t.warranty_status || '—').replace('_', ' ')}</div><div className="truncate text-[10px] text-slate-500">{t.warranty_clause}</div></div>
            <div className="card-sub p-3"><div className="text-[11px] text-slate-600">Visit</div><div className="text-sm font-semibold text-slate-900">{t.slot_date ? fmtDate(t.slot_date) : '—'}</div><div className="mt-0.5 flex flex-wrap items-center gap-1 text-[10px] text-slate-500"><span>{t.slot_window} · OTP</span><OtpReveal otp={t.otp_code} compact /></div></div>
          </div>

          <section className="card-sub p-4">
            <div className="mb-2 text-sm font-semibold text-slate-900">Issue</div>
            <p className="text-sm text-slate-800">{t.issue_summary}</p>
            <div className="mt-2 flex flex-wrap gap-1.5">{t.error_code && <Badge tone="cyan">Code {t.error_code}</Badge>}<Badge>{t.channel}</Badge>{t.triage_decision && <Badge tone="violet">{String(t.triage_decision).replace(/_/g, ' ')}</Badge>}{t.part_name && <Badge tone={t.part_stock_status === 'IN_STOCK' ? 'emerald' : 'amber'}>{t.part_name} · {t.part_stock_qty}</Badge>}</div>
            {t.manual_citation && <div className="mt-2 font-mono text-[11px] text-slate-500">{t.manual_citation}</div>}
          </section>

          <section className="grid gap-3 sm:grid-cols-2">
            <div className="card-sub p-4 text-sm">
              <div className="mb-2 flex items-center gap-2 font-semibold text-slate-900"><UserRound className="h-4 w-4 text-cyan-700" />Customer</div>
              <div className="text-slate-900">{(data.customer as Row).name} {(data.customer as Row).plan_tier !== 'FREE' && <Badge tone="amber" className="ml-1">{String((data.customer as Row).plan_tier).replace('_', ' ')}</Badge>}</div>
              <div className="text-xs text-slate-600">{(data.customer as Row).city} · {(data.customer as Row).phone_masked}</div>
              <div className="mt-1 flex items-center gap-1 text-xs text-slate-600"><Languages className="h-3 w-3" />Speaks {t.customer_language}</div>
            </div>
            <div className="card-sub p-4 text-sm">
              <div className="mb-2 flex items-center gap-2 font-semibold text-slate-900"><Wrench className="h-4 w-4 text-violet-700" />Technician</div>
              {data.technician ? <>
                <div className="text-slate-900">{(data.technician as Row).name} <span className="text-xs text-amber-700">★{Number((data.technician as Row).rating).toFixed(1)}</span></div>
                <div className="text-xs text-slate-600">{(data.technician as Row).provider_type}{(data.technician as Row).brand_auth ? ` · ${(data.technician as Row).brand_auth}` : ''} · load {(data.technician as Row).active_load}</div>
                <div className="mt-1 flex items-center gap-1 text-xs text-slate-600"><MapPin className="h-3 w-3" />{t.distance_km} km · brief in {t.tech_language}</div>
              </> : <div className="text-xs text-slate-600">Not assigned</div>}
            </div>
          </section>

          {t.tech_brief_translated && (
            <section className="rounded-xl border border-violet-400/20 bg-violet-400/[0.05] p-3">
              <div className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-violet-700">Technician brief ({t.tech_language})</div>
              <p className="whitespace-pre-wrap text-xs text-slate-800">{t.tech_brief_translated}</p>
            </section>
          )}

          {/* password-gated actions */}
          <section className="rounded-2xl border border-cyan-400/20 bg-cyan-400/[0.04] p-4">
            <div className="mb-3 flex items-center gap-2 text-sm font-semibold text-slate-900"><ShieldCheck className="h-4 w-4 text-cyan-700" />Actions <span className="text-xs font-normal text-slate-600">· each asks for your password</span></div>
            <div className="space-y-3">
              <div>
                <div className="label">Move status</div>
                <input className="input mb-2 text-xs" value={statusNote} onChange={(e) => setStatusNote(e.target.value)} placeholder="Optional note for the timeline (customer sees it)" />
                <div className="flex flex-wrap gap-1.5">
                  {((data.allowedNext as string[]) || []).map((s) => (
                    <button key={s} onClick={() => propose('TICKET_STATUS', { ticket_id: t.ticket_id, new_status: s, note: statusNote || undefined })} className={`chip ${STATUS_STYLE[s]?.cls} hover:brightness-125`}><KeyRound className="h-3 w-3" />{STATUS_STYLE[s]?.label || s}</button>
                  ))}
                  {!(data.allowedNext as string[])?.length && <span className="text-xs text-slate-500">No further status changes.</span>}
                </div>
              </div>
              {OPEN.includes(String(t.status)) && (
                <div>
                  <div className="label">Reassign technician</div>
                  <div className="flex gap-2">
                    <select className="input text-xs" value={tech} onChange={(e) => setTech(e.target.value)}>
                      <option value="">Choose…</option>
                      {(data.techOptions as Row[]).map((o) => <option key={o.tech_id} value={o.tech_id}>{o.name} · {o.provider_type}{o.brand_auth ? ` (${o.brand_auth})` : ''} · {o.distance_km} km · ★{o.rating} · {o.available_slots_count} slots</option>)}
                    </select>
                    <button className="btn-ghost btn-sm" disabled={!tech} onClick={() => propose('TICKET_REASSIGN', { ticket_id: t.ticket_id, tech_id: tech })}><KeyRound className="h-3.5 w-3.5" />Reassign</button>
                  </div>
                </div>
              )}
              <div>
                <div className="label">Add note</div>
                <textarea className="input min-h-[64px] text-sm" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Type or dictate a note" />
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <VoiceDictateButton endpoint="/admin/transcribe" purpose="NOTE" onText={(x) => setNote((v) => (v ? `${v} ${x}` : x))} />
                  <label className="flex items-center gap-1.5 text-xs text-slate-600"><input type="checkbox" className="accent-cyan-400" checked={visible} onChange={(e) => setVisible(e.target.checked)} />Visible to customer</label>
                  <button className="btn-primary btn-sm ml-auto" disabled={note.trim().length < 2} onClick={() => { void propose('TICKET_NOTE', { ticket_id: t.ticket_id, note, visible_to_customer: visible }); setNote(''); }}><KeyRound className="h-3.5 w-3.5" />Save note</button>
                </div>
              </div>
            </div>
          </section>

          <section>
            <div className="mb-2 text-sm font-semibold text-slate-900">Timeline</div>
            <ol className="relative space-y-2.5 border-l border-slate-900/10 pl-5">
              {(data.events as Row[]).slice().reverse().map((e) => (
                <li key={e.event_id} className="relative text-sm">
                  <span className={`absolute -left-[25px] top-1 h-3 w-3 rounded-full border-2 border-white ${e.to_status ? 'bg-cyan-400' : e.visible_to_customer ? 'bg-slate-400' : 'bg-amber-400'}`} />
                  <div className="text-slate-800">{e.note}{!e.visible_to_customer && <Badge tone="amber" className="ml-1.5 !py-0 !text-[9px]">internal</Badge>}</div>
                  <div className="text-[11px] text-slate-500">{fmtDateTime(e.created_at)} · {e.actor}</div>
                </li>
              ))}
            </ol>
          </section>

          {(data.transcript as Row[]).length > 0 && (
            <section>
              <div className="mb-2 flex items-center gap-2 text-sm font-semibold text-slate-900"><MessageSquareText className="h-4 w-4" />Assistant conversation</div>
              <div className="max-h-72 space-y-1.5 overflow-y-auto rounded-xl border border-slate-900/[0.06] p-3">
                {(data.transcript as Row[]).map((m, i) => <div key={i} className={`text-xs ${m.speaker === 'USER' ? 'text-cyan-800' : 'text-slate-700'}`}><b className="mr-1">{m.speaker === 'USER' ? 'Customer' : 'AI'}:</b>{m.text}</div>)}
              </div>
            </section>
          )}
          {t.rating && <div className="flex items-center gap-2 text-sm text-amber-800"><Star className="h-4 w-4 fill-current" />{t.rating}/5 {t.feedback ? `· "${t.feedback}"` : ''}</div>}
          <a className="btn-ghost btn-sm" href={`tel:${String((data.customer as Row).phone_masked || '').replace(/[^0-9+]/g, '')}`}><PhoneCall className="h-4 w-4" />Call customer</a>
        </div>
      )}
    </Drawer>
  );
}

export default function TicketsBoard() {
  const { param, query } = useRoute();
  const meta = useApp((s) => s.meta);
  const [f, setF] = useState({ status: query.get('q') ? '' : query.get('status') || 'OPEN', city: query.get('city') || '', priority: query.get('priority') || '', sla: query.get('sla') || '', brand: query.get('brand') || '', q: query.get('q') || '' });
  const [view, setView] = useState<'table' | 'board'>('table');
  const qs = useMemo(() => new URLSearchParams(Object.entries(f).filter(([, v]) => v) as Array<[string, string]>).toString(), [f]);
  const { data, loading } = useData(() => api.get<{ total: number; tickets: Row[] }>(`/admin/tickets?${qs}`), [qs], ['ticket_updated', 'action_executed']);
  const tickets = data?.tickets || [];
  return (
    <div className="space-y-4">
      <SectionHeader icon={<Filter className="h-4 w-4" />} title="Tickets" subtitle={`${data?.total ?? '…'} matching · click a ticket to act`} right={<Segmented size="sm" value={view} onChange={setView} options={[{ value: 'table', label: <><List className="h-3.5 w-3.5" />Table</> }, { value: 'board', label: <><Columns3 className="h-3.5 w-3.5" />Board</> }]} />} />
      <div className="card grid gap-2 p-3 sm:grid-cols-3 lg:grid-cols-6">
        <div className="relative sm:col-span-3 lg:col-span-2"><Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" /><input className="input pl-9 text-sm" placeholder="Ticket, customer, brand, issue…" value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} /></div>
        <select className="input text-sm" value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })}><option value="">All statuses</option><option value="OPEN">All open</option>{Object.keys(STATUS_STYLE).slice(0, 10).map((s) => <option key={s} value={s}>{STATUS_STYLE[s].label}</option>)}</select>
        <select className="input text-sm" value={f.city} onChange={(e) => setF({ ...f, city: e.target.value })}><option value="">All cities</option>{meta?.cities.map((c) => <option key={c.city}>{c.city}</option>)}</select>
        <select className="input text-sm" value={f.priority} onChange={(e) => setF({ ...f, priority: e.target.value })}><option value="">Any priority</option>{['P1', 'P2', 'P3', 'P4'].map((p) => <option key={p}>{p}</option>)}</select>
        <select className="input text-sm" value={f.sla} onChange={(e) => setF({ ...f, sla: e.target.value })}><option value="">Any SLA</option><option value="BREACHED">Breached</option><option value="AT_RISK">At risk</option><option value="ON_TRACK">On track</option></select>
      </div>
      {loading && !data ? <Skeleton className="h-96" /> : !tickets.length ? <Empty icon={<Filter className="h-6 w-6" />} title="No tickets match" body="Clear a filter or two." /> : view === 'table' ? (
        <div className="card overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-900/[0.02]"><tr className="text-left text-[11px] uppercase tracking-wider text-slate-500"><th className="px-3 py-2.5">Ticket</th><th className="px-3 py-2.5">Customer</th><th className="px-3 py-2.5">Device / issue</th><th className="px-3 py-2.5">Status</th><th className="px-3 py-2.5">Technician</th><th className="px-3 py-2.5">SLA</th><th className="px-3 py-2.5">Price</th></tr></thead>
            <tbody>
              {tickets.map((t, i) => (
                <motion.tr key={t.ticket_id} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: Math.min(i * 0.01, 0.3) }} onClick={() => navigate('tickets', String(t.ticket_id))} className="cursor-pointer border-t border-slate-900/[0.05] hover:bg-slate-900/[0.03]">
                  <td className="px-3 py-2.5"><div className="flex items-center gap-2"><PriorityPill p={String(t.priority)} /><span className="font-mono text-xs text-slate-700">{t.ticket_id}</span></div><div className="mt-0.5 text-[10px] text-slate-500">{timeAgo(t.created_at)} · {t.channel}</div></td>
                  <td className="px-3 py-2.5"><div className="text-slate-800">{t.customer_name}</div><div className="text-[11px] text-slate-500">{t.customer_city} · {t.customer_language}</div></td>
                  <td className="max-w-xs px-3 py-2.5"><div className="truncate text-slate-800">{t.brand} {String(t.appliance_type).split(' (')[0]}</div><div className="truncate text-[11px] text-slate-500">{t.issue_summary}</div></td>
                  <td className="px-3 py-2.5"><StatusPill status={String(t.status)} /></td>
                  <td className="px-3 py-2.5 text-xs text-slate-700">{t.tech_name || '—'}<div className="text-[10px] text-slate-500">{t.provider_type}</div></td>
                  <td className={`px-3 py-2.5 text-xs font-semibold ${SLA_STYLE[OPEN.includes(String(t.status)) ? String((t.sla as Row).state) : 'CLOSED']}`}>{OPEN.includes(String(t.status)) ? slaText(t.sla as Row) : '—'}</td>
                  <td className="px-3 py-2.5 text-xs text-slate-700">{Number(t.final_price_inr) === 0 ? 'Free' : inr(t.final_price_inr)}</td>
                </motion.tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="flex gap-3 overflow-x-auto pb-2">
          {OPEN.map((s) => {
            const col = tickets.filter((t) => t.status === s);
            return (
              <div key={s} className="w-64 shrink-0">
                <div className="mb-2 flex items-center justify-between px-1"><StatusPill status={s} /><span className="font-mono text-xs text-slate-500">{col.length}</span></div>
                <div className="space-y-2">
                  {col.map((t) => (
                    <motion.button layout key={t.ticket_id} onClick={() => navigate('tickets', String(t.ticket_id))} className="card card-hover w-full p-3 text-left">
                      <div className="flex items-center justify-between"><span className="font-mono text-[11px] text-slate-600">{t.ticket_id}</span><PriorityPill p={String(t.priority)} /></div>
                      <div className="mt-1 truncate text-sm text-slate-900">{t.brand} {String(t.appliance_type).split(' (')[0]}</div>
                      <div className="truncate text-[11px] text-slate-600">{t.customer_name} · {t.customer_city}</div>
                      <div className={`mt-1 text-[11px] font-semibold ${SLA_STYLE[String((t.sla as Row).state)]}`}>{slaText(t.sla as Row)}</div>
                    </motion.button>
                  ))}
                  {!col.length && <div className="rounded-xl border border-dashed border-slate-900/10 p-4 text-center text-xs text-slate-400">Empty</div>}
                </div>
              </div>
            );
          })}
        </div>
      )}
      <TicketDrawer id={param || null} onClose={() => navigate('tickets', '', Object.fromEntries(Object.entries(f).filter(([k, v]) => v && k !== 'q')) as Record<string, string>)} />
    </div>
  );
}

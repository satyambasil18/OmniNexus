import { motion } from 'framer-motion';
import { CalendarCheck, Check, CircleX, KeyRound, Languages, MapPin, Navigation, PhoneCall, Star, Ticket, TriangleAlert, Wrench } from 'lucide-react';
import { useState } from 'react';
import { api } from '../lib/api';
import { fmtDate, fmtDateTime, inr, SLA_STYLE, slaText, timeAgo } from '../lib/format';
import { useData } from '../lib/hooks';
import { navigate, useRoute } from '../lib/router';
import type { Row } from '../lib/types';
import { toast, toastError } from '../store/app';
import { Badge, Empty, Modal, OtpReveal, SectionHeader, Segmented, Skeleton, Spinner, StatusPill } from '../components/ui';

const FLOW = ['BOOKED', 'ASSIGNED', 'ON_THE_WAY', 'IN_PROGRESS', 'RESOLVED'];
const DONE = ['RESOLVED', 'CLOSED', 'CANCELLED'];

function Stepper({ status }: { status: string }) {
  const idx = status === 'CLOSED' ? 4 : status === 'AWAITING_PARTS' ? 3 : FLOW.indexOf(status);
  if (status === 'CANCELLED' || status === 'ESCALATED')
    return <div className={`rounded-xl border p-3 text-sm ${status === 'CANCELLED' ? 'border-slate-900/10 text-slate-600' : 'border-rose-400/30 bg-rose-500/10 text-rose-800'}`}>{status === 'CANCELLED' ? 'This ticket was cancelled.' : 'Escalated to a senior specialist. They will call you shortly.'}</div>;
  return (
    <div className="flex items-center">
      {FLOW.map((s, i) => (
        <div key={s} className="flex flex-1 items-center last:flex-none">
          <div className="flex flex-col items-center">
            <motion.div initial={{ scale: 0.6 }} animate={{ scale: 1 }} className={`grid h-8 w-8 place-items-center rounded-full border text-xs font-bold ${i < idx ? 'border-emerald-500 bg-emerald-500 text-white' : i === idx ? 'border-cyan-300 bg-cyan-400/20 text-cyan-800 shadow-glow' : 'border-slate-900/15 text-slate-500'}`}>
              {i < idx ? <Check className="h-4 w-4" /> : i + 1}
            </motion.div>
            <span className={`mt-1 whitespace-nowrap text-[10px] ${i <= idx ? 'text-slate-800' : 'text-slate-500'}`}>{s === 'IN_PROGRESS' && status === 'AWAITING_PARTS' ? 'Awaiting parts' : s.replace(/_/g, ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase())}</span>
          </div>
          {i < FLOW.length - 1 && <div className={`mx-1 mb-4 h-0.5 flex-1 rounded ${i < idx ? 'bg-emerald-400' : 'bg-slate-900/10'}`} />}
        </div>
      ))}
    </div>
  );
}

function TicketDetail({ id, onChanged }: { id: string; onChanged: () => void }) {
  const { data, loading, reload } = useData(() => api.get<Row>(`/me/tickets/${id}`), [id], ['ticket_updated', 'ticket_note']);
  const [modal, setModal] = useState<'cancel' | 'reschedule' | 'rate' | null>(null);
  const [reason, setReason] = useState('');
  const [slot, setSlot] = useState('');
  const [stars, setStars] = useState(5);
  const [feedback, setFeedback] = useState('');
  const [busy, setBusy] = useState(false);
  if (loading && !data) return <Skeleton className="h-96" />;
  if (!data) return null;
  const t = data.ticket as Row;
  const tech = data.technician as Row | null;
  const open = !DONE.includes(String(t.status));
  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setBusy(true);
    try {
      await fn();
      toast('success', ok);
      setModal(null);
      void reload(true);
      onChanged();
    } catch (e) {
      toastError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="card space-y-5 p-5">
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2"><span className="font-mono text-sm text-slate-600">{t.ticket_id}</span><StatusPill status={String(t.status)} /><Badge>{t.priority}</Badge></div>
          <h2 className="mt-1 font-display text-xl font-semibold text-slate-900">{t.brand} {String(t.appliance_type).split(' (')[0]}</h2>
          <p className="text-sm text-slate-600">{t.issue_summary}</p>
        </div>
        <div className="text-right">
          <div className="font-display text-2xl font-bold text-slate-900">{Number(t.final_price_inr) === 0 ? 'Free' : inr(t.final_price_inr)}</div>
          <div className="text-xs text-slate-600">{t.provider_type === 'AUTHORISED' ? 'Brand-authorised' : 'FixNexus specialist'}{Number(t.saving_inr) > 0 ? ` · saved ${inr(t.saving_inr)}` : ''}</div>
        </div>
      </div>

      <Stepper status={String(t.status)} />

      <div className="grid gap-3 sm:grid-cols-3">
        <div className="card-sub p-3"><div className="flex items-center gap-1.5 text-xs text-slate-600"><CalendarCheck className="h-3.5 w-3.5" />Visit</div><div className="mt-1 text-sm font-semibold text-slate-900">{t.slot_date ? `${fmtDate(t.slot_date)}, ${t.slot_window}` : 'To be scheduled'}</div></div>
        <div className="card-sub p-3"><div className="flex items-center gap-1.5 text-xs text-slate-600"><KeyRound className="h-3.5 w-3.5" />Visit OTP</div><div className="mt-1"><OtpReveal otp={t.otp_code} active={open} /></div></div>
        <div className="card-sub p-3"><div className="text-xs text-slate-600">Service promise</div><div className={`mt-1 text-sm font-semibold ${SLA_STYLE[open ? String((t.sla as Row)?.state) : 'CLOSED']}`}>{open ? slaText(t.sla as Row) : t.resolved_at ? `Done ${timeAgo(t.resolved_at)}` : 'Closed'}</div></div>
      </div>

      {tech && (
        <div className="flex flex-wrap items-center gap-4 rounded-2xl border border-violet-400/20 bg-violet-400/[0.06] p-4">
          <div className="grid h-12 w-12 place-items-center rounded-2xl bg-gradient-to-br from-indigo-500 to-teal-500 font-display font-bold text-white">{String(tech.name).split(' ').map((x: string) => x[0]).join('')}</div>
          <div className="min-w-0 flex-1">
            <div className="font-semibold text-slate-900">{tech.name}</div>
            <div className="flex flex-wrap gap-x-3 text-xs text-slate-600"><span className="flex items-center gap-1"><Star className="h-3 w-3 fill-amber-300 text-amber-700" />{Number(tech.rating).toFixed(1)}</span><span>{tech.experience_years} yrs · {tech.completed_jobs} jobs</span><span className="flex items-center gap-1"><Languages className="h-3 w-3" />{(JSON.parse(String(tech.languages_json || '[]')) as string[]).join(', ')}</span><span className="flex items-center gap-1"><MapPin className="h-3 w-3" />{t.distance_km} km away</span></div>
          </div>
          {t.status === 'ON_THE_WAY' && <Badge tone="violet"><Navigation className="h-3 w-3 animate-pulse" />On the way</Badge>}
          <a className="btn-ghost btn-sm" href={`tel:${String(tech.phone_masked || '').replace(/[^0-9+]/g, '')}`}><PhoneCall className="h-4 w-4" />{tech.phone_masked}</a>
        </div>
      )}

      {Boolean(t.tech_brief_translated) && (
        <div className="rounded-[14px] border border-indigo-200 bg-fx-indigoSoft p-4">
          <div className="mb-1 flex items-center gap-1.5 text-xs font-semibold text-indigo-700"><Languages className="h-3.5 w-3.5" /> Translated service brief{t.tech_language ? ` (${String(t.tech_language)})` : ''}</div>
          <p className="text-sm text-fx-ink">{String(t.tech_brief_translated)}</p>
          {t.manual_citation && <p className="mt-2 font-mono text-[11px] text-fx-variant">{String(t.manual_citation)}</p>}
        </div>
      )}

      <div>
        <div className="mb-2 text-sm font-semibold text-slate-900">Timeline</div>
        <ol className="relative space-y-3 border-l border-slate-900/10 pl-5">
          {(data.events as Row[]).slice().reverse().map((e) => (
            <li key={e.event_id} className="relative">
              <span className={`absolute -left-[25px] top-1 h-3 w-3 rounded-full border-2 border-white ${e.to_status ? 'bg-cyan-400' : 'bg-slate-500'}`} />
              <div className="text-sm text-slate-800">{e.note}</div>
              <div className="text-[11px] text-slate-500">{fmtDateTime(e.created_at)} · {String(e.actor).toLowerCase()}</div>
            </li>
          ))}
        </ol>
      </div>

      <div className="flex flex-wrap gap-2 border-t border-slate-900/[0.06] pt-4">
        {open && <button className="btn-ghost btn-sm" onClick={() => { setSlot(''); setModal('reschedule'); }}><CalendarCheck className="h-4 w-4" />Reschedule</button>}
        {open && <button className="btn-ghost btn-sm text-rose-800" onClick={() => { setReason(''); setModal('cancel'); }}><CircleX className="h-4 w-4" />Cancel</button>}
        {['RESOLVED', 'CLOSED'].includes(String(t.status)) && !t.rating && <button className="btn-primary btn-sm" onClick={() => setModal('rate')}><Star className="h-4 w-4" />Rate the repair</button>}
        {t.rating && <Badge tone="amber"><Star className="h-3 w-3 fill-current" />You rated {t.rating}/5</Badge>}
        <button className="btn-ghost btn-sm ml-auto" onClick={() => navigate('support', '', { open: 'callback', ticket: String(t.ticket_id) })}><PhoneCall className="h-4 w-4" />Call me about this</button>
      </div>

      <Modal open={modal === 'cancel'} onClose={() => setModal(null)} title={`Cancel ${t.ticket_id}?`} icon={<TriangleAlert className="h-5 w-5" />}>
        <textarea className="input min-h-[80px]" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason (e.g. fixed it myself, not at home)" />
        <div className="mt-4 flex justify-end gap-2"><button className="btn-ghost" onClick={() => setModal(null)}>Keep booking</button><button className="btn-danger" disabled={reason.length < 2 || busy} onClick={() => run(() => api.post(`/me/tickets/${t.ticket_id}/cancel`, { reason }), 'Ticket cancelled')}>{busy ? <Spinner /> : null}Cancel ticket</button></div>
      </Modal>
      <Modal open={modal === 'reschedule'} onClose={() => setModal(null)} title="Pick a new slot" icon={<CalendarCheck className="h-5 w-5" />}>
        <div className="flex flex-wrap gap-1.5">
          {(data.rescheduleSlots as Row[]).map((s) => <button key={s.slot_id} onClick={() => setSlot(s.slot_id)} className={`chip ${slot === s.slot_id ? 'border-cyan-400/60 bg-cyan-400/15 text-cyan-800' : 'border-slate-900/10 bg-slate-900/[0.03] text-slate-700'}`}>{new Date(`${s.slot_date}T00:00:00`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' })} · {s.slot_window}</button>)}
          {!(data.rescheduleSlots as Row[]).length && <p className="text-sm text-slate-600">No free slots with this technician. Book a callback and we'll sort it out.</p>}
        </div>
        <div className="mt-4 flex justify-end gap-2"><button className="btn-ghost" onClick={() => setModal(null)}>Close</button><button className="btn-primary" disabled={!slot || busy} onClick={() => run(() => api.post(`/me/tickets/${t.ticket_id}/reschedule`, { slotId: slot }), 'Visit rescheduled')}>{busy ? <Spinner /> : null}Reschedule</button></div>
      </Modal>
      <Modal open={modal === 'rate'} onClose={() => setModal(null)} title="How did it go?" icon={<Star className="h-5 w-5" />}>
        <div className="flex justify-center gap-1">{[1, 2, 3, 4, 5].map((n) => <button key={n} onClick={() => setStars(n)} aria-label={`${n} stars`}><Star className={`h-9 w-9 ${n <= stars ? 'fill-amber-300 text-amber-700' : 'text-slate-400'}`} /></button>)}</div>
        <textarea className="input mt-4 min-h-[80px]" value={feedback} onChange={(e) => setFeedback(e.target.value)} placeholder="Anything we should know? (optional)" />
        <div className="mt-4 flex justify-end"><button className="btn-primary" disabled={busy} onClick={() => run(() => api.post(`/me/tickets/${t.ticket_id}/rate`, { rating: stars, feedback }), 'Thanks for the rating!')}>{busy ? <Spinner /> : null}Submit</button></div>
      </Modal>
    </div>
  );
}

export default function Tickets() {
  const { param } = useRoute();
  const [tab, setTab] = useState<'active' | 'past'>('active');
  const [chip, setChip] = useState<'ALL' | 'OPEN' | 'PROGRESS' | 'DONE'>('ALL');
  const { data, loading, reload } = useData(() => api.get<{ tickets: Row[] }>('/me/tickets'), [], ['ticket_updated']);
  const all = data?.tickets || [];
  const active = all.filter((t) => !DONE.includes(String(t.status)));
  const past = all.filter((t) => DONE.includes(String(t.status)));
  const base = chip === 'ALL' ? (tab === 'active' ? active : past) : chip === 'DONE' ? past : active.filter((t) => (chip === 'PROGRESS' ? ['ON_THE_WAY', 'IN_PROGRESS', 'AWAITING_PARTS'].includes(String(t.status)) : ['BOOKED', 'ASSIGNED', 'NEW', 'OPEN'].includes(String(t.status))));
  const list = base;
  const selected = param || list[0]?.ticket_id;
  return (
    <div>
      <SectionHeader icon={<Ticket className="h-4 w-4" />} title="My tickets" subtitle="Live status, technician, OTP and every update in one place" right={<button className="btn-primary btn-sm" onClick={() => navigate('assistant')}><Wrench className="h-4 w-4" />New repair</button>} />
      {loading && !data ? <Skeleton className="h-80" /> : !all.length ? (
        <Empty icon={<Ticket className="h-6 w-6" />} title="No tickets yet" body="When you book a repair it shows up here with live updates." action={<button className="btn-primary" onClick={() => navigate('assistant')}>Start a repair</button>} />
      ) : (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            {[
              { label: 'Booked', count: all.filter((t) => ['BOOKED', 'NEW', 'OPEN'].includes(String(t.status))).length, targetTab: 'active' as const, targetChip: 'OPEN' as const, cls: 'text-light-primary border-light-primary/20 bg-teal-soft/50' },
              { label: 'Assigned', count: all.filter((t) => String(t.status) === 'ASSIGNED').length, targetTab: 'active' as const, targetChip: 'OPEN' as const, cls: 'text-light-secondary border-light-secondary/20 bg-indigo-soft/50' },
              { label: 'Arriving / Active', count: all.filter((t) => ['ON_THE_WAY', 'IN_PROGRESS', 'AWAITING_PARTS'].includes(String(t.status))).length, targetTab: 'active' as const, targetChip: 'PROGRESS' as const, cls: 'text-amber-attention border-amber-attention/25 bg-amber-soft/70' },
              { label: 'Resolved', count: all.filter((t) => ['RESOLVED', 'CLOSED'].includes(String(t.status))).length, targetTab: 'past' as const, targetChip: 'DONE' as const, cls: 'text-light-success border-light-success/25 bg-light-success-container/40' },
            ].map((m) => (
              <button
                key={m.label}
                type="button"
                onClick={() => { setTab(m.targetTab); setChip(m.targetChip); }}
                className={`rounded-[12px] border p-3 text-left transition hover:shadow-sm ${m.cls}`}
              >
                <div className="text-[11px] font-semibold uppercase tracking-wide opacity-85">{m.label}</div>
                <div className="mt-0.5 font-display text-2xl font-bold">{m.count}</div>
              </button>
            ))}
          </div>
          <div className="grid gap-4 lg:grid-cols-[340px_minmax(0,1fr)]">
          <div className="space-y-3">
            <Segmented value={tab} onChange={(v) => { setTab(v); setChip('ALL'); }} options={[{ value: 'active', label: 'Active', count: active.length }, { value: 'past', label: 'Past', count: past.length }]} />
            <div className="flex flex-wrap gap-1.5">{([['ALL', 'All'], ['OPEN', 'Open'], ['PROGRESS', 'In progress'], ['DONE', 'Done']] as const).map(([k, l]) => <button key={k} onClick={() => setChip(k)} className={`chip ${chip === k ? 'border-teal-700 bg-teal-700 text-white' : 'border-fx-line bg-white text-fx-variant hover:border-teal-700'}`}>{l}</button>)}</div>
            <ul className="max-h-[70vh] space-y-2 overflow-y-auto pr-1">
              {list.map((t) => (
                <li key={t.ticket_id}>
                  <button onClick={() => navigate('tickets', String(t.ticket_id))} className={`card w-full p-3 text-left transition ${selected === t.ticket_id ? 'border-teal-700 bg-fx-tealSoft/50' : 'card-hover'}`}>
                    <div className="flex items-center justify-between"><span className="font-mono text-xs text-slate-600">{t.ticket_id}</span><StatusPill status={String(t.status)} /></div>
                    <div className="mt-1 truncate text-sm font-medium text-slate-900">{t.brand} {String(t.appliance_type).split(' (')[0]}</div>
                    <div className="truncate text-xs text-slate-600">{t.issue_summary}</div>
                    <div className="mt-1 text-[11px] text-slate-500">{timeAgo(t.created_at)}{t.tech_name ? ` · ${t.tech_name}` : ''}</div>
                  </button>
                </li>
              ))}
              {!list.length && <li className="p-4 text-center text-sm text-slate-500">Nothing here.</li>}
            </ul>
          </div>
          {selected ? <TicketDetail id={String(selected)} onChanged={() => reload(true)} /> : <Empty icon={<Ticket className="h-6 w-6" />} title="Select a ticket" />}
        </div>
        </div>
      )}
    </div>
  );
}

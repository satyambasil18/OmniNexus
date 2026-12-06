import { motion } from 'framer-motion';
import { BadgeCheck, CalendarCheck, CircleCheck, Clock, IndianRupee, Languages, MapPin, ShieldCheck, Star, Ticket, TriangleAlert, Wrench } from 'lucide-react';
import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { fmtDate, inr } from '../lib/format';
import { navigate } from '../lib/router';
import type { Row } from '../lib/types';
import { toast, toastError } from '../store/app';
import { useLive } from '../store/live';
import { Badge, Modal, OtpReveal, Spinner } from '../components/ui';

/**
 * Deterministic booking: the server computes warranty, both prices (brand vs FixNexus at 80%),
 * ranks technicians and returns real free slots. The customer picks and confirms; nothing books without that tick.
 */
export default function BookingPanel({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { sessionId, session, setBooked } = useLive();
  const [q, setQ] = useState<Row | null>(null);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [provider, setProvider] = useState<'AUTHORISED' | 'FIXNEXUS'>('FIXNEXUS');
  const [techId, setTechId] = useState<string>('');
  const [slotId, setSlotId] = useState<string>('');
  const [summary, setSummary] = useState('');
  const [agree, setAgree] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<Row | null>(null);

  useEffect(() => {
    if (!open || !sessionId) return;
    setLoading(true);
    setErr(null);
    setDone(null);
    setAgree(false);
    setSummary(String(session?.issue_summary || ''));
    api.post<Row>('/me/quote', { sessionId })
      .then((r) => {
        setQ(r);
        const rec = (r.quote as Row).recommended_provider as 'AUTHORISED' | 'FIXNEXUS';
        setProvider(rec);
        const first = (r.technicians as Row[]).find((t) => t.provider_type === rec) || (r.technicians as Row[])[0];
        setTechId(first?.tech_id || '');
        setSlotId(first?.slots?.[0]?.slot_id || '');
      })
      .catch((e) => setErr(e instanceof Error ? e.message : String(e)))
      .finally(() => setLoading(false));
  }, [open, sessionId]); // eslint-disable-line react-hooks/exhaustive-deps

  const techs = ((q?.technicians as Row[]) || []).filter((t) => t.provider_type === provider);
  const tech = techs.find((t) => t.tech_id === techId) || techs[0];
  useEffect(() => {
    if (tech && tech.tech_id !== techId) {
      setTechId(tech.tech_id);
      setSlotId(tech.slots?.[0]?.slot_id || '');
    }
  }, [provider]); // eslint-disable-line react-hooks/exhaustive-deps

  const quote = q?.quote as Row | undefined;
  const warranty = q?.warranty as Row | undefined;
  const price = provider === 'AUTHORISED' ? quote?.authorised_price_inr : quote?.fixnexus_price_inr;

  const book = async () => {
    if (!sessionId) return;
    setBusy(true);
    try {
      const out = await api.post<{ ticket: Row; duplicate?: boolean }>('/me/tickets', { sessionId, providerType: provider, techId: tech?.tech_id, slotId: slotId || undefined, issueSummary: summary || 'Device not working', userConfirmed: true });
      setDone(out.ticket);
      setBooked(out.ticket);
      toast('success', out.duplicate ? 'Already booked' : 'Technician booked', `${out.ticket.ticket_id} · ${out.ticket.tech_name || 'assigning'} · ${fmtDate(out.ticket.slot_date)} ${out.ticket.slot_window || ''}`);
    } catch (e) {
      toastError(e, 'Booking failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title={done ? 'Booked!' : 'Choose your repair'} subtitle={q ? `${(q.device as Row).brand || 'Unlisted brand'} · ${(q.device as Row).applianceType}` : 'Checking warranty, price and technicians…'} icon={<Wrench className="h-5 w-5" />} width="max-w-3xl">
      {loading ? <div className="grid h-48 place-items-center"><Spinner className="h-6 w-6" /></div> : err ? (
        <div className="rounded-xl border border-amber-400/30 bg-amber-500/10 p-4 text-sm text-amber-800"><TriangleAlert className="mb-1 h-4 w-4" />{err}</div>
      ) : done ? (
        <motion.div initial={{ scale: 0.96, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} className="space-y-4 text-center">
          <div className="mx-auto grid h-16 w-16 place-items-center rounded-full bg-emerald-400/15 text-emerald-700"><CircleCheck className="h-9 w-9" /></div>
          <div className="font-display text-2xl font-bold text-slate-900">{done.ticket_id}</div>
          <p className="text-sm text-slate-700">{done.tech_name ? <>{done.tech_name} will visit on <b className="text-slate-900">{fmtDate(done.slot_date)}, {done.slot_window}</b>.</> : 'The support team will assign a technician and call you.'}</p>
          <div className="mx-auto grid max-w-md grid-cols-3 gap-2 text-left text-xs">
            <div className="card-sub p-2.5"><div className="text-slate-600">Price</div><div className="font-semibold text-slate-900">{Number(done.final_price_inr) === 0 ? 'Free' : inr(done.final_price_inr)}</div></div>
            <div className="card-sub p-2.5"><div className="text-slate-600">Visit OTP</div><div className="mt-0.5"><OtpReveal otp={done.otp_code} compact className="text-sm text-slate-900" /></div></div>
            <div className="card-sub p-2.5"><div className="text-slate-600">Status</div><div className="font-semibold text-slate-900">{String(done.status).replace('_', ' ')}</div></div>
          </div>
          <p className="text-xs text-slate-500">Share the OTP only when the technician is at your door. The technician gets a brief in {done.tech_language}.</p>
          <div className="flex justify-center gap-2"><button className="btn-ghost" onClick={onClose}>Back to chat</button><button className="btn-primary" onClick={() => { onClose(); window.setTimeout(() => navigate('tickets', String(done.ticket_id)), 60); }}><Ticket className="h-4 w-4" /> Track ticket</button></div>
        </motion.div>
      ) : q && quote && warranty ? (
        <div className="space-y-4">
          <div className="flex flex-col gap-3 rounded-[14px] border border-light-outline-variant bg-light-surface-container-low p-3.5 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-3">
              {/air.?condition|split ac|\bac\b|cool/i.test(String((q.device as Row).applianceType || '')) ? (
                <img src="/stitch-ac-3d.png" alt="Appliance" className="h-12 w-12 shrink-0 rounded-[10px] border border-light-outline-variant bg-white object-cover" />
              ) : (
                <div className="grid h-12 w-12 shrink-0 place-items-center rounded-[10px] border border-light-outline-variant bg-white text-light-primary"><Wrench className="h-5 w-5" /></div>
              )}
              <div>
                <div className="font-display text-sm font-bold text-light-on-surface">{String((q.device as Row).brand || 'Unlisted brand')} · {String((q.device as Row).applianceType || 'Appliance')}</div>
                <div className={`mt-0.5 flex items-center gap-1.5 text-xs ${warranty.covered ? 'text-light-success' : 'text-light-on-surface-variant'}`}>
                  <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
                  <span className="font-medium">{warranty.status === 'in_warranty' ? `In warranty · ${warranty.days_left} days left` : warranty.status === 'expired' ? 'Warranty expired' : 'Warranty not found'}</span>
                </div>
              </div>
            </div>
            <div className="text-xs text-light-on-surface-variant sm:max-w-[260px] sm:text-right">{String(warranty.reason || '')}</div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            {(['AUTHORISED', 'FIXNEXUS'] as const).map((p) => {
              const avail = p === 'FIXNEXUS' || quote.authorised_available;
              const amount = p === 'AUTHORISED' ? Number(quote.authorised_price_inr) : Number(quote.fixnexus_price_inr);
              const rec = quote.recommended_provider === p;
              return (
                <button key={p} disabled={!avail} onClick={() => setProvider(p)}
                  className={`relative rounded-[14px] border p-4 text-left transition ${provider === p ? 'border-light-primary bg-teal-soft/50 ring-1 ring-light-primary' : 'border-light-outline-variant bg-light-surface-bright hover:border-light-primary/40'} disabled:cursor-not-allowed disabled:opacity-40`}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-sm font-semibold text-light-on-surface">{p === 'AUTHORISED' ? <BadgeCheck className="h-4 w-4 text-light-primary" /> : <Wrench className="h-4 w-4 text-light-secondary" />}{p === 'AUTHORISED' ? `${(q.device as Row).brand} authorised service` : 'FixNexus Certified'}</div>
                    {rec && <span className="rounded-full bg-gradient-to-r from-light-primary to-light-secondary px-2.5 py-0.5 text-[10px] font-bold tracking-wide text-white shadow-sm">RECOMMENDED</span>}
                  </div>
                  <div className="mt-2 font-display text-3xl font-bold text-light-on-surface">{avail ? (amount === 0 ? 'Free' : inr(amount)) : '—'}</div>
                  <div className="text-xs text-light-on-surface-variant">{p === 'AUTHORISED' ? String(quote.authorised_note) : String(quote.fixnexus_note)}</div>
                  {p === 'FIXNEXUS' && Number(quote.saving_inr) > 0 && <Badge tone="emerald" className="mt-2"><IndianRupee className="h-3 w-3" />Save {inr(quote.saving_inr)}</Badge>}
                </button>
              );
            })}
          </div>
          <p className="text-xs text-slate-600">{String(quote.recommendation_reason)}</p>
          {quote.repair_vs_replace_advice && <p className="rounded-lg border border-amber-400/25 bg-amber-500/10 p-2.5 text-xs text-amber-800">{String(quote.repair_vs_replace_advice)}</p>}

          <div>
            <div className="label">Technician</div>
            {techs.length === 0 ? <p className="rounded-xl border border-slate-900/10 p-3 text-sm text-slate-600">No {provider === 'AUTHORISED' ? 'brand-authorised' : 'FixNexus'} technician is free nearby. Book anyway and the support team will assign one, or pick the other option.</p> : (
              <div className="grid gap-2 sm:grid-cols-2">
                {techs.slice(0, 4).map((t) => (
                  <button key={t.tech_id} onClick={() => { setTechId(t.tech_id); setSlotId(t.slots?.[0]?.slot_id || ''); }} className={`rounded-xl border p-3 text-left ${tech?.tech_id === t.tech_id ? 'border-violet-400/50 bg-violet-400/10' : 'border-slate-900/10 bg-slate-900/[0.02] hover:border-slate-900/25'}`}>
                    <div className="flex items-center justify-between"><span className="text-sm font-semibold text-slate-900">{t.name}</span><span className="flex items-center gap-0.5 text-xs text-amber-700"><Star className="h-3 w-3 fill-current" />{Number(t.rating).toFixed(1)}</span></div>
                    <div className="mt-0.5 flex flex-wrap gap-x-3 text-[11px] text-slate-600"><span className="flex items-center gap-1"><MapPin className="h-3 w-3" />{t.distance_km} km · ~{t.eta_mins} min</span><span>{t.experience_years}y · {t.completed_jobs} jobs</span><span className="flex items-center gap-1"><Languages className="h-3 w-3" />{(t.languages as string[]).slice(0, 3).join(', ')}</span></div>
                  </button>
                ))}
              </div>
            )}
          </div>

          {tech && (tech.slots as Row[])?.length > 0 && (
            <div>
              <div className="label">Visit slot</div>
              <div className="flex flex-wrap gap-1.5">
                {(tech.slots as Row[]).map((s) => (
                  <button key={s.slot_id} onClick={() => setSlotId(s.slot_id)} className={`chip ${slotId === s.slot_id ? 'border-cyan-400/60 bg-cyan-400/15 text-cyan-800' : 'border-slate-900/10 bg-slate-900/[0.03] text-slate-700 hover:text-slate-900'}`}>
                    <CalendarCheck className="h-3 w-3" />{new Date(`${s.slot_date}T00:00:00`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' })} · {s.slot_window}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div>
            <div className="label">Problem summary (shared with the technician, translated)</div>
            <textarea className="input min-h-[70px]" value={summary} onChange={(e) => setSummary(e.target.value)} placeholder="e.g. AC not cooling, E1 blinking since yesterday" />
          </div>

          <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-slate-900/10 bg-slate-900/[0.03] p-3 text-sm">
            <input type="checkbox" className="mt-0.5 h-4 w-4 accent-cyan-400" checked={agree} onChange={(e) => setAgree(e.target.checked)} />
            <span className="text-slate-700">Book <b className="text-slate-900">{provider === 'AUTHORISED' ? 'brand-authorised' : 'FixNexus'}</b> visit {tech ? <>with <b className="text-slate-900">{tech.name}</b></> : ''} for <b className="text-slate-900">{Number(price) === 0 ? 'free' : inr(price)}</b>{slotId && tech ? <> on <b className="text-slate-900">{(tech.slots as Row[]).find((s) => s.slot_id === slotId)?.slot_date} {(tech.slots as Row[]).find((s) => s.slot_id === slotId)?.slot_window}</b></> : ''}. Pay after the repair.</span>
          </label>
          <div className="flex items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <button className="btn-ghost btn-sm" onClick={onClose}>Back</button>
              <button className="btn-ghost btn-sm text-teal-700" onClick={() => { onClose(); navigate('support', '', { open: 'chat' }); }}>Talk to a person</button>
              <span className="hidden items-center gap-1 text-xs text-slate-500 sm:flex"><Clock className="h-3.5 w-3.5" />Pay after the repair · 30-day guarantee</span>
            </div>
            <button className="btn-primary" disabled={!agree || busy || summary.length < 3} onClick={book}>{busy ? <Spinner /> : <CalendarCheck className="h-4 w-4" />} Confirm booking</button>
          </div>
        </div>
      ) : null}
    </Modal>
  );
}

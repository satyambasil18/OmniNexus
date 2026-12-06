import { motion } from 'framer-motion';
import { CircleCheck, Crown, ShieldPlus, Sparkles, Star } from 'lucide-react';
import { useState } from 'react';
import { api } from '../lib/api';
import { fmtDate, inr } from '../lib/format';
import { useData } from '../lib/hooks';
import type { Row } from '../lib/types';
import { toast, toastError, useApp } from '../store/app';
import { ApplianceIcon, tintFor } from '../components/icons';
import { Badge, Modal, SectionHeader, Segmented, Skeleton, Spinner } from '../components/ui';

export default function Plans() {
  const { data, loading, reload } = useData(() => api.get<Row>('/me/plans'));
  const setUser = useApp((s) => s.setUser);
  const user = useApp((s) => s.user);
  const [billing, setBilling] = useState<'YEARLY' | 'MONTHLY'>('YEARLY');
  const [confirm, setConfirm] = useState<{ kind: 'plan'; plan: Row } | { kind: 'offer'; offer: Row; device: Row } | null>(null);
  const [busy, setBusy] = useState(false);
  if (loading && !data) return <Skeleton className="h-96" />;
  if (!data) return null;
  const current = data.current as Row | null;
  const go = async () => {
    if (!confirm) return;
    setBusy(true);
    try {
      if (confirm.kind === 'plan') {
        await api.post('/me/plans/subscribe', { planId: confirm.plan.plan_id, billing, confirm: true });
        toast('success', `${confirm.plan.name} active`, 'Priority SLA and free visits are on.');
        if (user?.customer) setUser({ ...user, customer: { ...user.customer, plan_tier: confirm.plan.tier } });
      } else {
        await api.post('/me/warranty/extend', { orderId: confirm.device.order_id, offerId: confirm.offer.offer_id, confirm: true });
        toast('success', 'Warranty extended', `${confirm.offer.partner} on ${confirm.device.nickname}`);
      }
      setConfirm(null);
      void reload(true);
    } catch (e) {
      toastError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="space-y-6">
      <SectionHeader icon={<Crown className="h-4 w-4" />} title="Plans & protection" subtitle="Care plans for priority service, and extended warranty from partner insurers." right={<Segmented size="sm" value={billing} onChange={setBilling} options={[{ value: 'YEARLY', label: 'Yearly · 2 months free' }, { value: 'MONTHLY', label: 'Monthly' }]} />} />
      <div className="grid gap-4 md:grid-cols-3">
        {(data.plans as Row[]).map((p, i) => {
          const isCurrent = current ? current.plan_id === p.plan_id : p.tier === 'FREE';
          const price = billing === 'YEARLY' ? p.price_yearly_inr : p.price_monthly_inr;
          const hot = p.tier === 'CARE_PLUS';
          return (
            <motion.div key={p.plan_id} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.08 }} className={`card relative flex flex-col p-5 ${hot ? 'border-light-primary/50 shadow-glow' : ''}`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 font-display text-lg font-semibold text-slate-900">{p.tier === 'FREE' ? <Sparkles className="h-5 w-5 text-slate-700" /> : <Crown className="h-5 w-5 text-amber-700" />}{p.name}</div>
                {hot && <span className="rounded-full bg-gradient-to-r from-light-primary to-light-secondary px-2.5 py-0.5 text-[10px] font-bold text-white">MOST POPULAR</span>}
              </div>
              <div className="mt-3 font-display text-4xl font-bold text-slate-900">{Number(price) === 0 ? 'Free' : inr(price)}<span className="text-sm font-normal text-slate-600">{Number(price) ? (billing === 'YEARLY' ? '/year' : '/month') : ''}</span></div>
              <div className="mt-1 text-xs text-slate-600">Up to {p.devices_limit} devices · {p.free_visits_per_year} free visits/yr · {p.priority_sla_hours}h response</div>
              <ul className="mt-4 flex-1 space-y-2">{(JSON.parse(String(p.features_json)) as string[]).map((f) => <li key={f} className="flex gap-2 text-sm text-slate-700"><CircleCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" />{f}</li>)}</ul>
              <button className={`${isCurrent ? 'btn-ghost' : 'btn-primary'} mt-5`} disabled={isCurrent} onClick={() => setConfirm({ kind: 'plan', plan: p })}>{isCurrent ? 'Current plan' : `Choose ${p.name}`}</button>
            </motion.div>
          );
        })}
      </div>

      <section>
        <SectionHeader icon={<ShieldPlus className="h-4 w-4" />} title="Extend a warranty" subtitle="Devices whose warranty ends within 120 days, or has ended" />
        {!(data.eligible as Row[]).length ? <p className="text-sm text-slate-600">All your devices are comfortably covered.</p> : (
          <div className="space-y-3">
            {(data.eligible as Row[]).map(({ device: d, offers }) => (
              <div key={d.order_id} className="card p-4">
                <div className="mb-3 flex items-center gap-3">
                  <div className={`grid h-10 w-10 place-items-center rounded-xl bg-gradient-to-br ${tintFor(d.category)}`}><ApplianceIcon name={d.icon} /></div>
                  <div className="flex-1"><div className="font-semibold text-slate-900">{d.nickname}</div><div className="text-xs text-slate-600">{d.brand} {d.model_number} · {Number(d.warranty_days_left) > 0 ? `${d.warranty_days_left} days left` : `expired ${Math.abs(d.warranty_days_left)} days ago`}</div></div>
                  {d.extended_warranty_provider && <Badge tone="emerald">Covered by {d.extended_warranty_provider}</Badge>}
                </div>
                {!d.extended_warranty_provider && (
                  <div className="grid gap-2 sm:grid-cols-3">
                    {(offers as Row[]).map((o) => (
                      <button key={o.offer_id} onClick={() => setConfirm({ kind: 'offer', offer: o, device: d })} className="card-sub card-hover p-3 text-left">
                        <div className="flex items-center justify-between text-sm font-semibold text-slate-900">{o.partner}<span className="flex items-center gap-0.5 text-xs text-amber-700"><Star className="h-3 w-3 fill-current" />{o.rating}</span></div>
                        <div className="text-xs text-slate-600">+{o.extension_months} months · claims to {inr(o.claim_limit_inr)}</div>
                        <div className="mt-2 font-display text-lg font-bold text-slate-900">{inr(o.price_inr)}</div>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
        {(data.purchases as Row[]).length > 0 && (
          <div className="mt-4 text-xs text-slate-600">Bought: {(data.purchases as Row[]).map((p) => `${p.partner || p.offer_id} (${fmtDate(p.created_at)})`).join(', ')}</div>
        )}
      </section>

      <Modal open={Boolean(confirm)} onClose={() => setConfirm(null)} title="Please confirm" icon={<ShieldPlus className="h-5 w-5" />}>
        {confirm && (
          <div className="space-y-4 text-sm text-slate-700">
            {confirm.kind === 'plan' ? <p>Switch to <b className="text-slate-900">{confirm.plan.name}</b> for <b className="text-slate-900">{inr(billing === 'YEARLY' ? confirm.plan.price_yearly_inr : confirm.plan.price_monthly_inr)}</b> {billing === 'YEARLY' ? 'a year' : 'a month'}.</p>
              : <p>Add <b className="text-slate-900">{confirm.offer.partner}</b> to <b className="text-slate-900">{confirm.device.nickname}</b> for <b className="text-slate-900">{inr(confirm.offer.price_inr)}</b> (+{confirm.offer.extension_months} months).</p>}
            <p className="text-xs text-slate-500">Demo: no payment is taken.</p>
            <div className="flex justify-end gap-2"><button className="btn-ghost" onClick={() => setConfirm(null)}>Cancel</button><button className="btn-primary" disabled={busy} onClick={go}>{busy ? <Spinner /> : <CircleCheck className="h-4 w-4" />}Confirm</button></div>
          </div>
        )}
      </Modal>
    </div>
  );
}

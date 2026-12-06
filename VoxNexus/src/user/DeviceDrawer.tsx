import { motion } from 'framer-motion';
import { BookOpenCheck, CircleCheck, FileText, Mic, ReceiptText, ScanLine, ShieldCheck, ShieldPlus, Sparkles, Star, TriangleAlert, Upload, Wrench } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { api, scanInvoiceFile } from '../lib/api';
import { fmtDate, inr, timeAgo } from '../lib/format';
import { useData } from '../lib/hooks';
import { navigate } from '../lib/router';
import type { Row } from '../lib/types';
import { toast, toastError, useApp } from '../store/app';
import { ApplianceIcon, tintFor } from '../components/icons';
import { Badge, Drawer, Field, HealthRing, Modal, Spinner, StatusPill } from '../components/ui';
import { WarrantyBar } from './Home';

export default function DeviceDrawer({ orderId, onClose, onChanged }: { orderId: string | null; onClose: () => void; onChanged: () => void }) {
  const { data, loading, reload } = useData(() => (orderId ? api.get<Row>(`/me/devices/${orderId}`) : Promise.resolve(null)), [orderId]);
  const [buying, setBuying] = useState<Row | null>(null);
  const [busy, setBusy] = useState(false);
  const invRef = useRef<HTMLInputElement>(null);
  const [invBusy, setInvBusy] = useState(false);
  const [scannedInv, setScannedInv] = useState<Row | null>(null);
  useEffect(() => { setScannedInv(null); }, [orderId]);
  const verifyInvoice = async (file?: File) => {
    if (!file) return;
    setInvBusy(true);
    try {
      const res = await scanInvoiceFile(file);
      if (!res.ok || !res.result) {
        toast('warning', 'Invoice unclear', res.error || 'Try a clearer photo of the tax invoice.');
      } else {
        setScannedInv(res.result as Row);
        toast('success', 'Invoice scanned', `${res.result.brand || d?.brand || ''} ${res.result.invoice_no ? `· #${res.result.invoice_no}` : ''}`.trim());
      }
    } catch (e) {
      toastError(e, 'Could not scan invoice');
    } finally {
      setInvBusy(false);
      if (invRef.current) invRef.current.value = '';
    }
  };
  const d = data?.device as Row | undefined;
  const h = d?.health as Row | undefined;
  const w = data?.warranty as Row | undefined;

  const buy = async () => {
    if (!buying || !d) return;
    setBusy(true);
    try {
      await api.post('/me/warranty/extend', { orderId: d.order_id, offerId: buying.offer_id, confirm: true });
      toast('success', 'Warranty extended', `${buying.partner}: +${buying.extension_months} months on ${d.nickname}.`);
      setBuying(null);
      void reload(true);
      onChanged();
    } catch (e) {
      toastError(e, 'Purchase failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Drawer open={Boolean(orderId)} onClose={onClose} title={d ? String(d.nickname) : 'Device'} subtitle={d ? `${d.brand} · ${d.appliance_type} · ${d.model_number}` : ''}>
      {loading || !d || !h ? <div className="grid h-40 place-items-center"><Spinner className="h-6 w-6" /></div> : (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center gap-4">
            <div className={`grid h-16 w-16 place-items-center rounded-2xl bg-gradient-to-br ${tintFor(String(d.category))}`}><ApplianceIcon name={String(d.icon)} className="h-8 w-8" /></div>
            <div className="min-w-0 flex-1 text-sm">
              <div className="text-slate-600">Serial <span className="font-mono text-slate-800">{d.serial_number}</span></div>
              <div className="text-slate-600">Bought {fmtDate(d.purchase_date)} · {d.retailer} · {inr(d.purchase_price_inr)}</div>
              <div className="mt-1 flex flex-wrap gap-1">{d.authorised_network ? <Badge tone="emerald">Brand service network</Badge> : <Badge tone="pink">FixNexus specialists only</Badge>}<Badge>{d.usage_level} use</Badge><Badge>{d.room}</Badge></div>
            </div>
            <HealthRing score={Number(h.score)} color={String(h.color)} size={84} stroke={8} label={String(h.band).replace('_', ' ')} />
          </div>

          <div className="grid gap-2 sm:grid-cols-3">
            <button className="btn-primary" onClick={() => navigate('assistant', '', { order: String(d.order_id), mode: 'voice' })}><Mic className="h-4 w-4" /> Fix with voice</button>
            <button className="btn-ghost" onClick={() => navigate('assistant', '', { order: String(d.order_id), mode: 'text' })}><Sparkles className="h-4 w-4" /> Chat about it</button>
            <button className="btn-ghost" onClick={() => navigate('help', '', { brand: String(d.brand), type: String(d.appliance_type) })}><BookOpenCheck className="h-4 w-4" /> Manual Q&A</button>
          </div>

          <section className="card-sub p-4">
            <div className="mb-2 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-semibold text-light-on-surface"><ShieldCheck className="h-4 w-4 text-light-success" /> Warranty</div>
              {((data?.registration as Row | null)?.warrantyBasis !== 'VERIFIED_INVOICE') && (
                <>
                  <input ref={invRef} type="file" accept="image/*,application/pdf" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) void verifyInvoice(f); }} />
                  <button type="button" className="btn-ghost btn-sm" disabled={invBusy} onClick={() => invRef.current?.click()}>
                    {invBusy ? <Spinner className="h-3.5 w-3.5" /> : <Upload className="h-3.5 w-3.5" />} Verify with invoice
                  </button>
                </>
              )}
            </div>
            <WarrantyBar d={d} />
            {Boolean((data?.registration as Row | null)) && (
              <div className="mt-2"><Badge tone={(data?.registration as Row).warrantyBasis === 'VERIFIED_INVOICE' ? 'emerald' : (data?.registration as Row).warrantyBasis === 'PROVISIONAL' ? 'amber' : 'slate'}>
                {(data?.registration as Row).warrantyBasis === 'VERIFIED_INVOICE' ? 'Invoice verified' : (data?.registration as Row).warrantyBasis === 'PROVISIONAL' ? 'Invoice under review' : 'Warranty not verified'}
              </Badge></div>
            )}
            <p className="mt-2 text-xs text-light-on-surface-variant">{w?.reason}</p>
            {scannedInv && (
              <div className="mt-3 rounded-[10px] border border-light-success/30 bg-light-success-container/50 p-3 text-xs text-light-on-success-container">
                <div className="font-semibold">Invoice read by Gemini Vision</div>
                <div className="mt-1">
                  {String(scannedInv.brand || d.brand)} {String(scannedInv.model_number || d.model_number || '')}
                  {scannedInv.invoice_no ? ` · Invoice #${String(scannedInv.invoice_no)}` : ''}
                  {scannedInv.purchase_date ? ` · Purchased ${fmtDate(scannedInv.purchase_date)}` : ''}
                  {scannedInv.seller ? ` · ${String(scannedInv.seller)}` : ''}
                </div>
              </div>
            )}
          </section>

          <section className="card-sub p-4">
            <div className="mb-3 text-sm font-semibold text-slate-900">Why {h.score}/100?</div>
            <ul className="space-y-2">
              {(h.factors as Row[]).map((f) => (
                <li key={f.label} className="flex items-center gap-3 text-sm">
                  <span className={`w-12 shrink-0 text-right font-mono text-xs ${Number(f.impact) < 0 ? 'text-rose-700' : 'text-emerald-700'}`}>{Number(f.impact) > 0 ? '+' : ''}{f.impact}</span>
                  <div className="min-w-0 flex-1"><div className="text-slate-800">{f.label}</div><div className="text-xs text-slate-500">{f.detail}</div></div>
                </li>
              ))}
            </ul>
            {(h.recommendations as string[]).length > 0 && (
              <div className="mt-3 space-y-1.5 border-t border-slate-900/5 pt-3">
                {(h.recommendations as string[]).map((r) => <div key={r} className="flex gap-2 text-xs text-cyan-800"><CircleCheck className="h-3.5 w-3.5 shrink-0" />{r}</div>)}
              </div>
            )}
          </section>

          {(data!.offers as Row[]).length > 0 && Number(d.warranty_days_left) <= 120 && !d.extended_warranty_provider && (
            <section>
              <div className="mb-2 flex items-center gap-2 text-sm font-semibold text-slate-900"><ShieldPlus className="h-4 w-4 text-violet-700" /> Extend protection</div>
              <div className="grid gap-2 sm:grid-cols-3">
                {(data!.offers as Row[]).map((o) => (
                  <div key={o.offer_id} className="card-sub flex flex-col p-3">
                    <div className="text-sm font-semibold text-slate-900">{o.partner}</div>
                    <div className="text-xs text-slate-600">+{o.extension_months} months · claims to {inr(o.claim_limit_inr)}</div>
                    <div className="mt-1 flex items-center gap-1 text-xs text-amber-700"><Star className="h-3 w-3 fill-current" />{o.rating}</div>
                    <div className="mt-auto flex items-center justify-between pt-2"><span className="font-display font-bold text-slate-900">{inr(o.price_inr)}</span><button className="btn-primary btn-sm" onClick={() => setBuying(o)}>Add</button></div>
                  </div>
                ))}
              </div>
            </section>
          )}

          <section>
            <div className="mb-2 flex items-center gap-2 text-sm font-semibold text-slate-900"><FileText className="h-4 w-4 text-cyan-700" /> Manuals & guides</div>
            <ul className="space-y-1.5">
              {(data!.manuals as Row[]).map((m) => (
                <li key={m.doc_id} className="card-sub flex items-center gap-3 p-2.5 text-sm">
                  <FileText className="h-4 w-4 text-slate-600" />
                  <div className="min-w-0 flex-1"><div className="truncate text-slate-800">{m.title}</div><div className="font-mono text-[10px] text-slate-500">{m.doc_id} · {m.pages} pages{m.brand === 'FixNexus Universal' ? ' · universal guide' : ''}</div></div>
                </li>
              ))}
            </ul>
          </section>

          {(data!.commonFaults as Row[]).length > 0 && (
            <section>
              <div className="mb-2 flex items-center gap-2 text-sm font-semibold text-slate-900"><Wrench className="h-4 w-4 text-amber-700" /> Common faults for this model family</div>
              <div className="flex flex-wrap gap-1.5">
                {(data!.commonFaults as Row[]).map((f) => (
                  <button key={f.code} onClick={() => navigate('help', '', { q: `${d.brand} ${d.appliance_type} ${f.code} ${f.symptom}` })} className={`chip ${f.safety_critical ? 'border-rose-400/30 bg-rose-500/10 text-rose-800' : f.self_fixable ? 'border-emerald-400/30 bg-emerald-500/10 text-emerald-800' : 'border-slate-900/10 bg-slate-900/5 text-slate-700'}`} title={String(f.symptom)}>
                    {f.safety_critical ? <TriangleAlert className="h-3 w-3" /> : null}<span className="font-mono">{f.code}</span>
                  </button>
                ))}
              </div>
              <p className="mt-1.5 text-[11px] text-slate-500">Green: safe to try yourself · Red: safety, a specialist handles it.</p>
            </section>
          )}

          <section>
            <div className="mb-2 text-sm font-semibold text-slate-900">Service history</div>
            {(data!.tickets as Row[]).length === 0 ? <p className="text-sm text-slate-500">No repairs yet.</p> : (
              <ol className="relative space-y-3 border-l border-slate-900/10 pl-4">
                {(data!.tickets as Row[]).map((t) => (
                  <li key={t.ticket_id} className="relative">
                    <span className="absolute -left-[21px] top-1.5 h-2.5 w-2.5 rounded-full bg-cyan-400" />
                    <button className="text-left" onClick={() => navigate('tickets', String(t.ticket_id))}>
                      <div className="flex items-center gap-2"><span className="font-mono text-xs text-slate-600">{t.ticket_id}</span><StatusPill status={String(t.status)} /></div>
                      <div className="text-sm text-slate-800">{t.issue_summary}</div>
                      <div className="text-xs text-slate-500">{timeAgo(t.created_at)} · {t.provider_type === 'AUTHORISED' ? 'Brand service' : 'FixNexus'} · {Number(t.final_price_inr) === 0 ? 'Free (warranty)' : inr(t.final_price_inr)}</div>
                    </button>
                  </li>
                ))}
              </ol>
            )}
          </section>
        </div>
      )}
      <Modal open={Boolean(buying)} onClose={() => setBuying(null)} title="Confirm extended warranty" icon={<ShieldPlus className="h-5 w-5" />}>
        {buying && d && (
          <div className="space-y-3 text-sm">
            <p className="text-slate-700">Add <b className="text-slate-900">{buying.partner}</b> to <b className="text-slate-900">{d.nickname}</b>: +{buying.extension_months} months, claims up to {inr(buying.claim_limit_inr)}.</p>
            <ul className="space-y-1 text-xs text-slate-600">{(JSON.parse(String(buying.coverage_json || '[]')) as string[]).map((c) => <li key={c} className="flex gap-2"><CircleCheck className="h-3.5 w-3.5 text-emerald-700" />{c}</li>)}</ul>
            <div className="flex items-center justify-between rounded-xl bg-slate-900/5 p-3"><span>Total (demo, no payment taken)</span><span className="font-display text-lg font-bold text-slate-900">{inr(buying.price_inr)}</span></div>
            <div className="flex justify-end gap-2"><button className="btn-ghost" onClick={() => setBuying(null)}>Cancel</button><button className="btn-primary" onClick={buy} disabled={busy}>{busy ? <Spinner /> : <ShieldPlus className="h-4 w-4" />} Confirm</button></div>
          </div>
        )}
      </Modal>
    </Drawer>
  );
}

export { AddDeviceModal } from './AddDeviceWizard';

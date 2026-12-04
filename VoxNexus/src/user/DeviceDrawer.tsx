import { motion } from 'framer-motion';
import { BookOpenCheck, CircleCheck, FileText, Mic, ReceiptText, ScanLine, ShieldCheck, ShieldPlus, Sparkles, Star, TriangleAlert, Upload, Wrench } from 'lucide-react';
import { useRef, useState } from 'react';
import { api, fileToDataUrl, shrinkImage } from '../lib/api';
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
            <button className="btn-primary" onClick={() => navigate('assistant', '', { order: String(d.order_id), mode: 'voice', start: '1' })}><Mic className="h-4 w-4" /> Fix with voice</button>
            <button className="btn-ghost" onClick={() => navigate('assistant', '', { order: String(d.order_id), mode: 'text' })}><Sparkles className="h-4 w-4" /> Chat about it</button>
            <button className="btn-ghost" onClick={() => navigate('help', '', { brand: String(d.brand), type: String(d.appliance_type) })}><BookOpenCheck className="h-4 w-4" /> Manual Q&A</button>
          </div>

          <section className="card-sub p-4">
            <div className="mb-2 flex items-center gap-2 text-sm font-semibold text-slate-900"><ShieldCheck className="h-4 w-4 text-emerald-700" /> Warranty</div>
            <WarrantyBar d={d} />
            <p className="mt-2 text-xs text-slate-600">{w?.reason}</p>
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

export function AddDeviceModal({ open, onClose, onAdded }: { open: boolean; onClose: () => void; onAdded: () => void }) {
  const meta = useApp((s) => s.meta);
  const fileRef = useRef<HTMLInputElement>(null);
  const [f, setF] = useState({ brand: '', applianceType: '', modelNumber: '', serialNumber: '', purchaseDate: '', purchasePrice: '', nickname: '', room: 'Living room' });
  const [busy, setBusy] = useState<'scan' | 'save' | null>(null);
  const scan = async (file?: File) => {
    if (!file) return;
    setBusy('scan');
    try {
      let url = await fileToDataUrl(file);
      if (file.type.startsWith('image/')) url = await shrinkImage(url, 1600);
      const out = await api.post<{ result: Row }>('/me/devices/scan-invoice', { dataUrl: url });
      const r = out.result;
      setF((x) => ({ ...x, brand: r.brand || x.brand, applianceType: meta?.applianceTypes.find((t) => t.name.toLowerCase().includes(String(r.appliance_type || '').toLowerCase().split(' ')[0]))?.name || x.applianceType, modelNumber: r.model_number || x.modelNumber, serialNumber: r.serial_number || x.serialNumber, purchaseDate: r.purchase_date || x.purchaseDate, purchasePrice: String(r.price_inr || r.purchase_price_inr || x.purchasePrice) }));
      toast('success', 'Invoice read', 'Check the details below, then save.');
    } catch (e) {
      toastError(e, 'Invoice scan');
    } finally {
      setBusy(null);
    }
  };
  const save = async () => {
    setBusy('save');
    try {
      await api.post('/me/devices', { ...f, purchasePrice: f.purchasePrice ? Number(f.purchasePrice) : undefined, source: 'SELF_ADDED' });
      toast('success', 'Device added', 'Warranty and health tracking are on.');
      setF({ brand: '', applianceType: '', modelNumber: '', serialNumber: '', purchaseDate: '', purchasePrice: '', nickname: '', room: 'Living room' });
      onAdded();
    } catch (e) {
      toastError(e, 'Could not add device');
    } finally {
      setBusy(null);
    }
  };
  return (
    <Modal open={open} onClose={onClose} title="Add a device" subtitle="Scan the invoice or fill it in. Warranty end date is worked out from the brand policy." icon={<ReceiptText className="h-5 w-5" />} width="max-w-2xl">
      <button onClick={() => fileRef.current?.click()} disabled={busy === 'scan'} className="mb-4 flex w-full items-center gap-3 rounded-2xl border border-dashed border-cyan-400/30 bg-cyan-400/[0.05] p-4 text-left hover:bg-cyan-400/10">
        <div className="grid h-10 w-10 place-items-center rounded-xl bg-cyan-400/15 text-cyan-700">{busy === 'scan' ? <Spinner /> : <ScanLine className="h-5 w-5" />}</div>
        <div><div className="text-sm font-semibold text-slate-900">Scan invoice with Gemini</div><div className="text-xs text-slate-600">Photo or PDF. Brand, model, serial, date and price are filled for you.</div></div>
        <Upload className="ml-auto h-4 w-4 text-slate-600" />
      </button>
      <input ref={fileRef} type="file" accept="image/*,application/pdf" capture="environment" className="hidden" onChange={(e) => scan(e.target.files?.[0])} />
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Brand"><input className="input" list="brands" value={f.brand} onChange={(e) => setF({ ...f, brand: e.target.value })} placeholder="e.g. Daikin" /></Field>
        <datalist id="brands">{meta?.brands.map((b) => <option key={b.name} value={b.name} />)}</datalist>
        <Field label="Device type">
          <select className="input" value={f.applianceType} onChange={(e) => setF({ ...f, applianceType: e.target.value })}>
            <option value="">Choose…</option>
            {Array.from(new Set(meta?.applianceTypes.map((t) => t.category))).map((c) => <optgroup key={c} label={c}>{meta?.applianceTypes.filter((t) => t.category === c).map((t) => <option key={t.name}>{t.name}</option>)}</optgroup>)}
          </select>
        </Field>
        <Field label="Model number"><input className="input" value={f.modelNumber} onChange={(e) => setF({ ...f, modelNumber: e.target.value })} /></Field>
        <Field label="Serial number"><input className="input" value={f.serialNumber} onChange={(e) => setF({ ...f, serialNumber: e.target.value })} /></Field>
        <Field label="Purchase date"><input className="input" type="date" value={f.purchaseDate} onChange={(e) => setF({ ...f, purchaseDate: e.target.value })} /></Field>
        <Field label="Price paid (₹)"><input className="input" inputMode="numeric" value={f.purchasePrice} onChange={(e) => setF({ ...f, purchasePrice: e.target.value.replace(/[^0-9]/g, '') })} /></Field>
        <Field label="Nickname"><input className="input" value={f.nickname} onChange={(e) => setF({ ...f, nickname: e.target.value })} placeholder="Kitchen fridge" /></Field>
        <Field label="Room"><input className="input" value={f.room} onChange={(e) => setF({ ...f, room: e.target.value })} /></Field>
      </div>
      <div className="mt-5 flex justify-end gap-2"><button className="btn-ghost" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={!f.brand || !f.applianceType || Boolean(busy)} onClick={save}>{busy === 'save' ? <Spinner /> : <motion.span><CircleCheck className="h-4 w-4" /></motion.span>} Save device</button></div>
    </Modal>
  );
}

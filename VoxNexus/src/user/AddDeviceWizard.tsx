import { Camera, CircleCheck, FileText, Keyboard, RefreshCw, ReceiptText, ScanLine, ShieldAlert, ShieldCheck, ShieldQuestion, TriangleAlert, Upload, Wallet } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { api, fileToDataUrl, shrinkImage } from '../lib/api';
import { fmtDate, inr } from '../lib/format';
import type { Row } from '../lib/types';
import { toast, toastError, useApp } from '../store/app';
import { Badge, Field, Modal, Spinner } from '../components/ui';

type Step = 'start' | 'confirm' | 'invoice' | 'result' | 'done';
const STEPS: Array<[Step, string]> = [['start', 'Scan'], ['confirm', 'Confirm'], ['invoice', 'Invoice'], ['result', 'Check'], ['done', 'Wallet']];

const CHECK_STYLE: Record<string, string> = { pass: 'text-emerald-700 bg-emerald-50', warn: 'text-amber-700 bg-amber-50', fail: 'text-rose-700 bg-rose-50', info: 'text-slate-600 bg-slate-100' };
const CHECK_ICON: Record<string, string> = { pass: '✓', warn: '!', fail: '✕', info: 'i' };

/** Guided add-device flow: scan or describe -> confirm exact product -> upload invoice -> authenticity check -> wallet. */
export function AddDeviceModal({ open, onClose, onAdded, start }: { open: boolean; onClose: () => void; onAdded: () => void; start?: 'camera' | 'describe' }) {
  const meta = useApp((s) => s.meta);
  const [step, setStep] = useState<Step>('start');
  const [busy, setBusy] = useState<string | null>(null);
  const [cam, setCam] = useState(false);
  const [camError, setCamError] = useState('');
  const [desc, setDesc] = useState('');
  const [draft, setDraft] = useState<{ id: string; detected: Row } | null>(null);
  const [f, setF] = useState({ brand: '', applianceType: '', modelNumber: '', variant: '', serialNumber: '' });
  const [sure, setSure] = useState(false);
  const [assess, setAssess] = useState<Row | null>(null);
  const [ack, setAck] = useState(false);
  const [extra, setExtra] = useState({ nickname: '', room: 'Living room', purchaseDate: '' });
  const [done, setDone] = useState<Row | null>(null);
  const [invoiceError, setInvoiceError] = useState('');
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const photoRef = useRef<HTMLInputElement>(null);
  const invoiceRef = useRef<HTMLInputElement>(null);

  const stopCam = () => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    setCam(false);
  };
  const reset = () => {
    stopCam();
    setStep('start'); setBusy(null); setDesc(''); setDraft(null); setF({ brand: '', applianceType: '', modelNumber: '', variant: '', serialNumber: '' }); setSure(false); setAssess(null); setAck(false);
    setExtra({ nickname: '', room: 'Living room', purchaseDate: '' }); setDone(null); setInvoiceError(''); setCamError('');
  };
  useEffect(() => { if (open && start === 'camera') void startCamera(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [open, start]);
  useEffect(() => { if (!open) reset(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [open]);
  useEffect(() => () => stopCam(), []);

  const close = () => {
    if (draft && step !== 'done') api.del(`/me/devices/register/${draft.id}`).catch(() => undefined);
    onClose();
  };

  const startCamera = async () => {
    setCamError('');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } } });
      streamRef.current = stream;
      setCam(true);
      requestAnimationFrame(() => { if (videoRef.current) { videoRef.current.srcObject = stream; void videoRef.current.play().catch(() => undefined); } });
    } catch {
      setCamError('Camera is not available here. Upload a photo of the sticker instead, or describe the product.');
    }
  };
  const capture = async () => {
    const v = videoRef.current;
    if (!v || !v.videoWidth) return;
    const c = document.createElement('canvas');
    c.width = v.videoWidth; c.height = v.videoHeight;
    c.getContext('2d')!.drawImage(v, 0, 0);
    stopCam();
    await identify({ dataUrl: await shrinkImage(c.toDataURL('image/jpeg', 0.9), 1600) });
  };
  const fromFile = async (file?: File) => {
    if (!file) return;
    await identify({ dataUrl: await shrinkImage(await fileToDataUrl(file), 1600) });
  };

  const identify = async (body: { dataUrl?: string; description?: string }) => {
    setBusy('identify');
    try {
      const out = await api.post<Row>('/me/devices/register/identify', body);
      if (!out.ok) { toast('error', 'Could not identify', String(out.error || 'Try describing the product.')); return; }
      const d = out.detected as Row;
      setDraft({ id: String(out.draftId), detected: d });
      setF({ brand: String(d.brand || ''), applianceType: String(d.applianceType || ''), modelNumber: String(d.modelNumber || ''), variant: '', serialNumber: String(d.serialNumber || '') });
      setSure(Number(d.confidence || 0) >= 0.9 && Boolean(d.exactModelMatch));
      setStep('confirm');
    } catch (e) {
      toastError(e, 'Could not identify the product');
    } finally {
      setBusy(null);
    }
  };

  const confirm = async () => {
    if (!draft) return;
    setBusy('confirm');
    try {
      await api.post(`/me/devices/register/${draft.id}/confirm`, { ...f, confirmed: true });
      setStep('invoice');
    } catch (e) {
      toastError(e, 'Could not confirm');
    } finally {
      setBusy(null);
    }
  };

  const checkInvoice = async (file?: File) => {
    if (!file || !draft) return;
    setBusy('invoice'); setInvoiceError('');
    try {
      let url = await fileToDataUrl(file);
      if (file.type.startsWith('image/')) url = await shrinkImage(url, 1800);
      const out = await api.post<Row>(`/me/devices/register/${draft.id}/invoice`, { dataUrl: url });
      if (!out.ok) { setInvoiceError(String(out.error || 'Could not read the invoice.')); return; }
      setAssess(out);
      setAck(false);
      setStep('result');
    } catch (e) {
      setInvoiceError(e instanceof Error ? e.message : 'Could not check the invoice.');
    } finally {
      setBusy(null);
    }
  };

  const [commitError, setCommitError] = useState('');
  const commit = async (path: 'INVOICE' | 'WITHOUT_INVOICE') => {
    if (!draft) return;
    setBusy('commit');
    setCommitError('');
    try {
      const out = await api.post<Row>(`/me/devices/register/${draft.id}/commit`, { confirmed: true, path, acknowledgeReview: ack, nickname: extra.nickname || undefined, room: extra.room || undefined, purchaseDate: path === 'WITHOUT_INVOICE' && extra.purchaseDate ? extra.purchaseDate : undefined });
      setDone(out);
      setStep('done');
      onAdded();
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Could not add the device';
      setCommitError(msg);
      toastError(e, 'Could not add the device');
    } finally {
      setBusy(null);
    }
  };

  const idx = STEPS.findIndex(([k]) => k === step);
  const d = draft?.detected;
  const conf = Math.round(Number(d?.confidence || 0) * 100);
  const verdict = String(assess?.verdict || '');
  const w = assess?.warranty as Row | null | undefined;
  const life = assess?.life as Row | null | undefined;
  const checks = (assess?.checks as Row[]) || [];
  const variants = ((d?.variants as Row[]) || []).filter((v) => v.modelNumber);

  return (
    <Modal open={open} onClose={close} title="Add a new device" subtitle="Scan the sticker, confirm the product, then verify the invoice to unlock warranty and product-life tracking." icon={<ScanLine className="h-5 w-5" />} width="max-w-2xl">
      <ol className="mb-5 flex items-center gap-1.5 text-[11px]">
        {STEPS.map(([k, label], i) => (
          <li key={k} className={`flex flex-1 items-center gap-1.5 ${i <= idx ? 'text-teal-800' : 'text-slate-500'}`}>
            <span className={`grid h-5 w-5 shrink-0 place-items-center rounded-full text-[10px] font-bold ${i < idx ? 'bg-teal-600 text-white' : i === idx ? 'bg-teal-100 text-teal-800 ring-2 ring-teal-500/40' : 'bg-slate-200 text-slate-600'}`}>{i < idx ? '✓' : i + 1}</span>
            <span className="hidden font-medium sm:inline">{label}</span>
            {i < STEPS.length - 1 && <span className="h-px flex-1 bg-slate-300" />}
          </li>
        ))}
      </ol>

      {step === 'start' && (
        <div className="space-y-3">
          {cam ? (
            <div className="overflow-hidden rounded-2xl border border-slate-300 bg-black">
              <div className="relative">
                <video ref={videoRef} playsInline muted className="aspect-video w-full object-cover" />
                <div className="pointer-events-none absolute inset-6 rounded-xl border-2 border-dashed border-white/70" />
                <div className="absolute inset-x-0 bottom-2 text-center text-xs text-white/90">Frame the rating sticker or the product label</div>
              </div>
              <div className="flex gap-2 bg-slate-900 p-3"><button className="btn-primary flex-1" onClick={capture} disabled={busy === 'identify'}>{busy === 'identify' ? <Spinner /> : <Camera className="h-4 w-4" />} Capture</button><button className="btn-ghost" onClick={stopCam}>Cancel</button></div>
            </div>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2">
              <button onClick={startCamera} disabled={busy === 'identify'} className="flex items-center gap-3 rounded-2xl border border-teal-500/30 bg-teal-50 p-4 text-left hover:bg-teal-100/70">
                <div className="grid h-11 w-11 place-items-center rounded-xl bg-teal-600 text-white">{busy === 'identify' ? <Spinner /> : <Camera className="h-5 w-5" />}</div>
                <div><div className="text-sm font-semibold text-slate-900">Open camera</div><div className="text-xs text-slate-600">Point at the sticker or product label</div></div>
              </button>
              <button onClick={() => photoRef.current?.click()} disabled={busy === 'identify'} className="flex items-center gap-3 rounded-2xl border border-dashed border-slate-300 bg-white p-4 text-left hover:bg-slate-50">
                <div className="grid h-11 w-11 place-items-center rounded-xl bg-slate-100 text-slate-700"><Upload className="h-5 w-5" /></div>
                <div><div className="text-sm font-semibold text-slate-900">Upload a photo</div><div className="text-xs text-slate-600">From your gallery or files</div></div>
              </button>
            </div>
          )}
          <input ref={photoRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => { void fromFile(e.target.files?.[0]); e.target.value = ''; }} />
          {camError && <p className="rounded-xl bg-amber-50 p-3 text-xs text-amber-800">{camError}</p>}
          <div className="flex items-center gap-3 text-[11px] uppercase tracking-wide text-slate-500"><span className="h-px flex-1 bg-slate-200" />or describe it<span className="h-px flex-1 bg-slate-200" /></div>
          <Field label="Product description" hint="Brand, type, size or model, for example “Daikin 1.5 ton inverter split AC FTKM50”.">
            <div className="flex gap-2"><input className="input" value={desc} onChange={(e) => setDesc(e.target.value)} placeholder="Brand, type, model…" onKeyDown={(e) => e.key === 'Enter' && desc.trim().length > 2 && identify({ description: desc })} /><button className="btn-primary shrink-0" disabled={desc.trim().length < 3 || busy === 'identify'} onClick={() => identify({ description: desc })}>{busy === 'identify' ? <Spinner /> : <Keyboard className="h-4 w-4" />} Find</button></div>
          </Field>
        </div>
      )}

      {step === 'confirm' && d && (
        <div className="space-y-4">
          <div className="rounded-2xl border border-teal-500/25 bg-teal-50/60 p-4">
            <div className="flex flex-wrap items-center gap-2"><span className="text-xs font-semibold uppercase tracking-wide text-teal-800">We detected</span><Badge tone={conf >= 70 ? 'emerald' : 'amber'}>{conf}% confident</Badge>{Boolean(d.exactModelMatch) && <Badge tone="cyan">Model found in catalogue</Badge>}</div>
            <div className="mt-1 font-display text-xl font-semibold text-slate-900">{f.brand || 'Unknown brand'} · {f.applianceType || 'Unknown type'}</div>
            <div className="text-sm text-slate-700">{f.modelNumber ? `Model ${f.modelNumber}` : 'Model not detected'}{f.serialNumber ? ` · Serial ${f.serialNumber}` : ''}</div>
            {Boolean(d.notAppliance) && <p className="mt-2 text-xs text-amber-800">This photo may not show an appliance label. Check the details below.</p>}
            {Boolean(d.qualityTip) && <p className="mt-2 flex items-center gap-1 text-xs text-amber-800"><TriangleAlert className="h-3.5 w-3.5" /> {String(d.qualityTip)}</p>}
            {Boolean(d.unlistedModel) && <p className="mt-2 text-xs text-slate-600">This model is not in our catalogue yet. You can still add it; manuals fall back to the brand and type.</p>}
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Brand"><input className="input" list="fx-brands" value={f.brand} onChange={(e) => setF({ ...f, brand: e.target.value })} /></Field>
            <datalist id="fx-brands">{meta?.brands.map((b) => <option key={b.name} value={b.name} />)}</datalist>
            <Field label="Product type">
              <select className="input" value={f.applianceType} onChange={(e) => setF({ ...f, applianceType: e.target.value })}>
                <option value="">Choose…</option>
                {Array.from(new Set(meta?.applianceTypes.map((t) => t.category))).map((c) => <optgroup key={c} label={c}>{meta?.applianceTypes.filter((t) => t.category === c).map((t) => <option key={t.name}>{t.name}</option>)}</optgroup>)}
              </select>
            </Field>
            <Field label="Model number"><input className="input" value={f.modelNumber} onChange={(e) => setF({ ...f, modelNumber: e.target.value })} /></Field>
            <Field label="Serial number (optional)"><input className="input" value={f.serialNumber} onChange={(e) => setF({ ...f, serialNumber: e.target.value })} /></Field>
          </div>
          {variants.length > 0 && (
            <Field label="Variant" hint="Pick the closest one if the model above is not exact.">
              <select className="input" value={f.variant ? f.variant + '|' + f.modelNumber : ''} onChange={(e) => { const [series, model] = e.target.value.split('|'); if (model) setF({ ...f, variant: series, modelNumber: model }); else setF({ ...f, variant: '' }); }}>
                <option value="">Not sure</option>
                {variants.map((v) => <option key={String(v.modelNumber)} value={`${v.series}|${v.modelNumber}`}>{String(v.series)} · {String(v.modelNumber)}{v.mrpInr ? ` · ₹${inr(Number(v.mrpInr)).replace('₹', '')}` : ''}</option>)}
              </select>
            </Field>
          )}
          <label className="flex items-start gap-2 rounded-xl bg-slate-50 p-3 text-sm text-slate-800"><input type="checkbox" className="mt-0.5 h-4 w-4" checked={sure} onChange={(e) => setSure(e.target.checked)} /> Yes, this is the exact product I own: {f.brand || '—'} {f.applianceType || '—'}{f.modelNumber ? ` ${f.modelNumber}` : ''}.</label>
          <div className="flex justify-between gap-2"><button className="btn-ghost" onClick={() => { if (draft) api.del(`/me/devices/register/${draft.id}`).catch(() => undefined); setDraft(null); setStep('start'); }}><RefreshCw className="h-4 w-4" /> Scan again</button><button className="btn-primary" disabled={!sure || !f.brand || !f.applianceType || Boolean(busy)} onClick={confirm}>{busy === 'confirm' ? <Spinner /> : <CircleCheck className="h-4 w-4" />} Confirm product</button></div>
        </div>
      )}

      {step === 'invoice' && (
        <div className="space-y-4">
          <div className="rounded-2xl bg-slate-50 p-4 text-sm text-slate-700"><b className="text-slate-900">Upload the purchase invoice</b> to read your warranty and expected product life, and to mark the warranty as verified. We check the bill for edits, mismatched totals, reused files and AI-made documents.</div>
          <button onClick={() => invoiceRef.current?.click()} disabled={busy === 'invoice'} className="flex w-full items-center gap-3 rounded-2xl border border-dashed border-cyan-500/40 bg-cyan-50/60 p-4 text-left hover:bg-cyan-50">
            <div className="grid h-11 w-11 place-items-center rounded-xl bg-cyan-600 text-white">{busy === 'invoice' ? <Spinner /> : <ReceiptText className="h-5 w-5" />}</div>
            <div><div className="text-sm font-semibold text-slate-900">{busy === 'invoice' ? 'Reading and checking the invoice…' : 'Upload invoice (photo or PDF)'}</div><div className="text-xs text-slate-600">Original or a clear scan works best. Takes a few seconds.</div></div>
          </button>
          <input ref={invoiceRef} type="file" accept="image/*,application/pdf" capture="environment" className="hidden" onChange={(e) => { void checkInvoice(e.target.files?.[0]); e.target.value = ''; }} />
          {invoiceError && <p className="rounded-xl bg-rose-50 p-3 text-sm text-rose-800">{invoiceError}</p>}
          <div className="rounded-xl border border-slate-200 p-3">
            <div className="text-xs font-semibold text-slate-900">No invoice handy?</div>
            <p className="mt-0.5 text-xs text-slate-600">You can add the device now. Warranty stays “not verified” and free brand visits are off until you upload the bill.</p>
            <div className="mt-2 grid gap-2 sm:grid-cols-3"><input className="input" placeholder="Nickname" value={extra.nickname} onChange={(e) => setExtra({ ...extra, nickname: e.target.value })} /><input className="input" placeholder="Room" value={extra.room} onChange={(e) => setExtra({ ...extra, room: e.target.value })} /><input className="input" type="date" max={new Date().toISOString().slice(0, 10)} value={extra.purchaseDate} onChange={(e) => setExtra({ ...extra, purchaseDate: e.target.value })} /></div>
            <button className="btn-ghost mt-2" disabled={Boolean(busy)} onClick={() => commit('WITHOUT_INVOICE')}>{busy === 'commit' ? <Spinner /> : <Wallet className="h-4 w-4" />} Add without invoice</button>
          </div>
        </div>
      )}

      {step === 'result' && assess && (
        <div className="space-y-4">
          <div className={`flex items-start gap-3 rounded-2xl p-4 ${verdict === 'VERIFIED' ? 'bg-emerald-50' : verdict === 'REVIEW' ? 'bg-amber-50' : 'bg-rose-50'}`}>
            {verdict === 'VERIFIED' ? <ShieldCheck className="h-6 w-6 shrink-0 text-emerald-700" /> : verdict === 'REVIEW' ? <ShieldQuestion className="h-6 w-6 shrink-0 text-amber-700" /> : <ShieldAlert className="h-6 w-6 shrink-0 text-rose-700" />}
            <div className="min-w-0"><div className="font-display text-base font-semibold text-slate-900">{verdict === 'VERIFIED' ? 'Invoice verified' : verdict === 'REVIEW' ? 'Needs a quick review' : 'Invoice not accepted'}<span className="ml-2 text-xs font-normal text-slate-600">risk score {String(assess.riskScore)}/100</span></div><p className="text-sm text-slate-700">{String(assess.message)}</p></div>
          </div>
          {w && (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <Tile label="Purchased" value={fmtDate(String((assess.extracted as Row).purchase_date))} />
              <Tile label="Warranty ends" value={fmtDate(String(w.warrantyEndDate))} sub={Number(w.daysLeft) >= 0 ? `${w.daysLeft} days left` : 'Expired'} />
              <Tile label="Product life" value={life ? `${Math.round(Number(life.remainingMonths) / 12 * 10) / 10} yrs left` : '—'} sub={life ? `${life.band} · ${life.usedPercent}% used` : undefined} />
              <Tile label="Next service" value={life ? fmtDate(String(life.nextServiceDue)) : '—'} />
            </div>
          )}
          <details className="rounded-xl border border-slate-200 p-3" open={verdict !== 'VERIFIED'}>
            <summary className="cursor-pointer text-sm font-semibold text-slate-900"><FileText className="mr-1 inline h-4 w-4" /> What we checked ({checks.length})</summary>
            <ul className="mt-2 space-y-1.5">{checks.map((c) => <li key={String(c.id)} className="flex gap-2 text-xs"><span className={`mt-0.5 grid h-4 w-4 shrink-0 place-items-center rounded-full text-[10px] font-bold ${CHECK_STYLE[String(c.status)]}`}>{CHECK_ICON[String(c.status)]}</span><span><b className="text-slate-900">{String(c.label)}.</b> <span className="text-slate-700">{String(c.detail)}</span></span></li>)}</ul>
            <p className="mt-2 text-[11px] text-slate-500">These are automatic signals, not proof. Doubtful invoices are reviewed by our team, not accused.</p>
          </details>
          <div className="grid gap-2 sm:grid-cols-3"><input className="input" placeholder="Nickname (optional)" value={extra.nickname} onChange={(e) => setExtra({ ...extra, nickname: e.target.value })} /><input className="input" placeholder="Room" value={extra.room} onChange={(e) => setExtra({ ...extra, room: e.target.value })} /></div>
          {verdict === 'REVIEW' && <label className="flex items-start gap-2 rounded-xl bg-amber-50 p-3 text-sm text-amber-900"><input type="checkbox" className="mt-0.5 h-4 w-4" checked={ack} onChange={(e) => setAck(e.target.checked)} /> I understand my warranty stays pending, with no free brand visit, until FixNexus verifies the invoice.</label>}
          {commitError && <p role="alert" className="rounded-xl border border-rose-300 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-800">{commitError}</p>}
          <div className="flex flex-wrap justify-between gap-2">
            <button className="btn-ghost" onClick={() => { setAssess(null); setStep('invoice'); }}><Upload className="h-4 w-4" /> Upload another</button>
            <div className="flex gap-2">
              {verdict === 'REJECTED' && <button className="btn-ghost" disabled={Boolean(busy)} onClick={() => commit('WITHOUT_INVOICE')}>Add without invoice</button>}
              {Boolean(assess.canAddWithInvoice) && <button className="btn-primary" disabled={Boolean(busy) || (verdict === 'REVIEW' && !ack)} onClick={() => commit('INVOICE')}>{busy === 'commit' ? <Spinner /> : <Wallet className="h-4 w-4" />} Yes, add to my wallet</button>}
            </div>
          </div>
        </div>
      )}

      {step === 'done' && done && (
        <div className="space-y-4 py-2 text-center">
          <div className="mx-auto grid h-14 w-14 place-items-center rounded-full bg-emerald-100 text-emerald-700"><CircleCheck className="h-8 w-8" /></div>
          <div className="font-display text-lg font-semibold text-slate-900">Added to your wallet</div>
          <p className="mx-auto max-w-sm text-sm text-slate-700">{done.warrantyBasis === 'VERIFIED_INVOICE' ? 'Warranty is verified. Reminders and health tracking are on.' : done.warrantyBasis === 'PROVISIONAL' ? 'Our team will verify your invoice. Free brand visits unlock once it is approved.' : 'Upload the invoice from the device page any time to verify the warranty.'}</p>
          <div className="flex justify-center gap-2"><button className="btn-ghost" onClick={reset}>Add another</button><button className="btn-primary" onClick={onClose}>Done</button></div>
        </div>
      )}
    </Modal>
  );
}

function Tile({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return <div className="rounded-xl bg-slate-50 p-3"><div className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">{label}</div><div className="mt-0.5 text-sm font-semibold text-slate-900">{value}</div>{sub && <div className="text-[11px] text-slate-600">{sub}</div>}</div>;
}

export default AddDeviceModal;

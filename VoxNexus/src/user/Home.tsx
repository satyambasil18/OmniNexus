import { motion } from 'framer-motion';
import { ArrowRight, BellRing, BookOpenCheck, Camera, CircleAlert, CircleCheck, Gauge, Headset, IndianRupee, Mic, PhoneCall, Plus, ReceiptText, ScanLine, ShieldCheck, Sparkles, Ticket, Upload, Wallet } from 'lucide-react';
import { lazy, Suspense, useRef, useState } from 'react';
import { api, scanInvoiceFile } from '../lib/api';
import { fmtDate, HEALTH_COLOR, inr, timeAgo } from '../lib/format';
import { useData } from '../lib/hooks';
import { navigate } from '../lib/router';
import type { Row } from '../lib/types';
import { toast, toastError, useApp } from '../store/app';
import { ApplianceIcon, tintFor } from '../components/icons';
import { ErrorBoundary, Badge, Empty, HealthRing, Modal, SectionHeader, Skeleton, Spinner, Stat, StatusPill } from '../components/ui';
import FlowStrip, { FLOW_STEPS, type FlowStep } from '../components/FlowStrip';
import { GoogleOrb } from '../components/brand';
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
  const [adding, setAdding] = useState<false | 'camera' | 'describe'>(false);
  const invFileRef = useRef<HTMLInputElement>(null);
  const [invScanBusy, setInvScanBusy] = useState(false);
  const [invResult, setInvResult] = useState<Row | null>(null);
  const [invSaving, setInvSaving] = useState(false);
  const handleInvoiceFile = async (file?: File) => {
    if (!file) return;
    setInvScanBusy(true);
    try {
      const res = await scanInvoiceFile(file);
      if (!res.ok || !res.result) {
        toast('warning', 'Could not read invoice', res.error || 'Try scanning the appliance sticker or typing details manually.');
        setAdding('camera');
      } else {
        setInvResult(res.result as Row);
      }
    } catch (e) {
      toastError(e, 'Invoice upload failed');
    } finally {
      setInvScanBusy(false);
      if (invFileRef.current) invFileRef.current.value = '';
    }
  };
  const saveScannedInvoice = async () => {
    if (!invResult) return;
    setInvSaving(true);
    try {
      await api.post('/me/devices', {
        brand: String(invResult.brand || 'Appliance'),
        applianceType: String(invResult.appliance_type || 'Home Appliance'),
        modelNumber: invResult.model_number ? String(invResult.model_number) : undefined,
        serialNumber: invResult.serial_number ? String(invResult.serial_number) : undefined,
        purchaseDate: invResult.purchase_date ? String(invResult.purchase_date) : undefined,
        purchasePrice: invResult.price_inr ? Number(invResult.price_inr) : undefined,
        invoiceNo: invResult.invoice_no ? String(invResult.invoice_no) : undefined,
        source: 'invoice_scan',
      });
      toast('success', 'Device added from invoice', `${invResult.brand || ''} ${invResult.appliance_type || 'Device'}`.trim());
      setInvResult(null);
      void reload(true);
    } catch (e) {
      toastError(e, 'Could not save device');
    } finally {
      setInvSaving(false);
    }
  };
  const [dismissed, setDismissed] = useState<string[]>([]);
  const [filter, setFilter] = useState('ALL');
  const [pickedStep, setPickedStep] = useState<number | null>(null);

  if (loading && !data) return <div className="grid gap-4"><Skeleton className="h-28" /><div className="grid grid-cols-2 gap-4 md:grid-cols-4">{[1, 2, 3, 4].map((i) => <Skeleton key={i} className="h-24" />)}</div><Skeleton className="h-72" /></div>;
  if (!data) return null;
  const s = data.stats as Row;
  const devices = data.devices as Row[];
  const categories = Array.from(new Set(devices.map((d) => String(d.category))));
  const isExpiring = (d: Row) => Number(d.warranty_days_left) > 0 && Number(d.warranty_days_left) <= 90;
  const needsAttention = (d: Row) => Number(d.warranty_days_left) <= 0 || isExpiring(d) || Number((d.health as Row).score) < 65 || Boolean(d.open_ticket);
  const shown = devices.filter((d) => filter === 'ALL' || (filter === 'ATTN' ? needsAttention(d) : filter === 'WARR' ? Number(d.warranty_days_left) > 0 : filter === 'EXP' ? isExpiring(d) : d.category === filter));
  const alertKey = (a: Row) => `${a.kind}-${a.order_id}-${a.title}`;
  const topAlert = ((data.alerts as Row[]) || []).find((a) => !dismissed.includes(alertKey(a))) || null;
  const plan = data.plan as Row | null;
  const openTickets = (data.tickets as Row[]).filter((t) => !['RESOLVED', 'CLOSED', 'CANCELLED'].includes(String(t.status)));
  const homeStage = pickedStep ?? (openTickets.length ? 6 : devices.length ? 2 : 0);
  const activeStep = FLOW_STEPS[homeStage];
  const launchStep = (idx: number, step: FlowStep) => {
    setPickedStep(idx);
    if (step.key === 'show' || step.key === 'say' || step.key === 'understand') navigate('assistant', '', { mode: 'voice' });
    else if (step.key === 'ground') navigate('help');
    else if (step.key === 'decide' || step.key === 'book') navigate('assistant', '', { mode: 'text' });
    else if (step.key === 'track') navigate('tickets');
  };

  return (
    <div className="space-y-5">
      {/* Hero: navy AI stage + attention card */}
      <section className="grid items-stretch gap-5 lg:grid-cols-12">
        <div className="stage stage-grid flex flex-col items-center justify-between gap-6 p-6 shadow-md sm:flex-row lg:col-span-8">
          <div className="flex max-w-lg flex-col gap-3">
            <span className="inline-flex items-center gap-1.5 self-start rounded-full border border-stage-teal/40 bg-stage-surface px-2.5 py-1 text-xs font-semibold text-stage-teal"><span className="h-2 w-2 rounded-full bg-stage-teal" /> Gemini Live · {String(user.customer?.preferred_language || 'Auto')} ready</span>
            <h1 className="font-display text-3xl font-bold text-white">{greeting()}, {user.displayName.split(' ')[0]}</h1>
            <p className="text-sm text-stage-muted">Point your phone at an appliance or describe the sound or error code to get manual-grounded steps.</p>
            <div className="mt-1 flex flex-wrap items-center gap-2.5">
              <button className="btn bg-teal-600 text-white hover:bg-teal-500" onClick={() => navigate('assistant', '', { mode: 'voice' })}><span className="g-ring inline-grid h-5 w-5 place-items-center rounded-full p-[2px]"><span className="grid h-full w-full place-items-center rounded-full bg-stage-navy"><Mic className="h-2.5 w-2.5 text-white" /></span></span> Talk to FixNexus</button>
              <button className="btn border border-stage-border bg-stage-surface text-white hover:bg-stage-border" onClick={() => navigate('assistant', '', { mode: 'voice' })}><Camera className="h-4 w-4 text-stage-teal" /> Show the problem</button>
              <button className="btn border border-stage-border bg-stage-surface text-white hover:bg-stage-border" onClick={() => navigate('help')}><BookOpenCheck className="h-4 w-4 text-stage-indigo" /> Search manuals</button>
              <button className="btn border border-stage-border bg-stage-surface text-white hover:bg-stage-border" data-testid="add-device-hero" onClick={() => setAdding('camera')}><ScanLine className="h-4 w-4 text-emerald-300" /> Scan new device</button>
            </div>
            {plan && <div className="mt-1"><span className="inline-flex items-center gap-1.5 rounded-full border border-amber-400/40 bg-amber-400/10 px-2.5 py-1 text-[11px] font-semibold text-amber-200"><ShieldCheck className="h-3 w-3" /> {plan.plan_name} active · {plan.free_visits_per_year} free visits a year · {plan.priority_sla_hours}h priority SLA</span></div>}
          </div>
          <button type="button" onClick={() => navigate('assistant', '', { mode: 'voice' })} className="flex shrink-0 flex-col items-center gap-2" aria-label="Open voice assistant">
            <GoogleOrb size={120} state="idle"><Mic className="h-8 w-8" /></GoogleOrb>
            <span className="text-xs text-stage-muted">Tap mic to start</span>
          </button>
        </div>
        {topAlert ? (
          <div className="flex flex-col justify-between gap-3 rounded-[14px] border border-amber-500/40 bg-fx-amberSoft p-5 lg:col-span-4">
            <div className="flex items-start justify-between gap-2"><span className="inline-flex items-center gap-1.5 text-sm font-semibold text-amber-900"><BellRing className="h-4 w-4" /> {topAlert.severity === 'high' ? 'Needs attention' : 'Warranty ending soon'}</span><button className="text-xs font-semibold text-amber-900 hover:underline" onClick={() => setDismissed((d) => [...d, alertKey(topAlert)])}>Dismiss</button></div>
            <div><div className="font-display text-xl font-semibold text-fx-ink">{String(topAlert.title)}</div><p className="mt-1 text-sm text-fx-variant">{String(topAlert.body || 'Brand-authorised check-ups are free while the warranty is active.')}</p></div>
            <button className="btn bg-light-tertiary text-white hover:bg-amber-attention" onClick={() => navigate('assistant', '', { order: String(topAlert.order_id), mode: 'text' })}>{String(topAlert.action || 'Book a free check-up')}</button>
          </div>
        ) : (
          <div className="flex flex-col justify-center gap-2 rounded-[14px] border border-fx-line bg-white p-5 text-center lg:col-span-4"><CircleCheck className="mx-auto h-8 w-8 text-teal-700" /><div className="font-display text-lg font-semibold">All clear</div><p className="text-sm text-fx-variant">No warranty or service alerts right now.</p></div>
        )}
      </section>

      {/* AI repair journey on the navy stage */}
      <section className="stage overflow-hidden">
        <div className="flex items-center justify-between px-4 pt-3 text-xs"><span className="flex items-center gap-2 font-semibold uppercase tracking-wider text-stage-teal"><span className="h-2 w-2 rounded-full bg-stage-teal" /> AI repair journey</span><span className="text-stage-muted">Click any stage to open it</span></div>
        <ErrorBoundary label="Repair flow" fallback={<FlowStrip active={homeStage} onSelectStep={launchStep} />}>
          <Suspense fallback={<div className="h-[200px]" />}>
            <Flow3D active={homeStage} height={200} onSelectStep={launchStep} />
          </Suspense>
        </ErrorBoundary>
        <div className="flex items-center justify-between gap-2 border-t border-stage-border bg-stage-surface px-4 py-2.5 text-xs">
          <span className="flex min-w-0 items-center gap-2 text-stage-muted"><span className="h-2 w-2 shrink-0 rounded-full" style={{ background: activeStep.color }} /><strong className="text-white">Stage {homeStage + 1} · {activeStep.label}:</strong><span className="truncate">{activeStep.sub}</span></span>
          <button type="button" onClick={() => launchStep(homeStage, activeStep)} className="shrink-0 font-semibold text-stage-teal hover:underline">Open {activeStep.label.toLowerCase()} →</button>
        </div>
      </section>

      {/* Stats */}
      <section className="grid grid-cols-1 gap-3 min-[420px]:grid-cols-2 md:grid-cols-4">
        <Stat icon={<Wallet className="h-4 w-4" />} label="Devices" value={s.devices} hint={`${s.warrantiesActive} under warranty`} tone="cyan" />
        <Stat icon={<Gauge className="h-4 w-4" />} label="Avg health" value={<span style={{ color: s.avgHealth >= 80 ? HEALTH_COLOR.EXCELLENT : s.avgHealth >= 60 ? HEALTH_COLOR.GOOD : HEALTH_COLOR.FAIR }}>{s.avgHealth}<span className="text-base text-slate-600">/100</span></span>} hint="Across your wallet" tone="emerald" />
        <Stat icon={<Ticket className="h-4 w-4" />} label="Open tickets" value={s.openTickets} hint={`${s.resolvedTickets} resolved so far`} tone="violet" onClick={() => navigate('tickets')} />
        <Stat icon={<IndianRupee className="h-4 w-4" />} label="Saved with FixNexus" value={inr(s.totalSavedInr)} hint="Warranty + 20% service savings" tone="pink" />
      </section>

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
        {/* Wallet */}
        <section className="min-w-0">
          <SectionHeader icon={<Wallet className="h-4 w-4" />} title="Device wallet" subtitle="Health, warranty and next service for every device"
            right={<button className="btn-primary btn-sm" data-testid="add-device" onClick={() => setAdding('describe')}><ScanLine className="h-4 w-4" /> Add new device</button>} />
          <div className="mb-3 flex gap-1.5 overflow-x-auto pb-1">
            {[['ALL', `All (${devices.length})`], ['ATTN', 'Needs attention'], ['WARR', 'In warranty'], ['EXP', 'Expiring'], ...categories.map((c) => [c, c])].map(([k, label]) => (
              <button key={k} onClick={() => setFilter(k)} className={`chip shrink-0 ${filter === k ? 'border-teal-700 bg-teal-700 text-white' : 'border-fx-line bg-white text-fx-variant hover:border-teal-700'}`}>{label}</button>
            ))}
          </div>
          {!devices.length ? (
            <Empty icon={<Wallet className="h-6 w-6" />} title="No devices yet" body="Add a device or scan an invoice to start tracking warranty and health." action={<button className="btn-primary" onClick={() => setAdding('describe')}><Plus className="h-4 w-4" /> Add your first device</button>} />
          ) : (
            <div className="grid gap-3 sm:grid-cols-2">
              {shown.map((d, i) => (
                <motion.div key={d.order_id} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.04 }}
                  className="card card-hover group p-4 text-left">
                  <div className="flex items-start gap-3">
                    {String(d.category) === 'Cooling' || /air.?condition|split ac|\bac\b/i.test(String(d.appliance_type)) ? <img src="/stitch-ac-3d.png" alt={`${d.brand} AC`} className="h-12 w-12 shrink-0 rounded-[10px] border border-light-outline-variant object-cover" /> : <div className={`grid h-12 w-12 shrink-0 place-items-center rounded-[10px] bg-gradient-to-br ${tintFor(String(d.category))}`}><ApplianceIcon name={String(d.icon)} className="h-6 w-6" /></div>}
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-semibold text-slate-900">{d.nickname}</div>
                      <div className="truncate text-xs text-slate-600">{d.brand} · {d.model_number}</div>
                      <div className="mt-1 flex flex-wrap gap-1">
                        <span className="text-[10px] font-medium text-slate-600">{d.room}</span>
                        {d.open_ticket && <StatusPill status={String((d.open_ticket as Row).status)} className="!py-0 !text-[10px]" />}
                        {!d.authorised_network && <Badge tone="pink" className="!py-0 !text-[10px]">FixNexus only</Badge>}
                      </div>
                    </div>
                    <HealthRing score={Number((d.health as Row).score)} color={String((d.health as Row).color)} size={54} stroke={6} />
                  </div>
                  <div className="mt-3"><WarrantyBar d={d} /></div>
                  <div className="mt-2 text-xs text-slate-600">Next service {fmtDate((d.health as Row).nextServiceDue)}</div>
                  <div className="mt-3 grid grid-cols-2 gap-2">
                    <button className="btn-primary btn-sm" onClick={() => navigate('assistant', '', { order: String(d.order_id), mode: 'voice' })}>Fix now</button>
                    <button className="btn-ghost btn-sm" onClick={() => setOpenDevice(String(d.order_id))}>Details</button>
                  </div>
                </motion.div>
              ))}
            </div>
          )}
          <div className="mt-4 rounded-[14px] border-2 border-dashed border-fx-line bg-white/70 p-4">
            <div className="font-display text-base font-semibold text-fx-ink">Add a home appliance</div>
            <p className="text-xs text-fx-variant">Scan the sticker or describe it, verify the invoice, and save it to your wallet.</p>
            <div className="mt-3 flex flex-wrap gap-2">
              <input ref={invFileRef} type="file" accept="image/*,application/pdf" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) void handleInvoiceFile(f); }} />
              <button className="btn-primary btn-sm" onClick={() => setAdding('camera')}><ScanLine className="h-4 w-4" /> Scan sticker</button>
              <button className="btn-ghost btn-sm" disabled={invScanBusy} onClick={() => invFileRef.current?.click()}>{invScanBusy ? <Spinner className="h-4 w-4" /> : <Upload className="h-4 w-4" />} Upload invoice</button>
              <button className="btn-ghost btn-sm" onClick={() => setAdding('describe')}><Plus className="h-4 w-4" /> Add manually</button>
            </div>
          </div>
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
            <div className="mb-3 flex items-center gap-2 text-sm font-semibold text-slate-900"><Sparkles className="h-4 w-4 text-teal-700" /> Proactive outreach</div>
            {devices.filter((d) => Number((d.health as Row).score) < 75 || isExpiring(d)).length === 0 ? (
              <p className="text-xs text-slate-600">All devices are in good health and covered.</p>
            ) : (
              <ul className="space-y-2">
                {devices.filter((d) => Number((d.health as Row).score) < 75 || isExpiring(d)).slice(0, 3).map((d) => (
                  <li key={String(d.order_id)} className="rounded-xl border border-teal-200 bg-teal-50/60 p-2.5 text-xs">
                    <div className="font-semibold text-slate-900">{String(d.brand)} {String(d.appliance_type).split(' (')[0]}</div>
                    <div className="text-slate-600">
                      {Number((d.health as Row).score) < 75 ? `Health score ${String((d.health as Row).score)}/100 — preventive check recommended` : `Warranty ends in ${String(d.warranty_days_left)} days`}
                    </div>
                    <button className="mt-1 font-semibold text-teal-700 hover:underline" onClick={() => navigate('assistant', '', { order: String(d.order_id), mode: 'text' })}>Schedule preventive check →</button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="rounded-[14px] border border-indigo-200 bg-fx-indigoSoft p-4"><div className="text-xs font-semibold text-indigo-700">Tip of the day</div><p className="mt-1 text-sm text-fx-ink">Clean AC dust filters every 14 days to prevent airflow errors like E1.</p></div>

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
      <AddDeviceModal open={Boolean(adding)} start={adding || undefined} onClose={() => setAdding(false)} onAdded={() => { setAdding(false); void reload(true); }} />
      <Modal open={Boolean(invResult)} onClose={() => setInvResult(null)} title="Confirm scanned invoice" subtitle="Review the details extracted by Gemini Vision before adding to your wallet." icon={<ReceiptText className="h-5 w-5" />}>
        {invResult && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-2 text-sm">
              {[
                ['Brand', invResult.brand],
                ['Appliance', invResult.appliance_type],
                ['Model', invResult.model_number],
                ['Invoice #', invResult.invoice_no],
                ['Purchase date', invResult.purchase_date],
                ['Price', invResult.price_inr ? inr(invResult.price_inr) : '—'],
              ].map(([k, v]) => (
                <div key={String(k)} className="card-sub p-2.5">
                  <div className="text-[11px] text-light-outline">{k}</div>
                  <div className="truncate font-medium text-light-on-surface">{String(v || '—')}</div>
                </div>
              ))}
            </div>
            <div className="flex flex-wrap justify-end gap-2">
              <button type="button" className="btn-ghost" onClick={() => { setInvResult(null); setAdding('describe'); }}>Edit manually</button>
              <button type="button" className="btn-primary" disabled={invSaving} onClick={saveScannedInvoice}>
                {invSaving ? <Spinner className="h-4 w-4" /> : <CircleCheck className="h-4 w-4" />} Save to wallet
              </button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}

import { Boxes, FileText, KeyRound, Library, ScrollText, Search, Star, Users, Wrench } from 'lucide-react';
import { useState } from 'react';
import { api } from '../lib/api';
import { fmtDate, fmtDateTime, inr, timeAgo } from '../lib/format';
import { useData } from '../lib/hooks';
import type { Row } from '../lib/types';
import { useApp } from '../store/app';
import { BarList, Donut } from '../components/charts';
import { Badge, Drawer, Field, Modal, SectionHeader, Segmented, Skeleton, StatusPill } from '../components/ui';
import { useActions } from './actions';

function SearchBox({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder: string }) {
  return <div className="relative"><Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" /><input className="input pl-9 text-sm" value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} /></div>;
}

function Technicians() {
  const meta = useApp((s) => s.meta);
  const [city, setCity] = useState('');
  const [pickedTech, setPickedTech] = useState<string | null>(null);
  const [otpInput, setOtpInput] = useState('');
  const [jobBusy, setJobBusy] = useState(false);
  const { data, loading } = useData(() => api.get<{ technicians: Row[]; summary: Row[] }>(`/admin/technicians${city ? `?city=${encodeURIComponent(city)}` : ''}`), [city], ['ticket_updated']);
  const { data: techView, reload: reloadTechView } = useData(
    () => (pickedTech ? api.get<{ technician: Row; jobs: Row[] }>(`/admin/technicians/${pickedTech}/jobs`) : Promise.resolve(null)),
    [pickedTech],
    ['ticket_updated']
  );
  const updateJob = async (ticketId: string, status: 'ON_THE_WAY' | 'IN_PROGRESS' | 'RESOLVED') => {
    if (!pickedTech) return;
    setJobBusy(true);
    try {
      await api.post(`/admin/technicians/${pickedTech}/jobs/${ticketId}/status`, { status, ...(status === 'IN_PROGRESS' && otpInput ? { otp: otpInput } : {}) });
      setOtpInput('');
      void reloadTechView(true);
    } finally {
      setJobBusy(false);
    }
  };
  return (
    <div className="space-y-4">
      <SectionHeader icon={<Wrench className="h-4 w-4" />} title="Technician network" subtitle="FixNexus multi-brand specialists and brand-authorised partners. Click any technician to open Field Tech View." right={<select className="input w-auto text-sm" value={city} onChange={(e) => setCity(e.target.value)}><option value="">All cities</option>{meta?.cities.map((c) => <option key={c.city}>{c.city}</option>)}</select>} />
      {loading && !data ? <Skeleton className="h-80" /> : data && (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-7">
            {data.summary.map((s) => (
              <button key={s.city} onClick={() => setCity(String(s.city))} className={`card card-hover p-3 text-left ${city === s.city ? 'border-cyan-400/40' : ''}`}>
                <div className="text-sm font-semibold text-slate-900">{s.city}</div>
                <div className="text-[11px] text-slate-600">{s.total} techs · {s.fixnexus} FixNexus</div>
                <div className="mt-1 flex items-center justify-between text-[11px]"><span className="flex items-center gap-0.5 text-amber-700"><Star className="h-3 w-3 fill-current" />{s.rating}</span><span className="text-slate-500">load {s.load}</span></div>
              </button>
            ))}
          </div>
          <div className="card overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-900/[0.02]"><tr className="text-left text-[11px] uppercase tracking-wider text-slate-500"><th className="px-3 py-2.5">Technician</th><th className="px-3 py-2.5">Type</th><th className="px-3 py-2.5">City</th><th className="px-3 py-2.5">Languages</th><th className="px-3 py-2.5">Skills</th><th className="px-3 py-2.5">Rating</th><th className="px-3 py-2.5">Active jobs</th></tr></thead>
              <tbody>
                {data.technicians.map((t) => (
                  <tr key={t.tech_id} onClick={() => setPickedTech(String(t.tech_id))} className="cursor-pointer border-t border-slate-900/[0.05] hover:bg-teal-50/50">
                    <td className="px-3 py-2"><div className="font-medium text-slate-800">{t.name}</div><div className="font-mono text-[10px] text-slate-500">{t.tech_id} · {t.experience_years}y · {t.completed_jobs} jobs</div></td>
                    <td className="px-3 py-2">{t.provider_type === 'AUTHORISED' ? <Badge tone="cyan">{t.brand_auth} authorised</Badge> : <Badge tone="violet">FixNexus</Badge>}</td>
                    <td className="px-3 py-2 text-xs text-slate-700">{t.city} {t.pincode}</td>
                    <td className="px-3 py-2 text-xs text-slate-700">{(JSON.parse(String(t.languages_json)) as string[]).join(', ')}</td>
                    <td className="max-w-xs px-3 py-2 text-[11px] text-slate-600">{t.provider_type === 'AUTHORISED' ? 'All brand devices' : `${(JSON.parse(String(t.skills_json)) as string[]).length} device types`}</td>
                    <td className="px-3 py-2 text-xs text-amber-700">★ {Number(t.rating).toFixed(1)}</td>
                    <td className="px-3 py-2"><div className="h-1.5 w-20 overflow-hidden rounded-full bg-slate-900/10"><div className={`h-full ${Number(t.active_load) >= 4 ? 'bg-rose-400' : Number(t.active_load) >= 2 ? 'bg-amber-400' : 'bg-emerald-400'}`} style={{ width: `${Math.min(100, Number(t.active_load) * 20)}%` }} /></div><div className="text-[10px] text-slate-500">{t.active_load}</div></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      <Drawer open={Boolean(pickedTech)} onClose={() => setPickedTech(null)} title={techView ? `Field Tech View · ${String(techView.technician.name)}` : 'Field Tech View'}>
        {techView && (
          <div className="space-y-4">
            <div className="rounded-xl bg-slate-50 p-3 text-xs text-slate-700">
              <div className="font-semibold text-slate-900">{String(techView.technician.tech_id)} · {String(techView.technician.city)}</div>
              <div>Assigned jobs: {(techView.jobs || []).length}</div>
            </div>
            {(techView.jobs || []).length === 0 ? (
              <p className="text-sm text-slate-500">No jobs assigned to this technician yet.</p>
            ) : (
              <div className="space-y-3">
                {techView.jobs.map((j) => (
                  <div key={String(j.ticket_id)} className="rounded-xl border border-slate-200 p-3 text-xs space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="font-mono font-semibold text-slate-900">{String(j.ticket_id)} · {String(j.brand)} {String(j.appliance_type).split(' (')[0]}</span>
                      <StatusPill status={String(j.status)} />
                    </div>
                    <div className="text-slate-700">{String(j.customer_name)} ({String(j.customer_city)}) · {String(j.slot_date)} {String(j.slot_window)}</div>
                    <div className="rounded-lg bg-teal-50/70 p-2 text-slate-800"><b>Translated brief ({String(j.tech_language)}):</b> {String(j.tech_brief_translated)}</div>
                    {!['RESOLVED', 'CLOSED', 'CANCELLED'].includes(String(j.status)) && (
                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        {j.status === 'ASSIGNED' || j.status === 'BOOKED' ? (
                          <button disabled={jobBusy} className="btn-ghost btn-sm" onClick={() => void updateJob(String(j.ticket_id), 'ON_THE_WAY')}>Mark On the Way</button>
                        ) : null}
                        {j.status === 'ON_THE_WAY' && (
                          <>
                            <input className="input w-24 text-xs" placeholder={`OTP (${String(j.otp_code)})`} value={otpInput} onChange={(e) => setOtpInput(e.target.value)} />
                            <button disabled={jobBusy} className="btn-primary btn-sm" onClick={() => void updateJob(String(j.ticket_id), 'IN_PROGRESS')}>Verify OTP &amp; Start</button>
                          </>
                        )}
                        {j.status === 'IN_PROGRESS' && (
                          <button disabled={jobBusy} className="btn-primary btn-sm" onClick={() => void updateJob(String(j.ticket_id), 'RESOLVED')}>Mark Resolved</button>
                        )}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </Drawer>
    </div>
  );
}

function Inventory() {
  const { propose } = useActions();
  const [status, setStatus] = useState('NEEDS_ORDER');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const pageSize = 25;
  const [po, setPo] = useState<Row | null>(null);
  const [qty, setQty] = useState(10);
  const { data, loading } = useData(
    () => api.get<Row>(`/admin/inventory?status=${status}&q=${encodeURIComponent(q)}&page=${page}&pageSize=${pageSize}`),
    [status, q, page],
    ['inventory_updated', 'action_executed']
  );
  const total = Number(data?.total ?? 0);
  const totalPages = Math.max(1, Number(data?.totalPages ?? Math.ceil(total / pageSize)));
  const items = (data?.items as Row[] || []);
  const startIdx = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const endIdx = (page - 1) * pageSize + items.length;
  const pageNums = Array.from({ length: totalPages }, (_, i) => i + 1).filter(
    (p) => p === 1 || p === totalPages || Math.abs(p - page) <= 2
  );
  return (
    <div className="space-y-4">
      <SectionHeader icon={<Boxes className="h-4 w-4" />} title="Parts inventory" subtitle="Brand-specific spares by warehouse. Purchase orders need your password." />
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_300px]">
        <div className="space-y-3">
          <div className="flex flex-wrap gap-2"><Segmented size="sm" value={status} onChange={(v) => { setStatus(v); setPage(1); }} options={[{ value: 'NEEDS_ORDER', label: 'Needs order' }, { value: 'LOW_STOCK', label: 'Low' }, { value: 'IN_STOCK', label: 'In stock' }, { value: 'ALL', label: 'All' }]} /><div className="min-w-[220px] flex-1"><SearchBox value={q} onChange={(v) => { setQ(v); setPage(1); }} placeholder="SKU, part, brand, device…" /></div></div>
          {loading && !data ? <Skeleton className="h-80" /> : (
            <div className="card overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-slate-900/[0.02]"><tr className="text-left text-[11px] uppercase tracking-wider text-slate-500"><th className="px-3 py-2.5">Part</th><th className="px-3 py-2.5">Brand / device</th><th className="px-3 py-2.5">Stock</th><th className="px-3 py-2.5">Warehouse</th><th className="px-3 py-2.5">Price</th><th className="px-3 py-2.5" /></tr></thead>
                <tbody>
                  {items.map((p) => (
                    <tr key={p.sku} className="border-t border-slate-900/[0.05]">
                      <td className="px-3 py-2"><div className="text-slate-800">{p.part_name}</div><div className="font-mono text-[10px] text-slate-500">{p.sku}</div></td>
                      <td className="px-3 py-2 text-xs text-slate-700">{p.brand}<div className="text-slate-500">{String(p.appliance_type).split(' (')[0]}</div></td>
                      <td className="px-3 py-2"><StatusPill status={String(p.stock_status)} /><div className="mt-0.5 text-[10px] text-slate-500">{p.stock_qty} / min {p.reorder_threshold}{Number(p.pending_po_qty) ? ` · ${p.pending_po_qty} on order` : ''}</div></td>
                      <td className="px-3 py-2 text-xs text-slate-700">{p.warehouse_city}<div className="text-slate-500">{p.supplier_name} · {p.lead_time_days}d</div></td>
                      <td className="px-3 py-2 text-xs text-slate-700">{inr(p.unit_price_inr)}</td>
                      <td className="px-3 py-2 text-right"><button className="btn-ghost btn-sm" onClick={() => { setPo(p); setQty(Math.max(5, Number(p.reorder_threshold) * 2)); }}><KeyRound className="h-3.5 w-3.5" />Order</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-900/[0.06] px-3 py-2.5 text-xs text-slate-600">
                <span>Showing {startIdx}–{endIdx} of {total} · Page {page} of {totalPages}</span>
                <div className="flex flex-wrap items-center gap-1">
                  <button type="button" className="btn-ghost btn-sm" disabled={page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>Prev</button>
                  {pageNums.map((n, idx) => (
                    <span key={n} className="inline-flex items-center gap-1">
                      {idx > 0 && n - pageNums[idx - 1] > 1 && <span className="px-1 text-slate-400">…</span>}
                      <button
                        type="button"
                        onClick={() => setPage(n)}
                        className={`min-w-[30px] rounded-lg px-2 py-1 text-xs font-semibold ${n === page ? 'bg-teal-600 text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'}`}
                      >
                        {n}
                      </button>
                    </span>
                  ))}
                  <button type="button" className="btn-ghost btn-sm" disabled={page >= totalPages} onClick={() => setPage((p) => Math.min(totalPages, p + 1))}>Next</button>
                </div>
              </div>
            </div>
          )}
        </div>
        <aside className="space-y-4">
          <div className="card p-4"><div className="mb-3 text-sm font-semibold text-slate-900">Stock health</div><Donut size={130} data={(data?.summary as Array<{ k: string; c: number }>) || []} colors={['#10B981', '#F59E0B', '#F43F5E']} /></div>
          <div className="card p-4">
            <div className="mb-2 text-sm font-semibold text-slate-900">Recent purchase orders</div>
            <ul className="space-y-2">{(data?.purchaseOrders as Row[] || []).slice(0, 8).map((o) => <li key={o.po_id} className="text-xs"><div className="flex items-center justify-between"><span className="font-mono text-slate-600">{o.po_id}</span><StatusPill status={String(o.status)} /></div><div className="text-slate-700">{o.qty_ordered} × {o.part_name}</div><div className="text-slate-500">{o.warehouse_city} · {o.ordered_by} · {timeAgo(o.created_at)}</div></li>)}</ul>
          </div>
        </aside>
      </div>
      <Modal open={Boolean(po)} onClose={() => setPo(null)} title="Raise purchase order" icon={<Boxes className="h-5 w-5" />}>
        {po && (
          <div className="space-y-3 text-sm">
            <p className="text-slate-700">{po.part_name} <span className="font-mono text-xs text-slate-500">({po.sku})</span> from {po.supplier_name}, delivered to {po.warehouse_city} in ~{po.lead_time_days} days.</p>
            <Field label="Quantity"><input className="input" type="number" min={1} max={500} value={qty} onChange={(e) => setQty(Number(e.target.value))} /></Field>
            <div className="flex items-center justify-between rounded-xl bg-slate-900/5 p-3"><span>Estimated cost</span><b className="text-slate-900">{inr(qty * Number(po.unit_price_inr))}</b></div>
            <div className="flex justify-end gap-2"><button className="btn-ghost" onClick={() => setPo(null)}>Cancel</button><button className="btn-primary" disabled={qty < 1} onClick={() => { void propose('PURCHASE_ORDER', { sku: po.sku, qty }); setPo(null); }}><KeyRound className="h-4 w-4" />Continue</button></div>
          </div>
        )}
      </Modal>
    </div>
  );
}

function Customers() {
  const [q, setQ] = useState('');
  const { data, loading } = useData(() => api.get<{ customers: Row[] }>(`/admin/customers?q=${encodeURIComponent(q)}`), [q]);
  const list = data?.customers || [];
  const byPlan = ['FREE', 'CARE_PLUS', 'CARE_MAX'].map((k) => ({ k: k.replace('_', ' '), c: list.filter((c) => c.plan_tier === k).length }));
  return (
    <div className="space-y-4">
      <SectionHeader icon={<Users className="h-4 w-4" />} title="Customers" subtitle="Demo personas first, then the synthetic customer base" right={<div className="w-72"><SearchBox value={q} onChange={setQ} placeholder="Name, city or ID" /></div>} />
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_280px]">
        {loading && !data ? <Skeleton className="h-80" /> : (
          <div className="card overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-900/[0.02]"><tr className="text-left text-[11px] uppercase tracking-wider text-slate-500"><th className="px-3 py-2.5">Customer</th><th className="px-3 py-2.5">City</th><th className="px-3 py-2.5">Language</th><th className="px-3 py-2.5">Plan</th><th className="px-3 py-2.5">Devices</th><th className="px-3 py-2.5">Tickets</th><th className="px-3 py-2.5">Since</th></tr></thead>
              <tbody>
                {list.map((c) => (
                  <tr key={c.customer_id} className="border-t border-slate-900/[0.05]">
                    <td className="px-3 py-2"><div className="flex items-center gap-2"><span className="grid h-7 w-7 place-items-center rounded-lg text-[10px] font-bold text-ink-950" style={{ background: String(c.avatar_color || '#0891B2') }}>{String(c.name).split(' ').map((x: string) => x[0]).join('').slice(0, 2)}</span><div><div className="text-slate-800">{c.name} {c.is_persona ? <Badge tone="cyan" className="!py-0 !text-[9px]">persona</Badge> : null}</div><div className="font-mono text-[10px] text-slate-500">{c.customer_id} · {c.phone_masked}</div></div></div></td>
                    <td className="px-3 py-2 text-xs text-slate-700">{c.city}</td>
                    <td className="px-3 py-2 text-xs text-slate-700">{c.preferred_language}</td>
                    <td className="px-3 py-2">{c.plan_tier === 'FREE' ? <span className="text-xs text-slate-500">Free</span> : <Badge tone="amber">{String(c.plan_tier).replace('_', ' ')}</Badge>}</td>
                    <td className="px-3 py-2 text-xs text-slate-700">{c.devices}</td>
                    <td className="px-3 py-2 text-xs text-slate-700">{c.tickets}</td>
                    <td className="px-3 py-2 text-xs text-slate-500">{fmtDate(c.member_since)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div className="card self-start p-4"><div className="mb-3 text-sm font-semibold text-slate-900">Plans (this list)</div><Donut size={130} data={byPlan} /></div>
      </div>
    </div>
  );
}

function Knowledge() {
  const [q, setQ] = useState('');
  const [doc, setDoc] = useState<string | null>(null);
  const { data, loading } = useData(() => api.get<Row>(`/admin/knowledge?q=${encodeURIComponent(q)}`), [q]);
  const { data: d } = useData(() => (doc ? api.get<Row>(`/admin/knowledge/${doc}`) : Promise.resolve(null)), [doc]);
  const totals = (data?.totals as Row) || {};
  const manuals = (data?.manuals as Row[]) || [];
  const byBrand = Object.entries(manuals.reduce<Record<string, number>>((a, m) => ((a[String(m.brand)] = (a[String(m.brand)] || 0) + 1), a), {})).map(([k, c]) => ({ k, c })).sort((a, b) => b.c - a.c).slice(0, 8);
  return (
    <div className="space-y-4">
      <SectionHeader icon={<Library className="h-4 w-4" />} title="Knowledge base" subtitle={`${totals.manuals ?? '…'} manuals · ${totals.chunks ?? '…'} indexed passages · ${totals.errorCodes ?? '…'} error codes. Brand questions only cite that brand or the universal guide.`} right={<div className="w-72"><SearchBox value={q} onChange={setQ} placeholder="Brand, device or title" /></div>} />
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_300px]">
        {loading && !data ? <Skeleton className="h-80" /> : (
          <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
            {manuals.map((m) => (
              <button key={m.doc_id} onClick={() => setDoc(String(m.doc_id))} className="card card-hover p-3 text-left">
                <div className="flex items-center gap-2"><FileText className="h-4 w-4 text-cyan-700" /><span className="truncate font-mono text-[11px] text-slate-600">{m.doc_id}</span></div>
                <div className="mt-1 line-clamp-2 text-sm text-slate-900">{m.title}</div>
                <div className="mt-1 flex flex-wrap gap-1"><Badge tone={m.brand === 'FixNexus Universal' ? 'amber' : 'slate'} className="!py-0 !text-[9px]">{m.brand}</Badge><Badge tone={m.domain_kind === 'APPLICATION' ? 'violet' : 'cyan'} className="!py-0 !text-[9px]">{m.domain_kind === 'APPLICATION' ? 'App guide' : 'Device manual'}</Badge><span className="text-[10px] text-slate-500">{m.pages} pages · v{m.version}</span></div>
              </button>
            ))}
          </div>
        )}
        <aside className="space-y-4">
          <div className="card p-4"><div className="mb-3 text-sm font-semibold text-slate-900">Docs in view by brand</div><BarList data={byBrand} /></div>
          <div className="card p-4">
            <div className="mb-2 text-sm font-semibold text-slate-900">Recent knowledge gaps</div>
            <p className="mb-2 text-[11px] text-slate-500">Questions where the device or brand could not be pinned down.</p>
            <ul className="space-y-1.5">{((data?.gaps as Row[]) || []).map((g, i) => <li key={i} className="text-xs text-slate-700">{String(g.action).slice(0, 90)}<div className="text-[10px] text-slate-500">{timeAgo(g.created_at)}</div></li>)}{!((data?.gaps as Row[]) || []).length && <li className="text-xs text-slate-500">None recently.</li>}</ul>
          </div>
        </aside>
      </div>
      <Drawer open={Boolean(doc)} onClose={() => setDoc(null)} title={String((d?.manual as Row)?.title || doc || '')} subtitle={doc || ''}>
        <div className="space-y-2">{((d?.chunks as Row[]) || []).map((c) => <div key={c.chunk_id} className="card-sub p-3"><div className="mb-1 flex gap-2 text-[11px] text-cyan-800"><span>p.{c.page}</span><span>{c.clause_id}</span><span className="text-slate-600">{c.section}</span></div><p className="text-sm text-slate-800">{c.content}</p></div>)}</div>
      </Drawer>
    </div>
  );
}

function Audit() {
  const [t, setT] = useState('');
  const { data, loading } = useData(() => api.get<{ logs: Row[] }>(`/admin/audit${t ? `?type=${t}` : ''}`), [t], ['*']);
  const types = ['', 'LOGIN', 'TOOL', 'ACTION', 'TICKET', 'RAG', 'CALLBACK', 'HANDOFF', 'SAFETY'];
  return (
    <div className="space-y-4">
      <SectionHeader icon={<ScrollText className="h-4 w-4" />} title="Audit log" subtitle="Every AI tool call, staff action, password confirmation and login" right={<select className="input w-auto text-sm" value={t} onChange={(e) => setT(e.target.value)}>{types.map((x) => <option key={x} value={x}>{x || 'All events'}</option>)}</select>} />
      {loading && !data ? <Skeleton className="h-96" /> : (
        <div className="card divide-y divide-slate-900/[0.05]">
          {(data?.logs || []).map((l) => (
            <div key={l.audit_id} className="flex gap-3 px-4 py-2.5 text-sm">
              <span className="w-32 shrink-0 text-[11px] text-slate-500">{fmtDateTime(l.created_at)}</span>
              <Badge tone={String(l.event_type).includes('FAIL') || String(l.event_type).includes('SAFETY') ? 'rose' : String(l.event_type).includes('ACTION') ? 'amber' : String(l.event_type).includes('TOOL') ? 'violet' : 'slate'} className="h-fit shrink-0 !text-[10px]">{l.event_type}</Badge>
              <div className="min-w-0 flex-1"><div className="text-slate-800">{l.action}</div><div className="text-[10px] text-slate-500">{l.actor}{l.ticket_id ? ` · ${l.ticket_id}` : ''}{l.session_id ? ` · ${String(l.session_id).slice(0, 18)}` : ''}{l.duration_ms ? ` · ${l.duration_ms}ms` : ''}</div></div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export default function Ops({ view }: { view: 'technicians' | 'inventory' | 'customers' | 'knowledge' | 'audit' }) {
  if (view === 'technicians') return <Technicians />;
  if (view === 'inventory') return <Inventory />;
  if (view === 'customers') return <Customers />;
  if (view === 'knowledge') return <Knowledge />;
  return <Audit />;
}

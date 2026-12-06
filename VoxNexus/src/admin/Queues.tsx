import { ClipboardList, Headset, KeyRound, MessageCircle, PhoneIncoming, Send, Siren } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { api } from '../lib/api';
import { fmtDate, fmtDateTime, timeAgo } from '../lib/format';
import { useData } from '../lib/hooks';
import { useRoute } from '../lib/router';
import type { Row } from '../lib/types';
import { toastError } from '../store/app';
import { Badge, Empty, SectionHeader, Segmented, Skeleton, Spinner, StatusPill } from '../components/ui';
import { VoiceDictateButton } from '../components/widgets';
import { useActions } from './actions';

function Handoffs() {
  const { data, reload } = useData(() => api.get<{ handoffs: Row[] }>('/admin/handoffs'), [], ['handoff_updated', 'handoff_message']);
  const [sel, setSel] = useState<string | null>(null);
  const list = data?.handoffs || [];
  const current = sel || list.find((h) => ['WAITING', 'ACTIVE'].includes(String(h.status)))?.handoff_id || null;
  const { data: chat, reload: reloadChat } = useData(() => (current ? api.get<{ handoff: Row; messages: Row[] }>(`/admin/handoffs/${current}`) : Promise.resolve(null)), [current], ['handoff_message', 'handoff_updated']);
  const [text, setText] = useState('');
  const endRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [chat?.messages.length]);
  const act = async (fn: () => Promise<unknown>) => {
    try {
      await fn();
      void reload(true);
      void reloadChat(true);
    } catch (e) {
      toastError(e);
    }
  };
  const h = chat?.handoff;
  const transcript = (() => {
    try {
      return JSON.parse(String(h?.transcript_json || '[]')) as Row[];
    } catch {
      return [];
    }
  })();
  return (
    <div className="grid gap-4 lg:grid-cols-[320px_minmax(0,1fr)]">
      <ul className="max-h-[70vh] space-y-2 overflow-y-auto">
        {list.map((x) => (
          <li key={x.handoff_id}>
            <button onClick={() => setSel(String(x.handoff_id))} className={`card w-full p-3 text-left ${current === x.handoff_id ? 'border-violet-400/40 shadow-glow' : 'card-hover'}`}>
              <div className="flex items-center justify-between"><span className="text-sm font-semibold text-slate-900">{x.customer_name}</span><StatusPill status={String(x.status)} /></div>
              <div className="mt-0.5 line-clamp-2 text-xs text-slate-600">{x.reason}</div>
              <div className="mt-1 flex items-center gap-2 text-[10px] text-slate-500">{x.priority === 'URGENT' && <Badge tone="rose" className="!py-0 !text-[9px]"><Siren className="h-2.5 w-2.5" />Urgent</Badge>}{x.language} · {timeAgo(x.created_at)}</div>
            </button>
          </li>
        ))}
        {!list.length && <Empty icon={<Headset className="h-6 w-6" />} title="No chats" />}
      </ul>
      {!h ? <Empty icon={<MessageCircle className="h-6 w-6" />} title="Pick a conversation" /> : (
        <div className="card flex h-[70vh] flex-col p-4">
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <div className="mr-auto"><div className="font-semibold text-slate-900">{h.customer_name}</div><div className="text-xs text-slate-600">{h.handoff_id} · {h.language} · {h.reason}</div></div>
            {h.status === 'WAITING' && <button className="btn-primary btn-sm" onClick={() => act(() => api.post(`/admin/handoffs/${h.handoff_id}/claim`))}><Headset className="h-4 w-4" />Join chat</button>}
            {['WAITING', 'ACTIVE'].includes(String(h.status)) && <button className="btn-ghost btn-sm" onClick={() => act(() => api.post(`/admin/handoffs/${h.handoff_id}/close`))}>Resolve & close</button>}
          </div>
          {transcript.length > 0 && (
            <details className="mb-3 rounded-xl border border-slate-900/[0.06] p-2.5 text-xs text-slate-600">
              <summary className="cursor-pointer text-slate-700">AI conversation before handoff ({transcript.length} messages)</summary>
              <div className="mt-2 space-y-1">{transcript.map((m, i) => <div key={i}><b>{m.speaker === 'USER' ? 'Customer' : 'AI'}:</b> {m.text}</div>)}</div>
            </details>
          )}
          <div className="flex-1 space-y-2 overflow-y-auto rounded-xl border border-slate-900/[0.06] p-3">
            {chat!.messages.map((m) => (
              <div key={m.msg_id} className={`flex ${m.speaker === 'AGENT' ? 'justify-end' : m.speaker === 'SYSTEM' ? 'justify-center' : ''}`}>
                {m.speaker === 'SYSTEM' ? <span className="rounded-full bg-slate-900/5 px-3 py-1 text-[11px] text-slate-600">{m.text}</span> : (
                  <div className={`max-w-[75%] rounded-2xl px-3 py-2 text-sm ${m.speaker === 'AGENT' ? 'bg-violet-400/15 text-violet-900' : 'bg-slate-900/[0.06] text-slate-900'}`}>
                    <div className="text-[10px] font-semibold opacity-70">{m.author}</div>{m.text}<div className="mt-0.5 text-[10px] opacity-50">{fmtDateTime(m.created_at)}</div>
                  </div>
                )}
              </div>
            ))}
            <div ref={endRef} />
          </div>
          {['WAITING', 'ACTIVE'].includes(String(h.status)) && (
            <form className="mt-2 flex gap-2" onSubmit={(e) => { e.preventDefault(); if (!text.trim()) return; const t = text; setText(''); void act(() => api.post(`/admin/handoffs/${h.handoff_id}/messages`, { text: t })); }}>
              <input className="input" value={text} onChange={(e) => setText(e.target.value)} placeholder={`Reply to ${h.customer_name}…`} />
              <VoiceDictateButton endpoint="/admin/transcribe" purpose="NOTE" label="" className="!px-3" onText={(t) => setText((x) => (x ? `${x} ${t}` : t))} />
              <button className="btn-primary px-4" aria-label="Send"><Send className="h-4 w-4" /></button>
            </form>
          )}
        </div>
      )}
    </div>
  );
}

function Callbacks() {
  const { propose } = useActions();
  const [st, setSt] = useState('REQUESTED');
  const { data, loading } = useData(() => api.get<{ callbacks: Row[] }>(`/admin/callbacks${st ? `?status=${st}` : ''}`), [st], ['callback_updated', 'action_executed']);
  return (
    <div className="space-y-3">
      <Segmented size="sm" value={st} onChange={setSt} options={[{ value: 'REQUESTED', label: 'Requested' }, { value: 'SCHEDULED', label: 'Scheduled' }, { value: 'NO_ANSWER', label: 'No answer' }, { value: '', label: 'All' }]} />
      {loading && !data ? <Skeleton className="h-60" /> : (
        <div className="card overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-900/[0.02]"><tr className="text-left text-[11px] uppercase tracking-wider text-slate-500"><th className="px-3 py-2.5">Customer</th><th className="px-3 py-2.5">When</th><th className="px-3 py-2.5">Reason</th><th className="px-3 py-2.5">Status</th><th className="px-3 py-2.5 text-right">Actions</th></tr></thead>
            <tbody>
              {(data?.callbacks || []).map((c) => (
                <tr key={c.callback_id} className="border-t border-slate-900/[0.05] align-top">
                  <td className="px-3 py-2.5"><div className="text-slate-800">{c.customer_name}</div><div className="text-[11px] text-slate-500">{c.phone_masked} · {c.city} · {c.language}</div><div className="font-mono text-[10px] text-slate-400">{c.callback_id}{c.ticket_id ? ` · ${c.ticket_id}` : ''}</div></td>
                  <td className="px-3 py-2.5 text-xs text-slate-700">{fmtDate(c.preferred_date)}<div className="text-slate-500">{c.preferred_window}</div></td>
                  <td className="max-w-sm px-3 py-2.5 text-xs text-slate-700">{c.reason}<div className="text-[10px] text-slate-500">via {String(c.source).toLowerCase().replace(/_/g, ' ')} · {timeAgo(c.created_at)}</div></td>
                  <td className="px-3 py-2.5"><StatusPill status={String(c.status)} />{c.assigned_agent && <div className="mt-1 text-[10px] text-slate-500">{c.assigned_agent}</div>}</td>
                  <td className="px-3 py-2.5 text-right">
                    <div className="flex flex-wrap justify-end gap-1">
                      {['SCHEDULED', 'CALLED', 'NO_ANSWER', 'CLOSED'].filter((s) => s !== c.status).map((s) => <button key={s} onClick={() => propose('CALLBACK_UPDATE', { callback_id: c.callback_id, status: s })} className="chip border-slate-900/10 bg-slate-900/[0.04] text-slate-700 hover:text-slate-900"><KeyRound className="h-2.5 w-2.5" />{s.replace('_', ' ').toLowerCase()}</button>)}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!data?.callbacks.length && <div className="p-8 text-center text-sm text-slate-500">No callbacks here.</div>}
        </div>
      )}
    </div>
  );
}

function Requests() {
  const { propose } = useActions();
  const [st, setSt] = useState('NEW');
  const { data, loading, reload } = useData(() => api.get<{ requests: Row[] }>(`/admin/requests${st ? `?status=${st}` : ''}`), [st], ['request_updated', 'action_executed']);
  const [busy, setBusy] = useState<string | null>(null);
  const review = async (id: string) => {
    setBusy(id);
    try {
      await api.post(`/admin/requests/${id}/review`);
      void reload(true);
    } catch (e) {
      toastError(e);
    } finally {
      setBusy(null);
    }
  };
  return (
    <div className="space-y-3">
      <Segmented size="sm" value={st} onChange={setSt} options={[{ value: 'NEW', label: 'New' }, { value: 'IN_REVIEW', label: 'In review' }, { value: 'CONVERTED', label: 'Converted' }, { value: '', label: 'All' }]} />
      {loading && !data ? <Skeleton className="h-60" /> : (
        <div className="grid gap-3 md:grid-cols-2">
          {(data?.requests || []).map((r) => (
            <div key={r.request_id} className={`card p-4 ${r.urgency === 'EMERGENCY' ? 'border-rose-400/40' : ''}`}>
              <div className="flex items-center gap-2"><span className="font-mono text-xs text-slate-600">{r.request_id}</span><StatusPill status={String(r.status)} /><Badge tone={r.urgency === 'EMERGENCY' ? 'rose' : r.urgency === 'HIGH' ? 'amber' : 'slate'} className="ml-auto">{r.urgency}</Badge></div>
              <div className="mt-2 text-sm font-semibold text-slate-900">{r.customer_name} <span className="font-normal text-slate-600">· {r.city}</span></div>
              <div className="text-xs text-slate-600">{r.category}{r.brand ? ` · ${r.brand} ${String(r.appliance_type || '').split(' (')[0]}` : ''}</div>
              <p className="mt-2 line-clamp-4 text-sm text-slate-800">{r.description}</p>
              <div className="mt-2 text-[11px] text-slate-500">{r.description_language} · prefers {String(r.contact_preference).replace('_', ' ').toLowerCase()} {r.preferred_window} · {timeAgo(r.created_at)}</div>
              <div className="mt-3 flex gap-2">
                {r.status === 'NEW' && <button className="btn-ghost btn-sm" disabled={busy === r.request_id} onClick={() => review(String(r.request_id))}>{busy === r.request_id ? <Spinner /> : null}Start review</button>}
                {['NEW', 'IN_REVIEW'].includes(String(r.status)) && <button className="btn-primary btn-sm" onClick={() => propose('CONVERT_REQUEST', { request_id: r.request_id })}><KeyRound className="h-3.5 w-3.5" />Convert to ticket</button>}
                {r.ticket_id && <Badge tone="emerald">{r.ticket_id}</Badge>}
              </div>
            </div>
          ))}
          {!data?.requests.length && <div className="p-8 text-center text-sm text-slate-500 md:col-span-2">No requests here.</div>}
        </div>
      )}
    </div>
  );
}

export default function Queues() {
  const { query } = useRoute();
  const [tab, setTab] = useState<'handoffs' | 'callbacks' | 'requests'>((query.get('tab') as 'handoffs') || 'handoffs');
  return (
    <div className="space-y-4">
      <SectionHeader icon={<ClipboardList className="h-4 w-4" />} title="Customer queues" subtitle="Live chats handed over by the AI, callback requests and written requests" right={<Segmented value={tab} onChange={setTab} options={[{ value: 'handoffs', label: <><Headset className="h-4 w-4" />Live chats</> }, { value: 'callbacks', label: <><PhoneIncoming className="h-4 w-4" />Callbacks</> }, { value: 'requests', label: <><ClipboardList className="h-4 w-4" />Requests</> }]} />} />
      {tab === 'handoffs' ? <Handoffs /> : tab === 'callbacks' ? <Callbacks /> : <Requests />}
    </div>
  );
}

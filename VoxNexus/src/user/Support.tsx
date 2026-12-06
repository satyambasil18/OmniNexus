import { motion } from 'framer-motion';
import { ArrowDown, CalendarCheck, CircleCheck, ClipboardList, Headset, History, MessageCircle, PhoneCall, Send, Siren, UserRound } from 'lucide-react';
import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { fmtDate, fmtDateTime, timeAgo } from '../lib/format';
import { useData, useSmartScroll } from '../lib/hooks';
import { useRoute } from '../lib/router';
import type { Row } from '../lib/types';
import { toast, toastError, useApp } from '../store/app';
import { Badge, Field, SectionHeader, Segmented, Skeleton, Spinner, StatusPill } from '../components/ui';
import { HelplineBar, LanguageSelect, VoiceDictateButton } from '../components/widgets';

const WINDOWS = ['09:00-11:00', '11:00-13:00', '13:00-15:00', '15:00-17:00', '17:00-19:00', '19:00-21:00'];
const CATEGORIES = ['Not working / error code', 'Installation or demo', 'Service / maintenance', 'Warranty claim', 'Billing or refund', 'Technician complaint', 'App or connectivity', 'Other'];
const today = () => new Date(Date.now() + 5.5 * 3600000).toISOString().slice(0, 10);

function LiveChat({ handoff, sessionId, onChange }: { handoff: Row | null; sessionId?: string; onChange: () => void }) {
  const [reason, setReason] = useState('');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const active = handoff && ['WAITING', 'ACTIVE'].includes(String(handoff.status));
  const msgs = (handoff?.messages as Row[]) || [];
  const { scrollRef, onScroll, showJump, jumpToBottom } = useSmartScroll(msgs.length);
  const start = async () => {
    setBusy(true);
    try {
      await api.post('/me/handoff', { reason: reason || 'Customer asked for a support agent', sessionId: sessionId || undefined });
      toast('success', 'You are in the queue', 'An agent will join this chat shortly.');
      onChange();
    } catch (e) {
      toastError(e);
    } finally {
      setBusy(false);
    }
  };
  const send = async () => {
    if (!text.trim() || !handoff) return;
    const t = text;
    setText('');
    try {
      await api.post(`/me/handoff/${handoff.handoff_id}/messages`, { text: t });
      onChange();
    } catch (e) {
      toastError(e);
    }
  };
  if (!active)
    return (
      <div className="space-y-3">
        <p className="text-sm text-slate-700">Chat with a FixNexus support agent. They'll see your recent assistant conversation so you don't have to repeat yourself.</p>
        <Field label="What do you need help with?"><input className="input" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. AC still not cooling after the visit" /></Field>
        <button className="btn-primary" onClick={start} disabled={busy}>{busy ? <Spinner /> : <Headset className="h-4 w-4" />} Connect me to an agent</button>
        {handoff && <p className="text-xs text-slate-500">Last chat {String(handoff.status).toLowerCase()} {timeAgo(handoff.updated_at)}.</p>}
      </div>
    );
  return (
    <div className="relative flex h-[460px] flex-col">
      <div className="mb-2 flex items-center gap-2 rounded-xl bg-slate-900/[0.04] p-2.5 text-sm">
        {handoff.status === 'WAITING' ? <><span className="relative flex h-2.5 w-2.5"><span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-amber-400 opacity-75" /><span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-amber-400" /></span><span className="text-amber-800">Waiting for an agent · you are #{String(handoff.queuePosition || 1)} in line</span></> : <><span className="h-2.5 w-2.5 rounded-full bg-emerald-400" /><span className="text-emerald-800">{String(handoff.claimed_by)} is chatting with you</span></>}
        <Badge className="ml-auto">{handoff.handoff_id}</Badge>
      </div>
      <div ref={scrollRef} onScroll={onScroll} className="chat-scroll flex-1 space-y-2 overflow-y-auto rounded-xl border border-slate-900/[0.06] p-3" aria-live="polite">
        {msgs.map((m) => (
          <div key={m.msg_id} className={`flex ${m.speaker === 'USER' ? 'justify-end' : m.speaker === 'SYSTEM' ? 'justify-center' : ''}`}>
            {m.speaker === 'SYSTEM' ? <span className="rounded-full bg-slate-900/5 px-3 py-1 text-[11px] text-slate-600">{m.text}</span> : (
              <div className={`max-w-[80%] rounded-2xl px-3 py-2 text-sm ${m.speaker === 'USER' ? 'bg-cyan-400/15 text-cyan-900' : 'bg-violet-400/15 text-violet-900'}`}>
                {m.speaker !== 'USER' && <div className="mb-0.5 text-[10px] font-semibold text-violet-700">{m.author}</div>}
                {m.text}
                <div className="mt-0.5 text-[10px] text-slate-600">{fmtDateTime(m.created_at)}</div>
              </div>
            )}
          </div>
        ))}
      </div>
      {showJump && (
        <button type="button" onClick={() => jumpToBottom(true)} className="absolute bottom-14 right-3 z-10 inline-flex items-center gap-1 rounded-full border border-teal-500/30 bg-white/95 px-2.5 py-1 text-xs font-semibold text-teal-800 shadow">
          <ArrowDown className="h-3 w-3" /> Latest
        </button>
      )}
      <form className="mt-2 flex gap-2" onSubmit={(e) => { e.preventDefault(); void send(); }}>
        <input className="input" value={text} onChange={(e) => setText(e.target.value)} placeholder="Type a message…" aria-label="Message to agent" />
        <VoiceDictateButton onText={(t) => setText((x) => (x ? `${x} ${t}` : t))} label="" className="!px-3" />
        <button className="btn-primary px-4" disabled={!text.trim()} aria-label="Send"><Send className="h-4 w-4" /></button>
      </form>
    </div>
  );
}

function CallbackForm({ ticketId, sessionId, onDone }: { ticketId?: string; sessionId?: string; onDone: () => void }) {
  const user = useApp((s) => s.user);
  const [f, setF] = useState({ reason: ticketId ? `About ticket ${ticketId}: ` : '', date: today(), window: '15:00-17:00', language: String(user?.customer?.preferred_language || 'Auto') });
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setBusy(true);
    try {
      const out = await api.post<{ callback: Row }>('/me/callbacks', { reason: f.reason, preferredDate: f.date, preferredWindow: f.window, language: f.language === 'Auto' ? undefined : f.language, ticketId, sessionId });
      toast('success', 'Callback booked', `${out.callback.callback_id} · ${fmtDate(out.callback.preferred_date)} ${out.callback.preferred_window}`);
      setF({ ...f, reason: '' });
      onDone();
    } catch (e) {
      toastError(e, 'Could not book callback');
    } finally {
      setBusy(false);
    }
  };
  return (
    <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      <Field label="What should we call about?">
        <div className="space-y-2">
          <textarea className="input min-h-[90px]" value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} placeholder="Describe it in any language, or tap Dictate" />
          <VoiceDictateButton onText={(t) => setF((x) => ({ ...x, reason: x.reason ? `${x.reason} ${t}` : t }))} />
        </div>
      </Field>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Date"><input type="date" className="input" min={today()} value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></Field>
        <Field label="Time window"><select className="input" value={f.window} onChange={(e) => setF({ ...f, window: e.target.value })}>{WINDOWS.map((w) => <option key={w}>{w}</option>)}</select></Field>
        <Field label="Call me in"><LanguageSelect value={f.language} onChange={(v) => setF({ ...f, language: v })} /></Field>
      </div>
      <button className="btn-primary" disabled={busy || f.reason.trim().length < 3}>{busy ? <Spinner /> : <CalendarCheck className="h-4 w-4" />} Book callback</button>
    </form>
  );
}

function RequestForm({ onDone }: { onDone: () => void }) {
  const [devices, setDevices] = useState<Row[]>([]);
  useEffect(() => void api.get<{ devices: Row[] }>('/me/dashboard').then((d) => setDevices(d.devices)).catch(() => {}), []);
  const [f, setF] = useState({ orderId: '', category: CATEGORIES[0], urgency: 'MEDIUM', description: '', contactPreference: 'PHONE_CALL', preferredWindow: '11:00-13:00' });
  const [lang, setLang] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<Row | null>(null);
  const dev = devices.find((d) => d.order_id === f.orderId);
  const submit = async () => {
    setBusy(true);
    try {
      const out = await api.post<{ request: Row }>('/me/requests', { ...f, orderId: f.orderId || undefined, brand: dev?.brand, applianceType: dev?.appliance_type, modelNumber: dev?.model_number, descriptionLanguage: lang || 'Auto' });
      setDone(out.request);
      onDone();
    } catch (e) {
      toastError(e, 'Could not submit');
    } finally {
      setBusy(false);
    }
  };
  if (done)
    return (
      <motion.div initial={{ opacity: 0, scale: 0.97 }} animate={{ opacity: 1, scale: 1 }} className="space-y-3 text-center">
        <CircleCheck className="mx-auto h-12 w-12 text-emerald-700" />
        <div className="font-display text-xl font-bold text-slate-900">Request {done.request_id} received</div>
        <p className="text-sm text-slate-700">Our support team will {f.contactPreference === 'WHATSAPP' ? 'WhatsApp' : f.contactPreference === 'EMAIL' ? 'email' : 'call'} you {f.urgency === 'EMERGENCY' ? 'right away' : `in the ${f.preferredWindow} window`}. You'll get a notification as it moves.</p>
        <button className="btn-ghost" onClick={() => { setDone(null); setF({ ...f, description: '' }); }}>Raise another</button>
      </motion.div>
    );
  return (
    <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Device"><select className="input" value={f.orderId} onChange={(e) => setF({ ...f, orderId: e.target.value })}><option value="">Not in my wallet / general</option>{devices.map((d) => <option key={d.order_id} value={d.order_id}>{d.nickname} · {d.brand}</option>)}</select></Field>
        <Field label="Category"><select className="input" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}>{CATEGORIES.map((c) => <option key={c}>{c}</option>)}</select></Field>
      </div>
      <Field label="Urgency">
        <Segmented size="sm" value={f.urgency} onChange={(v) => setF({ ...f, urgency: v })} options={[{ value: 'LOW', label: 'Low' }, { value: 'MEDIUM', label: 'Medium' }, { value: 'HIGH', label: 'High' }, { value: 'EMERGENCY', label: <><Siren className="h-3.5 w-3.5" />Emergency</> }]} />
      </Field>
      {f.urgency === 'EMERGENCY' && <p className="rounded-lg border border-rose-400/30 bg-rose-500/10 p-2.5 text-xs text-rose-800">Smoke, sparks, gas smell or shock? Switch off the main power from a safe distance and call 112 first.</p>}
      <Field label="Describe the problem" hint={lang ? `Detected language: ${lang}` : 'Speak or type in any language. At least 10 characters.'}>
        <div className="space-y-2">
          <textarea className="input min-h-[120px]" value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} placeholder="What happened, since when, any error code or sound…" />
          <VoiceDictateButton onText={(t, l) => { setF((x) => ({ ...x, description: x.description ? `${x.description} ${t}` : t })); if (l) setLang(l); }} label="Dictate description" />
        </div>
      </Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Contact me by"><select className="input" value={f.contactPreference} onChange={(e) => setF({ ...f, contactPreference: e.target.value })}><option value="PHONE_CALL">Phone call</option><option value="WHATSAPP">WhatsApp</option><option value="EMAIL">Email</option></select></Field>
        <Field label="Best time"><select className="input" value={f.preferredWindow} onChange={(e) => setF({ ...f, preferredWindow: e.target.value })}>{WINDOWS.map((w) => <option key={w}>{w}</option>)}</select></Field>
      </div>
      <button className="btn-primary" disabled={busy || f.description.trim().length < 10}>{busy ? <Spinner /> : <ClipboardList className="h-4 w-4" />} Send to support team</button>
    </form>
  );
}

export default function Support() {
  const { query } = useRoute();
  const initial = (query.get('open') as 'chat' | 'callback' | 'form') || 'chat';
  const [tab, setTab] = useState<'chat' | 'callback' | 'form'>(initial);
  const { data, loading, reload } = useData(() => api.get<Row>('/me/support'), [], ['handoff_message', 'handoff_updated', 'callback_updated', 'request_updated']);
  useEffect(() => {
    setTab(initial);
  }, [initial]);
  return (
    <div className="space-y-5">
      <SectionHeader icon={<Headset className="h-4 w-4" />} title="Support" subtitle="Real people, when you want them: live chat, a callback at your time, or a written request." />
      <HelplineBar onCallback={() => setTab('callback')} onHuman={() => setTab('chat')} />
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_360px]">
        <div className="card p-5">
          <Segmented value={tab} onChange={setTab} options={[{ value: 'chat', label: <><MessageCircle className="h-4 w-4" />Live agent</> }, { value: 'callback', label: <><PhoneCall className="h-4 w-4" />Callback</> }, { value: 'form', label: <><ClipboardList className="h-4 w-4" />Request form</> }]} />
          <div className="mt-5">
            {loading && !data ? <Skeleton className="h-60" /> : tab === 'chat' ? <LiveChat handoff={(data?.handoff as Row) || null} sessionId={query.get('session') || undefined} onChange={() => reload(true)} />
              : tab === 'callback' ? <CallbackForm ticketId={query.get('ticket') || undefined} sessionId={query.get('session') || undefined} onDone={() => reload(true)} /> : <RequestForm onDone={() => reload(true)} />}
          </div>
        </div>
        <aside className="card p-4">
          <div className="mb-3 flex items-center gap-2 text-sm font-semibold text-slate-900"><History className="h-4 w-4 text-cyan-700" /> Your recent requests</div>
          <ul className="space-y-2">
            {((data?.callbacks as Row[]) || []).map((c) => (
              <li key={c.callback_id} className="card-sub p-3">
                <div className="flex items-center justify-between"><span className="flex items-center gap-1.5 text-xs text-slate-600"><PhoneCall className="h-3 w-3" />{c.callback_id}</span><StatusPill status={String(c.status)} /></div>
                <div className="mt-1 line-clamp-2 text-sm text-slate-800">{c.reason}</div>
                <div className="text-[11px] text-slate-500">{fmtDate(c.preferred_date)} · {c.preferred_window}{c.assigned_agent ? ` · ${c.assigned_agent}` : ''}</div>
              </li>
            ))}
            {((data?.requests as Row[]) || []).map((r) => (
              <li key={r.request_id} className="card-sub p-3">
                <div className="flex items-center justify-between"><span className="flex items-center gap-1.5 text-xs text-slate-600"><ClipboardList className="h-3 w-3" />{r.request_id}</span><StatusPill status={String(r.status)} /></div>
                <div className="mt-1 line-clamp-2 text-sm text-slate-800">{r.description}</div>
                <div className="text-[11px] text-slate-500">{r.category} · {timeAgo(r.created_at)}{r.ticket_id ? ` · ticket ${r.ticket_id}` : ''}</div>
              </li>
            ))}
            {!((data?.callbacks as Row[]) || []).length && !((data?.requests as Row[]) || []).length && <li className="py-6 text-center text-sm text-slate-500"><UserRound className="mx-auto mb-2 h-6 w-6" />Nothing yet.</li>}
          </ul>
        </aside>
      </div>
    </div>
  );
}

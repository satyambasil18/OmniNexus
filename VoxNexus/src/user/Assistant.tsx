import Markdown from '../components/Markdown';
import { AnimatePresence, motion } from 'framer-motion';
import {
  AudioLines, BookOpenCheck, Bot, Camera, CameraOff, CircleCheck, Cpu, FileText, Headset, ImagePlus, Languages, Mic, MicOff, PhoneCall, RefreshCw, ScanLine, Send,
  ShieldAlert, Sparkles, Timer, TriangleAlert, Volume2, Wrench,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api, fileToDataUrl, shrinkImage } from '../lib/api';
import { navigate, useRoute } from '../lib/router';
import type { Row } from '../lib/types';
import { customerLive } from '../live/GeminiLiveClient';
import { toast, toastError, useApp } from '../store/app';
import { useLive } from '../store/live';
import { LevelBars } from '../components/charts';
import { ApplianceIcon, tintFor } from '../components/icons';
import { Badge, Modal, Segmented, Spinner } from '../components/ui';
import { HelplineBar } from '../components/widgets';
import BookingPanel from './BookingPanel';

const TOOL_LABEL: Record<string, string> = {
  identify_appliance: 'Identified device', verify_sticker_read: 'Read sticker', lookup_manual: 'Checked brand manual', search_manual_knowledge: 'Searched manuals',
  start_selffix_guide: 'Started safe self-fix', next_selffix_step: 'Next self-fix step', record_selffix_result: 'Recorded result', check_warranty: 'Checked warranty',
  get_triage_decision: 'Decided next step', get_price_options: 'Compared prices', find_technicians: 'Ranked technicians', get_available_slots: 'Fetched slots', hold_slot: 'Held slot',
  confirm_booking_and_create_ticket: 'Booked technician', set_language_preferences: 'Set language', escalate_to_human: 'Safety escalation', get_my_tickets: 'Looked up tickets',
  get_ticket_status: 'Ticket status', book_callback: 'Booked callback', raise_support_request: 'Raised request', transfer_to_human_agent: 'Transferred to agent', get_support_contacts: 'Shared helpline',
  get_customer_devices: 'Opened wallet', get_customer_appliances: 'Opened wallet', lookup_error_code: 'Checked error code', get_fixing_guideline: 'Loaded fix guide',
  read_sticker_from_frame: 'Read sticker', search_knowledge_rag: 'Searched manuals',
};

const STATE_TEXT: Record<string, string> = { idle: 'Tap to start', connecting: 'Connecting…', listening: 'Listening', thinking: 'Working on it', speaking: 'Speaking', interrupted: 'Go ahead', reconnecting: 'Reconnecting…', error: 'Voice paused' };

function Orb({ state, inRms, outRms }: { state: string; inRms: number; outRms: number }) {
  const lvl = Math.min(1, (state === 'speaking' ? outRms : inRms) * 8);
  const colors = state === 'speaking' ? ['#6366F1', '#F97360'] : state === 'thinking' ? ['#F59E0B', '#F97360'] : state === 'error' ? ['#64748B', '#334155'] : ['#0891B2', '#6366F1'];
  return (
    <div className="relative grid h-40 w-40 place-items-center sm:h-48 sm:w-48">
      {['listening', 'speaking', 'thinking'].includes(state) && [0, 1].map((i) => (
        <span key={i} className="absolute inset-4 rounded-full animate-pulse-ring" style={{ background: `radial-gradient(circle, ${colors[0]}55, transparent 70%)`, animationDelay: `${i * 0.8}s` }} />
      ))}
      <motion.div className="relative h-full w-full rounded-full" animate={{ scale: 0.82 + lvl * 0.2, rotate: state === 'thinking' ? 360 : 0 }} transition={state === 'thinking' ? { rotate: { repeat: Infinity, duration: 2.4, ease: 'linear' } } : { type: 'spring', damping: 12 }}
        style={{ background: `conic-gradient(from 0deg, ${colors[0]}, ${colors[1]}, ${colors[0]})`, filter: `blur(${state === 'idle' ? 0 : 1}px)`, boxShadow: `0 0 ${40 + lvl * 60}px ${colors[0]}66` }}>
        <div className="absolute inset-[10%] rounded-full bg-white/85 backdrop-blur" />
        <div className="absolute inset-0 grid place-items-center">
          {state === 'thinking' ? <Cpu className="h-10 w-10 text-amber-800" /> : state === 'speaking' ? <Volume2 className="h-10 w-10 text-pink-800" /> : state === 'error' ? <MicOff className="h-10 w-10 text-slate-600" /> : <Mic className="h-10 w-10 text-cyan-800" />}
        </div>
      </motion.div>
    </div>
  );
}

export default function Assistant() {
  const { query } = useRoute();
  const meta = useApp((s) => s.meta);
  const health = useApp((s) => s.health);
  const live = useLive();
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [devices, setDevices] = useState<Row[]>([]);
  const [bookingOpen, setBookingOpen] = useState(false);
  const [sticker, setSticker] = useState<Row | null>(null);
  const [scanning, setScanning] = useState(false);
  const [noisy, setNoisy] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const frameTimer = useRef<number>();
  const fileRef = useRef<HTMLInputElement>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const voiceOn = !['idle', 'error'].includes(live.turnState);
  const lang = meta?.languages.find((l) => l.code === live.detectedLanguage);

  const newSession = useCallback(async (orderId?: string) => {
    await customerLive.stop().catch(() => {});
    live.reset();
    const out = await api.post<{ session: Row }>('/me/sessions', { channel: 'VOICE', languageMode: 'Auto', orderId });
    live.setSession(String(out.session.session_id), out.session);
    const dev = orderId ? devices.find((d) => d.order_id === orderId) : null;
    live.append({ speaker: 'AI', text: dev ? `Hi! I've opened your ${dev.nickname} (${dev.brand} ${dev.model_number}). Tell me what's wrong in any language, or show it to the camera.` : 'Hi! Tell me what is wrong, in any language you like. You can also show me the device or its sticker on camera.' });
  }, [devices]); // eslint-disable-line react-hooks/exhaustive-deps

  // boot
  useEffect(() => {
    (async () => {
      try {
        const d = await api.get<{ devices: Row[] }>('/me/dashboard');
        setDevices(d.devices);
        const order = query.get('order') || undefined;
        if (!live.sessionId || order) {
          await customerLive.stop().catch(() => {});
          live.reset();
          const out = await api.post<{ session: Row }>('/me/sessions', { channel: 'VOICE', languageMode: 'Auto', orderId: order });
          live.setSession(String(out.session.session_id), out.session);
          const dev = order ? d.devices.find((x) => x.order_id === order) : null;
          live.append({ speaker: 'AI', text: dev ? `Hi! I've opened your ${dev.nickname} (${dev.brand} ${dev.model_number}). Tell me what's wrong in any language, or show it to the camera.` : 'Hi! Tell me what is wrong, in any language you like. You can also show me the device or its sticker on camera.' });
        }
        const m = query.get('mode');
        // Health may still be loading on first paint: ask the server instead of assuming "no key".
        const h = useApp.getState().health ?? (await api.get<{ hasGeminiKey: boolean }>('/health').catch(() => null));
        if (m === 'text' || !h?.hasGeminiKey) live.setMode('text');
        else live.setMode('voice');
        if (query.get('camera') === '1') await startCamera();
        // Buttons like "Talk to FixNexus" pass start=1 so voice begins right away (the click is the user gesture).
        if (m !== 'text' && h?.hasGeminiKey && query.get('start') === '1') void startVoice();
      } catch (e) {
        toastError(e, 'Could not start the assistant');
      }
    })();
    return () => {
      stopCamera();
      void customerLive.stop();
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [live.transcript.length, live.interim]);

  const refreshSession = async () => {
    if (!live.sessionId) return;
    const s = await api.get<{ session: Row }>(`/me/sessions/${live.sessionId}`).catch(() => null);
    if (s) live.applySession(s.session);
  };

  // ---------------- voice
  const startVoice = async () => {
    const sessionId = useLive.getState().sessionId;
    if (!sessionId) return;
    const h = useApp.getState().health ?? (await api.get<{ hasGeminiKey: boolean }>('/health').catch(() => null));
    if (!h?.hasGeminiKey) {
      toast('warning', 'Voice needs a Gemini API key', 'This server runs in offline mode. Text chat still works with the rules engine.');
      live.setMode('text');
      return;
    }
    live.setError(null);
    try {
      await customerLive.start({ role: 'USER', sessionId, withMic: true, noisyRoom: noisy }, {
        onState: live.setTurn,
        onLevels: live.setLevels,
        onTranscript: (sp, t, fin) => live.upsertTurn(sp, t, fin),
        onInterim: live.setInterim,
        onInterrupted: live.markCutOff,
        onLatency: live.recordLatency,
        onError: (m) => live.setError(m),
        onNotice: live.setToastMsg,
        onTool: (name, result, session) => {
          live.setTools([name, ...useLive.getState().lastTools].slice(0, 8));
          if (session) live.applySession(session);
          if (name === 'confirm_booking_and_create_ticket' && result.status === 'ticket_created') {
            live.setBooked(result.ticket as Row);
            toast('success', 'Technician booked', String((result.ticket as Row).ticket_id));
          }
          if (name === 'transfer_to_human_agent' || name === 'escalate_to_human') toast('info', 'Connecting you to a person', 'Open Support to chat with the agent.');
          if (name === 'book_callback' && result.status === 'callback_booked') toast('success', 'Callback booked', `${result.date} ${result.window}`);
        },
      });
      if (useLive.getState().cameraOn) startFrames();
    } catch (e) {
      live.setError(e instanceof Error ? e.message : String(e));
      live.setTurn('error');
    }
  };
  const stopVoice = async () => {
    await customerLive.stop();
    void refreshSession();
  };

  // ---------------- camera
  const startFrames = () => {
    window.clearInterval(frameTimer.current);
    frameTimer.current = window.setInterval(() => {
      const v = videoRef.current;
      const c = canvasRef.current;
      if (!customerLive.isConnected() || !v || !c || v.videoWidth === 0) return;
      const scale = Math.min(1, 640 / v.videoWidth);
      c.width = v.videoWidth * scale;
      c.height = v.videoHeight * scale;
      c.getContext('2d')!.drawImage(v, 0, 0, c.width, c.height);
      const b64 = c.toDataURL('image/jpeg', 0.6).split(',')[1];
      if (b64) customerLive.sendVideoFrame(b64);
    }, 1000);
  };
  const startCamera = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } } });
      streamRef.current = stream;
      live.setCamera(true);
      window.setTimeout(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          void videoRef.current.play();
        }
      }, 50);
      startFrames();
    } catch {
      toast('warning', 'Camera unavailable', 'Allow camera access, or upload a photo of the sticker instead.');
    }
  };
  const stopCamera = () => {
    window.clearInterval(frameTimer.current);
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    live.setCamera(false);
  };
  const snapFrame = (): string | null => {
    const v = videoRef.current;
    const c = canvasRef.current;
    if (!v || !c || !v.videoWidth) return null;
    c.width = v.videoWidth;
    c.height = v.videoHeight;
    c.getContext('2d')!.drawImage(v, 0, 0);
    return c.toDataURL('image/jpeg', 0.88);
  };
  const analyse = async (dataUrl: string) => {
    if (!live.sessionId) return;
    setScanning(true);
    try {
      const small = await shrinkImage(dataUrl, 1280);
      const out = await api.post<{ result: Row; session: Row }>('/me/vision/sticker', { sessionId: live.sessionId, dataUrl: small });
      setSticker(out.result);
      live.applySession(out.session);
      if (customerLive.isConnected()) customerLive.sendImage('This is the photo I just took of my device or its sticker. Read it and continue.', small.split(',')[1]);
    } catch (e) {
      toastError(e, 'Could not read the photo');
    } finally {
      setScanning(false);
    }
  };
  const confirmSticker = async () => {
    if (!live.sessionId || !sticker) return;
    const out = await api.patch<{ session: Row }>(`/me/sessions/${live.sessionId}`, { brand: sticker.brand, applianceType: sticker.appliance_type, modelNumber: sticker.model_number, serialNumber: sticker.serial_number, errorCode: sticker.error_code, stickerVerified: true });
    live.applySession(out.session);
    live.append({ speaker: 'SYSTEM', text: `Confirmed from photo: ${[sticker.brand, sticker.appliance_type, sticker.model_number, sticker.error_code].filter(Boolean).join(' · ')}` });
    setSticker(null);
  };

  // ---------------- text
  const sendText = async (msg?: string) => {
    const t = (msg ?? text).trim();
    if (!t || !live.sessionId) return;
    setText('');
    if (live.mode === 'voice' && customerLive.isConnected()) {
      live.append({ speaker: 'USER', text: t });
      customerLive.sendText(t);
      return;
    }
    live.append({ speaker: 'USER', text: t });
    setSending(true);
    try {
      const out = await api.post<{ reply: string; mode: string; language: string; tools: Array<{ name: string }>; suggestedActions: string[]; session: Row; latencyMs: number }>('/me/chat', { sessionId: live.sessionId, text: t });
      live.append({ speaker: 'AI', text: out.reply, language: out.language, tools: out.tools.map((x) => x.name) });
      if (out.mode === 'OFFLINE_RULES' && !['English', 'Hinglish', 'Auto'].includes(out.language) && !useLive.getState().transcript.some((m) => m.id === 'offline-note'))
        live.append({ id: 'offline-note', speaker: 'SYSTEM', text: `Understood your ${out.language}. This server is in offline rules mode, so replies are in English. With a Gemini key, FixNexus answers in ${out.language} by voice and text.` });
      live.setTools([...out.tools.map((x) => x.name).reverse(), ...useLive.getState().lastTools].slice(0, 8));
      live.setSuggested(out.suggestedActions);
      live.applySession(out.session);
      live.setDetected(out.language);
      live.recordLatency(out.latencyMs);
      const booked = out.tools.find((x) => x.name === 'confirm_booking_and_create_ticket') as unknown as { result?: Row } | undefined;
      if (booked?.result?.ticket) live.setBooked(booked.result.ticket as Row);
    } catch (e) {
      live.append({ speaker: 'SYSTEM', text: `I couldn't reach the assistant (${e instanceof Error ? e.message : 'error'}). You can call ${meta?.helpline.helpline} or book a callback.` });
      live.setSuggested(['CALL_HELPLINE', 'BOOK_CALLBACK']);
    } finally {
      setSending(false);
    }
  };

  const pickDevice = async (orderId: string) => {
    if (!live.sessionId) return;
    const d = devices.find((x) => x.order_id === orderId);
    if (!d) return;
    const out = await api.patch<{ session: Row }>(`/me/sessions/${live.sessionId}`, { orderId, brand: d.brand, applianceType: d.appliance_type, modelNumber: d.model_number, serialNumber: d.serial_number });
    live.applySession(out.session);
    live.append({ speaker: 'SYSTEM', text: `Selected ${d.nickname}: ${d.brand} ${d.model_number}` });
    if (customerLive.isConnected()) customerLive.sendText(`I'm talking about my ${d.nickname}: ${d.brand} ${d.appliance_type}, model ${d.model_number}, serial ${d.serial_number}.`);
  };

  const action = async (a: string) => {
    if (a === 'BOOK_TECHNICIAN') setBookingOpen(true);
    else if (a === 'TALK_TO_HUMAN') navigate('support', '', { open: 'chat', session: live.sessionId || '' });
    else if (a === 'BOOK_CALLBACK') navigate('support', '', { open: 'callback', session: live.sessionId || '' });
    else if (a === 'CALL_HELPLINE') window.location.href = `tel:${meta?.helpline.helpline.replace(/[^0-9+]/g, '')}`;
    else if (a === 'OPEN_TICKETS') navigate('tickets');
    else if (a === 'START_SELF_FIX') void sendText('Guide me through the safe self-fix steps, one at a time.');
    else if (a === 'ADD_DEVICE') navigate('home');
  };

  const s = live.session || {};
  const citation = (() => {
    try {
      return JSON.parse(String(s.manual_citation_json || 'null')) as Row | null;
    } catch {
      return null;
    }
  })();
  const avgLatency = live.latencies.length ? Math.round(live.latencies.reduce((a, b) => a + b, 0) / live.latencies.length) : null;
  const typeIcon = meta?.applianceTypes.find((t) => t.name === s.appliance_type);
  const safety = Number(s.safety_triggered) === 1;

  const SUGGEST_LABEL: Record<string, [string, JSX.Element]> = {
    BOOK_TECHNICIAN: ['See price & book', <Wrench key="w" className="h-3.5 w-3.5" />], TALK_TO_HUMAN: ['Chat with a person', <Headset key="h" className="h-3.5 w-3.5" />],
    BOOK_CALLBACK: ['Book a callback', <PhoneCall key="p" className="h-3.5 w-3.5" />], CALL_HELPLINE: [`Call ${meta?.helpline.helpline}`, <PhoneCall key="c" className="h-3.5 w-3.5" />],
    START_SELF_FIX: ['Try safe self-fix', <Sparkles key="s" className="h-3.5 w-3.5" />], OPEN_TICKETS: ['My tickets', <FileText key="f" className="h-3.5 w-3.5" />], ADD_DEVICE: ['Add device', <ImagePlus key="i" className="h-3.5 w-3.5" />],
  };
  const quick = ['Mera AC thanda nahi kar raha, E1 blink ho raha hai', 'Washing machine drain nahi ho raha', 'என் ஃப்ரிட்ஜ் குளிரவில்லை', 'Printer shows offline in the app', 'Microwave se dhuan aa raha hai', 'What is the status of my ticket?'];

  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_360px]">
      <section className="card flex min-h-[70vh] flex-col overflow-hidden">
        {/* top bar */}
        <div className="flex flex-wrap items-center gap-2 border-b border-slate-900/[0.06] p-3">
          <Segmented size="sm" value={live.mode} onChange={(m) => { if (m === 'text' && voiceOn) void stopVoice(); live.setMode(m); }} options={[{ value: 'voice', label: <><AudioLines className="h-3.5 w-3.5" />Voice + camera</> }, { value: 'text', label: <><Send className="h-3.5 w-3.5" />Text</> }]} />
          <Badge tone="cyan"><Languages className="h-3 w-3" />{live.detectedLanguage === 'Auto' ? 'Auto language' : `${lang?.label || live.detectedLanguage}`}</Badge>
          {avgLatency !== null && <Badge tone={avgLatency < 1200 ? 'emerald' : 'amber'}><Timer className="h-3 w-3" />{avgLatency} ms</Badge>}
          <button className="btn-ghost btn-sm ml-auto" onClick={() => newSession(query.get('order') || undefined)}><RefreshCw className="h-3.5 w-3.5" /> New chat</button>
        </div>

        {/* voice stage */}
        <AnimatePresence initial={false}>
          {live.mode === 'voice' && (
            <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} className="border-b border-slate-900/[0.06]">
              <div className="grid items-center gap-4 p-4 sm:grid-cols-[auto_1fr]">
                <button onClick={voiceOn ? stopVoice : startVoice} className="mx-auto rounded-full focus-visible:outline-offset-4" aria-label={voiceOn ? 'Stop voice' : 'Start voice'}>
                  <Orb state={live.turnState} inRms={live.inputRms} outRms={live.outputRms} />
                </button>
                <div className="min-w-0 space-y-3">
                  <div>
                    <div className="font-display text-xl font-semibold text-slate-900">{STATE_TEXT[live.turnState]}</div>
                    <div className="text-sm text-slate-600">{voiceOn ? 'Speak naturally in any language. Interrupt any time. I switch languages automatically.' : 'Gemini Live voice with live camera. Tap the orb to start.'}</div>
                  </div>
                  <div className="flex items-center gap-4"><LevelBars level={live.inputRms} /><LevelBars level={live.outputRms} color="#F97360" /></div>
                  <div className="flex flex-wrap gap-2">
                    <button className={voiceOn ? 'btn-danger btn-sm' : 'btn-primary btn-sm'} onClick={voiceOn ? stopVoice : startVoice}>{voiceOn ? <><MicOff className="h-4 w-4" />End voice</> : <><Mic className="h-4 w-4" />Start voice</>}</button>
                    <button className="btn-ghost btn-sm" onClick={live.cameraOn ? stopCamera : startCamera}>{live.cameraOn ? <><CameraOff className="h-4 w-4" />Camera off</> : <><Camera className="h-4 w-4" />Camera on</>}</button>
                    <button className="btn-ghost btn-sm" onClick={() => { const f = snapFrame(); if (f) void analyse(f); else fileRef.current?.click(); }} disabled={scanning}>{scanning ? <Spinner /> : <ScanLine className="h-4 w-4" />}Read sticker</button>
                    <label className="flex cursor-pointer items-center gap-1.5 text-xs text-slate-600"><input type="checkbox" className="accent-cyan-400" checked={noisy} onChange={(e) => setNoisy(e.target.checked)} />Noisy room</label>
                  </div>
                  {live.error && <p className="flex items-start gap-2 rounded-lg border border-amber-400/25 bg-amber-500/10 p-2 text-xs text-amber-800"><TriangleAlert className="h-4 w-4 shrink-0" />{live.error}</p>}
                  {live.toastMsg && <p className="text-xs text-cyan-700">{live.toastMsg}</p>}
                </div>
              </div>
              {live.cameraOn && (
                <div className="relative mx-4 mb-4 overflow-hidden rounded-2xl border border-slate-900/10 bg-black">
                  <video ref={videoRef} playsInline muted className="max-h-72 w-full object-cover" />
                  <div className="pointer-events-none absolute inset-6 rounded-xl border-2 border-dashed border-cyan-300/50" />
                  <span className="absolute left-3 top-3 flex items-center gap-1.5 rounded-full bg-slate-900/70 px-2 py-1 text-[10px] font-semibold text-rose-700"><span className="h-1.5 w-1.5 animate-pulse rounded-full bg-rose-400" />{customerLive.isConnected() ? 'Streaming to Gemini · 1 fps' : 'Preview'}</span>
                </div>
              )}
            </motion.div>
          )}
        </AnimatePresence>
        <canvas ref={canvasRef} className="hidden" />
        <input ref={fileRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={async (e) => { const f = e.target.files?.[0]; if (f) void analyse(await fileToDataUrl(f)); e.target.value = ''; }} />

        {/* transcript */}
        <div className="flex-1 space-y-3 overflow-y-auto p-4" aria-live="polite">
          {live.transcript.map((m) => (
            <motion.div key={m.id} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} className={`flex gap-2.5 ${m.speaker === 'USER' ? 'justify-end' : ''}`}>
              {m.speaker !== 'USER' && <div className={`mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-lg ${m.speaker === 'SYSTEM' ? 'bg-slate-900/5 text-slate-600' : 'bg-gradient-to-br from-teal-500 to-indigo-500 text-white'}`}>{m.speaker === 'SYSTEM' ? <CircleCheck className="h-4 w-4" /> : <Bot className="h-4 w-4" />}</div>}
              <div className={`max-w-[82%] rounded-2xl px-3.5 py-2.5 text-sm ${m.speaker === 'USER' ? 'rounded-tr-sm bg-cyan-400/15 text-cyan-900' : m.speaker === 'SYSTEM' ? 'border border-slate-900/5 bg-slate-900/[0.03] text-xs text-slate-600' : 'rounded-tl-sm bg-slate-900/[0.06] text-slate-900'}`}>
                {m.speaker === 'AI' && m.final ? <Markdown text={m.text + (m.cutOff ? ' …' : '')} className="!text-sm" /> : <div className="whitespace-pre-wrap">{m.text}{m.cutOff && <span className="text-slate-500"> …</span>}{!m.final && <span className="ml-0.5 inline-block h-3 w-1 animate-pulse bg-current align-middle" />}</div>}
                {m.tools && m.tools.length > 0 && <div className="mt-1.5 flex flex-wrap gap-1">{m.tools.map((t, i) => <span key={t + i} className="rounded-md bg-violet-400/10 px-1.5 py-0.5 text-[10px] text-violet-800">{TOOL_LABEL[t] || t}</span>)}</div>}
                <div className="mt-1 text-[10px] text-slate-500">{m.at}</div>
              </div>
            </motion.div>
          ))}
          {live.interim && <div className="flex justify-end"><div className="max-w-[82%] rounded-2xl rounded-tr-sm border border-dashed border-cyan-400/30 px-3.5 py-2 text-sm italic text-cyan-800/70">{live.interim}</div></div>}
          {sending && <div className="flex items-center gap-2 text-xs text-slate-500"><Spinner className="h-3.5 w-3.5" />Checking manuals, warranty and technicians…</div>}
          <div ref={endRef} />
        </div>

        {/* actions + composer */}
        <div className="border-t border-slate-900/[0.06] p-3">
          {live.suggested.length > 0 && (
            <div className="mb-2 flex flex-wrap gap-1.5">{live.suggested.map((a) => <button key={a} onClick={() => action(a)} className="chip border-cyan-400/30 bg-cyan-400/10 text-cyan-800 hover:bg-cyan-400/20">{SUGGEST_LABEL[a]?.[1]}{SUGGEST_LABEL[a]?.[0] || a}</button>)}</div>
          )}
          {live.transcript.length <= 2 && (
            <div className="mb-2 flex gap-1.5 overflow-x-auto pb-1">{quick.map((q) => <button key={q} onClick={() => sendText(q)} className="chip shrink-0 border-slate-900/10 bg-slate-900/[0.03] text-slate-700 hover:text-slate-900">{q}</button>)}</div>
          )}
          <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); void sendText(); }}>
            <button type="button" onClick={() => fileRef.current?.click()} className="btn-ghost px-3" aria-label="Upload a photo"><ImagePlus className="h-4 w-4" /></button>
            <input className="input" value={text} onChange={(e) => setText(e.target.value)} placeholder={live.mode === 'voice' && voiceOn ? 'Or type while talking…' : 'Describe the problem in any language…'} aria-label="Message" />
            <button className="btn-primary px-4" disabled={!text.trim() || sending} aria-label="Send"><Send className="h-4 w-4" /></button>
          </form>
        </div>
      </section>

      {/* case panel */}
      <aside className="space-y-4">
        {safety && (
          <div className="rounded-2xl border border-rose-400/40 bg-rose-500/15 p-4">
            <div className="flex items-center gap-2 font-semibold text-rose-800"><ShieldAlert className="h-5 w-5" /> Safety first</div>
            <p className="mt-1 text-sm text-rose-800/90">Switch off the main power (MCB) from a safe distance and keep everyone away. A specialist is being connected.</p>
            <div className="mt-3 flex gap-2"><a className="btn-danger btn-sm" href="tel:112">Emergency 112</a><button className="btn-ghost btn-sm" onClick={() => action('TALK_TO_HUMAN')}>Open live chat</button></div>
          </div>
        )}
        <div className="card p-4">
          <div className="mb-3 flex items-center justify-between"><div className="text-sm font-semibold text-slate-900">Your case</div>{Number(s.sticker_verified) === 1 && <Badge tone="emerald"><CircleCheck className="h-3 w-3" />Sticker verified</Badge>}</div>
          <div className="flex items-center gap-3">
            <div className={`grid h-12 w-12 place-items-center rounded-2xl bg-gradient-to-br ${tintFor(typeIcon?.category)}`}><ApplianceIcon name={typeIcon?.icon} className="h-6 w-6" /></div>
            <div className="min-w-0">
              <div className="truncate font-semibold text-slate-900">{s.appliance_type ? `${s.brand || 'Brand?'} ${String(s.appliance_type).split(' (')[0]}` : 'Device not identified yet'}</div>
              <div className="truncate text-xs text-slate-600">{s.model_number ? `Model ${s.model_number}` : 'Pick from your wallet or show the sticker'}{s.error_code ? ` · Code ${s.error_code}` : ''}</div>
            </div>
          </div>
          <select className="input mt-3 text-xs" value={String(s.order_id || '')} onChange={(e) => e.target.value && pickDevice(e.target.value)} aria-label="Choose a device from your wallet">
            <option value="">Choose from my devices…</option>
            {devices.map((d) => <option key={d.order_id} value={d.order_id}>{d.nickname} · {d.brand} {d.model_number}</option>)}
          </select>
          {s.issue_summary && <p className="mt-3 rounded-lg bg-slate-900/[0.04] p-2.5 text-xs text-slate-700">“{String(s.issue_summary)}”</p>}
          {s.triage_decision && (
            <div className="mt-3 flex items-center gap-2 text-xs"><span className="text-slate-600">Decision</span><Badge tone={String(s.triage_decision).includes('ESCALATE') ? 'rose' : s.triage_decision === 'SELF_FIX' ? 'emerald' : 'violet'}>{String(s.triage_decision).replace(/_/g, ' ')}</Badge></div>
          )}
          {citation?.citation && (
            <div className="mt-3 rounded-xl border border-cyan-400/20 bg-cyan-400/[0.05] p-3 text-xs">
              <div className="mb-1 flex items-center gap-1.5 font-semibold text-cyan-800"><BookOpenCheck className="h-3.5 w-3.5" />Grounded in manual</div>
              <div className="text-slate-700">{String(citation.meaning || '')}</div>
              <div className="mt-1 font-mono text-[10px] text-slate-600">{String(citation.citation)}</div>
            </div>
          )}
          <button className="btn-primary mt-4 w-full" disabled={!s.appliance_type} onClick={() => setBookingOpen(true)}><Wrench className="h-4 w-4" /> See price & book technician</button>
          {live.bookedTicket && <button className="btn-ghost mt-2 w-full" onClick={() => navigate('tickets', String(live.bookedTicket!.ticket_id))}><FileText className="h-4 w-4" /> Track {String(live.bookedTicket.ticket_id)}</button>}
        </div>

        {live.lastTools.length > 0 && (
          <div className="card p-4">
            <div className="mb-2 text-sm font-semibold text-slate-900">What I just did</div>
            <ol className="space-y-1.5">
              {live.lastTools.map((t, i) => <li key={t + i} className="flex items-center gap-2 text-xs text-slate-700"><span className={`h-1.5 w-1.5 rounded-full ${i === 0 ? 'bg-cyan-400' : 'bg-slate-600'}`} />{TOOL_LABEL[t] || t}</li>)}
            </ol>
          </div>
        )}

        <div className="card p-4">
          <div className="mb-2 text-sm font-semibold text-slate-900">Prefer a person?</div>
          <p className="mb-3 text-xs text-slate-600">The agent sees this conversation, so you won't need to repeat yourself.</p>
          <div className="grid grid-cols-2 gap-2">
            <button className="btn-ghost btn-sm" onClick={() => action('TALK_TO_HUMAN')}><Headset className="h-4 w-4" />Live agent</button>
            <button className="btn-ghost btn-sm" onClick={() => action('BOOK_CALLBACK')}><PhoneCall className="h-4 w-4" />Callback</button>
          </div>
        </div>
        <HelplineBar compact />
      </aside>

      <BookingPanel open={bookingOpen} onClose={() => { setBookingOpen(false); void refreshSession(); }} />
      <Modal open={Boolean(sticker)} onClose={() => setSticker(null)} title="Is this right?" subtitle="Gemini read this from your photo. Confirm before we use it." icon={<ScanLine className="h-5 w-5" />}>
        {sticker && (
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-2 text-sm">
              {[['Brand', sticker.brand], ['Device', sticker.appliance_type], ['Model', sticker.model_number], ['Serial', sticker.serial_number], ['Error / LED', sticker.error_code || sticker.led_state], ['What I see', sticker.damage_or_symptom]].map(([k, v]) => (
                <div key={String(k)} className="card-sub p-2.5"><div className="text-[11px] text-slate-600">{k}</div><div className="truncate text-slate-900">{String(v || '—')}</div></div>
              ))}
            </div>
            {sticker.safety_concern && <p className="rounded-lg border border-rose-400/30 bg-rose-500/10 p-2.5 text-xs text-rose-800"><ShieldAlert className="mr-1 inline h-3.5 w-3.5" />Possible safety issue in the photo. Switch off power before touching.</p>}
            {Number(sticker.confidence) < 0.65 && <p className="text-xs text-amber-800">{String(sticker.quality_tip || 'The photo is unclear. Hold the phone 10 cm from the sticker and avoid glare.')}</p>}
            <div className="flex justify-end gap-2"><button className="btn-ghost" onClick={() => { setSticker(null); fileRef.current?.click(); }}>Retake</button><button className="btn-primary" onClick={confirmSticker}><CircleCheck className="h-4 w-4" />Yes, use this</button></div>
          </div>
        )}
      </Modal>
    </div>
  );
}

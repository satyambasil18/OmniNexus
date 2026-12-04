import { motion } from 'framer-motion';
import { BadgeCheck, BookOpenCheck, Brain, CalendarCheck, Camera, MapPinned, MessageCircle, type LucideIcon } from 'lucide-react';

export const FLOW_STEPS: Array<{ key: string; label: string; sub: string; color: string; Icon: LucideIcon }> = [
  { key: 'show', label: 'Show', sub: 'Camera · sticker', color: '#0D9488', Icon: Camera },
  { key: 'say', label: 'Say', sub: 'Any language', color: '#0891B2', Icon: MessageCircle },
  { key: 'understand', label: 'Understand', sub: 'Gemini Live', color: '#4F46E5', Icon: Brain },
  { key: 'ground', label: 'Ground', sub: 'Brand manual', color: '#7C3AED', Icon: BookOpenCheck },
  { key: 'decide', label: 'Decide', sub: 'Warranty · price', color: '#F97360', Icon: BadgeCheck },
  { key: 'book', label: 'Book', sub: 'Technician slot', color: '#F59E0B', Icon: CalendarCheck },
  { key: 'track', label: 'Track', sub: 'Ticket · OTP', color: '#10B981', Icon: MapPinned },
];

/** 2D version of the repair journey (also the fallback when WebGL is unavailable). */
export default function FlowStrip({ active = 2 }: { active?: number }) {
  return (
    <div className="flex items-start justify-between gap-1 overflow-x-auto p-4" aria-label="Repair journey">
      {FLOW_STEPS.map((s, i) => (
        <div key={s.key} className="flex items-start gap-1">
          <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.06 }} className="flex w-[72px] flex-col items-center text-center">
            <span className="grid h-10 w-10 place-items-center rounded-2xl" style={{ background: i <= active ? s.color : '#F1F5F9', color: i <= active ? '#fff' : '#94A3B8', boxShadow: i === active ? `0 6px 18px -4px ${s.color}` : 'none' }}>
              <s.Icon className="h-4.5 w-4.5" style={{ width: 18, height: 18 }} />
            </span>
            <span className={`mt-1.5 text-[11px] font-semibold ${i <= active ? 'text-slate-900' : 'text-slate-400'}`}>{s.label}</span>
            <span className="text-[9.5px] leading-tight text-slate-500">{s.sub}</span>
          </motion.div>
          {i < FLOW_STEPS.length - 1 && <span className="mt-5 h-0.5 w-3 rounded-full sm:w-5" style={{ background: i < active ? s.color : '#E2E8F0' }} />}
        </div>
      ))}
    </div>
  );
}

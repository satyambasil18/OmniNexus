import { motion } from 'framer-motion';
import { BadgeCheck, BookOpenCheck, Brain, CalendarCheck, Camera, MapPinned, MessageCircle, type LucideIcon } from 'lucide-react';

export interface FlowStep {
  key: string;
  label: string;
  sub: string;
  detail: string;
  color: string;
  Icon: LucideIcon;
}

export const FLOW_STEPS: FlowStep[] = [
  { key: 'show', label: 'Show', sub: 'Camera · sticker', detail: 'Show: point your camera at the appliance or silver model sticker.', color: '#38BDF8', Icon: Camera },
  { key: 'say', label: 'Say', sub: 'Any language', detail: 'Say: describe the issue naturally in Hinglish, Tamil, or 28+ languages.', color: '#0B57D0', Icon: MessageCircle },
  { key: 'understand', label: 'Understand', sub: 'Gemini Live', detail: 'Understand: Gemini Live reads the model sticker and fault code.', color: '#6D28D9', Icon: Brain },
  { key: 'ground', label: 'Ground', sub: 'Brand manual', detail: "Ground: we find the exact line in your brand's manual with a visible clause citation.", color: '#A78BFA', Icon: BookOpenCheck },
  { key: 'decide', label: 'Decide', sub: 'Warranty · price', detail: 'Decide: checks safety hazards, warranty status, and recommends safe next steps.', color: '#EA580C', Icon: BadgeCheck },
  { key: 'book', label: 'Book', sub: 'Technician slot', detail: 'Book: compares brand vs 80% FixNexus rate and books only after you confirm.', color: '#0B57D0', Icon: CalendarCheck },
  { key: 'track', label: 'Track', sub: 'Ticket · OTP', detail: 'Track: follow technician arrival, protected visit OTP, and translated service brief.', color: '#047857', Icon: MapPinned },
];

/** 2D interactive version of the repair journey (supports both dark navy AI stage and light surfaces). */
export default function FlowStrip({
  active = 3,
  onSelectStep,
  compact = false,
  theme = 'light',
}: {
  active?: number;
  onSelectStep?: (index: number, step: FlowStep) => void;
  compact?: boolean;
  theme?: 'light' | 'navy';
}) {
  const navy = theme === 'navy';
  return (
    <div className={`flex items-start justify-between gap-1 overflow-x-auto ${compact ? 'px-3 py-2' : 'p-4'}`} aria-label="Repair journey">
      {FLOW_STEPS.map((s, i) => {
        const isCurrent = i === active;
        const isDone = i < active;
        const on = isDone || isCurrent;
        return (
          <div key={s.key} className="flex items-start gap-1">
            <motion.button
              type="button"
              onClick={() => onSelectStep?.(i, s)}
              whileHover={onSelectStep ? { y: -2 } : undefined}
              whileTap={onSelectStep ? { scale: 0.96 } : undefined}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: i * 0.04 }}
              disabled={!onSelectStep}
              aria-current={isCurrent ? 'step' : undefined}
              className={`group flex ${compact ? 'w-[66px]' : 'w-[76px]'} flex-col items-center rounded-xl p-1 text-center transition ${
                onSelectStep ? (navy ? 'cursor-pointer hover:bg-stage-navy-surface/70' : 'cursor-pointer hover:bg-slate-900/[0.04]') : 'cursor-default'
              }`}
            >
              <span
                className={`relative grid ${compact ? 'h-8 w-8 rounded-full' : 'h-10 w-10 rounded-full'} place-items-center transition-transform ${isCurrent ? 'scale-105' : ''}`}
                style={{
                  background: isCurrent ? (navy ? '#A78BFA' : s.color) : isDone ? (navy ? '#1E293B' : s.color) : navy ? '#1E293B' : '#E2E8F0',
                  color: isCurrent ? (navy ? '#0F172A' : '#FFFFFF') : isDone ? (navy ? '#38BDF8' : '#FFFFFF') : navy ? '#94A3B8' : '#334155',
                  border: navy ? `1.5px solid ${isCurrent ? '#38BDF8' : isDone ? '#38BDF8' : '#334155'}` : 'none',
                  boxShadow: isCurrent ? `0 8px 20px -4px ${s.color}99` : 'none',
                }}
              >
                {isCurrent && <span className="absolute -inset-1 rounded-full animate-pulse opacity-45" style={{ border: `2px solid ${navy ? '#38BDF8' : s.color}` }} />}
                <s.Icon style={{ width: compact ? 15 : 18, height: compact ? 15 : 18 }} />
              </span>
              <span className={`mt-1.5 text-[11px] font-semibold ${navy ? (isCurrent ? 'text-stage-on-navy' : 'text-stage-on-navy-muted') : on ? 'text-light-on-surface' : 'text-light-on-surface-variant'}`}>
                {s.label}
              </span>
              {!compact && (
                <span className={`text-[10.5px] font-medium leading-tight ${navy ? 'text-stage-on-navy-muted' : 'text-light-on-surface-variant'}`}>
                  {s.sub}
                </span>
              )}
            </motion.button>
            {i < FLOW_STEPS.length - 1 && (
              <span
                className={`${compact ? 'mt-5' : 'mt-6'} h-0.5 w-3 rounded-full transition-colors sm:w-5`}
                style={{ background: i < active ? (navy ? '#38BDF8' : s.color) : navy ? '#334155' : '#CBD5E1' }}
              />
            )}
          </div>
        );
      })}
    </div>
  );
}

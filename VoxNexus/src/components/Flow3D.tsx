import { motion, useReducedMotion } from 'framer-motion';

import { FLOW_STEPS, type FlowStep } from './FlowStrip';

/**
 * Crisp Stitch-aligned interactive 7-stage repair journey ("Show -> Say -> ... -> Track").
 * Replaces WebGL HTML overlays with exact SVG/CSS circular nodes and a centered progress rail
 * so every icon, sphere, and label stays aligned across desktop and mobile viewports.
 */
export default function Flow3D({
  active = 3,
  height,
  compact = false,
  theme = 'navy',
  onSelectStep,
}: {
  active?: number;
  height?: number;
  compact?: boolean;
  theme?: 'light' | 'navy';
  onSelectStep?: (idx: number, step: FlowStep) => void;
}) {
  const reduceMotion = useReducedMotion();
  const navy = theme === 'navy';
  const count = FLOW_STEPS.length;
  const safeActive = Math.max(0, Math.min(count - 1, active));
  const pct = (safeActive / Math.max(1, count - 1)) * 100;

  return (
    <div
      className="flex w-full items-center overflow-x-auto px-2 py-3 sm:px-4"
      style={height ? { minHeight: Math.min(height, 148) } : undefined}
    >
      <div
        className="relative mx-auto grid w-full min-w-[540px] grid-cols-7 items-start pt-2"
        role="tablist"
        aria-label="Repair journey stages"
      >
        {/* Continuous connecting rail aligned dead-center behind circular nodes */}
        <div
          aria-hidden="true"
          className={`pointer-events-none absolute left-[7.1428%] right-[7.1428%] ${
            compact ? 'top-[25px]' : 'top-[27px]'
          } z-0 h-[3px] overflow-hidden rounded-full ${
            navy ? 'bg-stage-navy-border' : 'bg-light-outline-variant'
          }`}
        >
          <motion.div
            initial={false}
            animate={{ width: `${pct}%` }}
            transition={reduceMotion ? { duration: 0 } : { type: 'spring', stiffness: 220, damping: 28 }}
            className="relative h-full rounded-full bg-gradient-to-r from-stage-teal-glow via-light-primary to-stage-indigo-glow"
          >
            {!reduceMotion && (
              <span className="absolute right-0 top-1/2 h-2 w-2 -translate-y-1/2 translate-x-1/2 rounded-full bg-white shadow-[0_0_8px_#38BDF8]" />
            )}
          </motion.div>
        </div>

        {FLOW_STEPS.map((step, i) => {
          const isCurrent = i === safeActive;
          const isDone = i < safeActive;
          const on = isDone || isCurrent;
          const Icon = step.Icon;

          return (
            <button
              key={step.key}
              type="button"
              role="tab"
              aria-selected={isCurrent}
              onClick={() => onSelectStep?.(i, step)}
              disabled={!onSelectStep}
              className={`group relative z-10 flex flex-col items-center rounded-[12px] px-1 py-0 text-center transition ${
                onSelectStep ? 'cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-stage-teal-glow' : 'cursor-default'
              }`}
            >
              <span className="relative flex items-center justify-center">
                {isCurrent && !reduceMotion && (
                  <span
                    aria-hidden="true"
                    className={`absolute -inset-1.5 rounded-full opacity-45 blur-[2px] ${
                      navy ? 'bg-stage-teal-glow' : 'bg-light-primary'
                    } animate-pulse`}
                  />
                )}
                <span
                  className={`relative flex items-center justify-center rounded-full transition-all duration-200 ${
                    compact ? 'h-9 w-9' : 'h-10 w-10'
                  } ${
                    isCurrent
                      ? navy
                        ? 'scale-110 border-2 border-stage-teal-glow bg-stage-indigo-glow text-stage-navy shadow-[0_0_22px_rgba(56,189,248,0.45)]'
                        : 'scale-110 border-2 border-light-primary bg-light-primary text-white shadow-md'
                      : isDone
                        ? navy
                          ? 'border-2 border-stage-teal-glow bg-stage-navy-surface text-stage-teal-glow shadow-[0_0_12px_rgba(56,189,248,0.2)]'
                          : 'border-2 border-light-primary bg-teal-soft text-light-primary'
                        : navy
                          ? 'border border-stage-navy-border bg-stage-navy-surface text-stage-on-navy-muted group-hover:border-stage-teal-glow/60 group-hover:text-stage-on-navy'
                          : 'border border-light-outline-variant bg-light-surface-bright text-light-outline group-hover:border-light-primary/50 group-hover:text-light-on-surface'
                  }`}
                >
                  <Icon className={compact ? 'h-4 w-4' : 'h-[18px] w-[18px]'} strokeWidth={2.2} aria-hidden="true" />
                </span>
              </span>

              <span
                className={`mt-2.5 text-xs font-semibold leading-tight tracking-tight ${
                  navy
                    ? isCurrent
                      ? 'text-stage-on-navy'
                      : isDone
                        ? 'text-stage-teal-glow'
                        : 'text-stage-on-navy-muted group-hover:text-stage-on-navy'
                    : on
                      ? 'text-light-on-surface'
                      : 'text-light-on-surface-variant'
                }`}
              >
                {step.label}
              </span>

              {!compact && (
                <span
                  className={`mt-0.5 text-[10.5px] leading-tight ${
                    navy
                      ? isCurrent
                        ? 'font-semibold text-stage-teal-glow'
                        : 'text-stage-on-navy-muted'
                      : isCurrent
                        ? 'font-semibold text-light-primary'
                        : 'text-light-outline'
                  }`}
                >
                  {step.sub}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}

import { Sparkles } from 'lucide-react';

/** FixNexus mark: Google-style four colour ring around a sparkle. */
export function LogoRing({ size = 32 }: { size?: number }) {
  return (
    <span className="g-ring inline-grid shrink-0 place-items-center rounded-full p-0.5 shadow-sm" style={{ width: size, height: size }} aria-hidden="true">
      <span className="grid h-full w-full place-items-center rounded-full bg-white text-fx-ink"><Sparkles style={{ width: size * 0.5, height: size * 0.5 }} /></span>
    </span>
  );
}

/** The voice orb: a steady four-colour ring around a dark core. */
export function GoogleOrb({ size = 96, state = 'idle', children }: { size?: number; state?: 'idle' | 'listening' | 'speaking' | 'thinking'; children?: React.ReactNode }) {
  return (
    <span className="relative inline-grid place-items-center transition-transform duration-200 hover:scale-[1.03]" style={{ width: size, height: size }}>
      <span
        className="g-ring grid h-full w-full place-items-center rounded-full p-1 shadow-lg"
        style={{ boxShadow: state !== 'idle' ? '0 0 28px rgba(56, 189, 248, 0.38)' : undefined }}
      >
        <span className="grid h-full w-full place-items-center rounded-full bg-stage-navy text-stage-teal-glow">{children}</span>
      </span>
    </span>
  );
}

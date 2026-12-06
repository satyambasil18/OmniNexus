import {
  Activity, AirVent, BatteryCharging, BatteryFull, Blend, Bot, Camera, Cctv, CircleDot, Coffee, CookingPot, Droplets, Factory, Fan, Flame, Gamepad2, Glasses, GlassWater, Headphones,
  Heater, Keyboard, Laptop, Leaf, Lightbulb, LockKeyhole, Microwave, Monitor, Mouse, Package, Printer, Projector, Refrigerator, Router, Sandwich, Scissors, Shirt,
  Smartphone, Speaker, Tablet, Tv, UtensilsCrossed, WashingMachine, Watch, Wind, Zap, type LucideIcon,
} from 'lucide-react';

/** Appliance icons by lucide name (names come from the appliance_types table). Kept explicit so the bundle stays small. */
const MAP: Record<string, LucideIcon> = {
  Activity, AirVent, BatteryCharging, BatteryFull, Blend, Bot, Camera, Cctv, CircleDot, Coffee, CookingPot, Droplets, Factory, Fan, Flame, Gamepad2, Glasses, GlassWater, Headphones,
  Heater, Keyboard, Laptop, Leaf, Lightbulb, LockKeyhole, Microwave, Monitor, Mouse, Package, Printer, Projector, Refrigerator, Router, Sandwich, Scissors, Shirt,
  Smartphone, Speaker, Tablet, Tv, UtensilsCrossed, WashingMachine, Watch, Wind, Zap,
};

export function ApplianceIcon({ name, className = 'h-5 w-5' }: { name?: string; className?: string }) {
  const I = (name && MAP[name]) || Package;
  return <I className={className} aria-hidden />;
}

/** Category colour accents so a wallet reads at a glance. */
export const CATEGORY_TINT: Record<string, string> = {
  'Climate Control': 'from-cyan-400/25 to-sky-500/10 text-cyan-700',
  'Kitchen & Cooling': 'from-sky-400/25 to-blue-500/10 text-sky-700',
  Kitchen: 'from-amber-400/25 to-orange-500/10 text-amber-700',
  Laundry: 'from-indigo-400/25 to-blue-500/10 text-indigo-700',
  'Home Entertainment': 'from-violet-400/25 to-fuchsia-500/10 text-violet-700',
  'Audio & Wearables': 'from-pink-400/25 to-rose-500/10 text-pink-700',
  'Personal Computing': 'from-blue-400/25 to-indigo-500/10 text-blue-700',
  'Office & Connectivity': 'from-teal-400/25 to-cyan-500/10 text-teal-700',
  'Water & Heating': 'from-orange-400/25 to-red-500/10 text-orange-700',
  'Home Comfort': 'from-emerald-400/25 to-teal-500/10 text-emerald-700',
  'Home Care': 'from-lime-400/25 to-green-500/10 text-lime-700',
  'Power & Backup': 'from-yellow-400/25 to-amber-500/10 text-yellow-700',
  'Smart Home': 'from-fuchsia-400/25 to-purple-500/10 text-fuchsia-700',
  'Personal Care': 'from-rose-400/25 to-pink-500/10 text-rose-700',
  'Peripherals & Accessories': 'from-sky-400/25 to-indigo-500/10 text-sky-700',
};
export const tintFor = (category?: string) => CATEGORY_TINT[category || ''] || 'from-slate-400/20 to-slate-500/10 text-slate-700';

/**
 * Appliance Health Score (0-100): a transparent, deterministic score shown in the wallet.
 * Every point deducted is explained as a factor so customers and agents can see "why".
 */
export interface HealthInput {
  purchaseDate: string; // YYYY-MM-DD
  expectedLifespanYears: number;
  warrantyEndDate: string;
  extendedWarrantyEndDate?: string | null;
  lastServiceDate?: string | null;
  serviceIntervalMonths: number;
  usageLevel: 'LIGHT' | 'MODERATE' | 'HEAVY';
  repairsLast12Months: number;
  openTickets: number;
  now?: Date;
}

export interface HealthFactor {
  label: string;
  impact: number; // negative = points removed
  detail: string;
}

export interface HealthResult {
  score: number;
  band: 'EXCELLENT' | 'GOOD' | 'FAIR' | 'AT_RISK';
  color: string;
  ageYears: number;
  lifeUsedPct: number;
  warrantyDaysLeft: number;
  nextServiceDue: string;
  serviceOverdueDays: number;
  factors: HealthFactor[];
  recommendations: string[];
}

const DAY = 86400000;

function addMonths(dateStr: string, months: number): Date {
  const d = new Date(dateStr + 'T00:00:00+05:30');
  d.setMonth(d.getMonth() + months);
  return d;
}

export function computeHealth(input: HealthInput): HealthResult {
  const now = input.now ?? new Date();
  const purchase = new Date(input.purchaseDate + 'T00:00:00+05:30');
  const ageYears = Math.max(0, (now.getTime() - purchase.getTime()) / (365.25 * DAY));
  const lifeUsedPct = Math.min(150, Math.round((ageYears / Math.max(1, input.expectedLifespanYears)) * 100));
  const effectiveEnd = input.extendedWarrantyEndDate && input.extendedWarrantyEndDate > input.warrantyEndDate ? input.extendedWarrantyEndDate : input.warrantyEndDate;
  const warrantyDaysLeft = Math.ceil((new Date(effectiveEnd + 'T23:59:59+05:30').getTime() - now.getTime()) / DAY);

  const lastService = input.lastServiceDate || input.purchaseDate;
  const due = addMonths(lastService, input.serviceIntervalMonths);
  const serviceOverdueDays = Math.max(0, Math.floor((now.getTime() - due.getTime()) / DAY));

  const factors: HealthFactor[] = [];
  const agePenalty = Math.round(Math.min(35, (lifeUsedPct / 100) * 30));
  if (agePenalty > 0) factors.push({ label: 'Age', impact: -agePenalty, detail: `${ageYears.toFixed(1)} of ~${input.expectedLifespanYears} years used (${lifeUsedPct}%)` });

  const usagePenalty = input.usageLevel === 'HEAVY' ? 8 : input.usageLevel === 'MODERATE' ? 3 : 0;
  if (usagePenalty) factors.push({ label: 'Usage', impact: -usagePenalty, detail: `${input.usageLevel.toLowerCase()} daily usage` });

  const repairPenalty = Math.min(24, input.repairsLast12Months * 8);
  if (repairPenalty) factors.push({ label: 'Repairs', impact: -repairPenalty, detail: `${input.repairsLast12Months} repair visit(s) in the last 12 months` });

  const openPenalty = Math.min(15, input.openTickets * 10);
  if (openPenalty) factors.push({ label: 'Open issue', impact: -openPenalty, detail: `${input.openTickets} unresolved ticket(s)` });

  const servicePenalty = serviceOverdueDays > 0 ? Math.min(15, 4 + Math.floor(serviceOverdueDays / 30) * 2) : 0;
  if (servicePenalty) factors.push({ label: 'Maintenance', impact: -servicePenalty, detail: `preventive service overdue by ${serviceOverdueDays} days` });

  if (warrantyDaysLeft > 0) factors.push({ label: 'Warranty', impact: 0, detail: `${warrantyDaysLeft} days of cover left` });
  else factors.push({ label: 'Warranty', impact: -4, detail: `out of warranty for ${Math.abs(warrantyDaysLeft)} days` });

  const score = Math.max(5, Math.min(100, 100 + factors.reduce((s, f) => s + f.impact, 0)));
  const band: HealthResult['band'] = score >= 80 ? 'EXCELLENT' : score >= 65 ? 'GOOD' : score >= 45 ? 'FAIR' : 'AT_RISK';
  const color = band === 'EXCELLENT' ? '#10B981' : band === 'GOOD' ? '#22D3EE' : band === 'FAIR' ? '#F59E0B' : '#EF4444';

  const recommendations: string[] = [];
  if (warrantyDaysLeft > 0 && warrantyDaysLeft <= 45) recommendations.push(`Warranty ends in ${warrantyDaysLeft} days: book a free check-up or extend cover now.`);
  if (warrantyDaysLeft <= 0) recommendations.push('Out of warranty: FixNexus technicians cost 20% less than brand-authorised service.');
  if (serviceOverdueDays > 0) recommendations.push('Preventive service is overdue: schedule a maintenance visit.');
  if (lifeUsedPct >= 90) recommendations.push('Near end of expected life: compare repair cost against an exchange offer.');
  if (input.repairsLast12Months >= 2) recommendations.push('Repeated repairs: ask for a root-cause inspection.');
  if (recommendations.length === 0) recommendations.push('All good. Keep vents clean and follow the care tips in the manual.');

  return {
    score,
    band,
    color,
    ageYears: Number(ageYears.toFixed(1)),
    lifeUsedPct,
    warrantyDaysLeft,
    nextServiceDue: due.toISOString().slice(0, 10),
    serviceOverdueDays,
    factors,
    recommendations,
  };
}
